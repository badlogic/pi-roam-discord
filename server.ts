// The Discord plugin on the server: the bridge (`bridge.ts`), the relay each bridged session's worker reports to, and
// the bot kind, whose state and methods are its bot's slice of the bridge, and the Discord bot tools a new one brings its
// place (`bot-tools.ts`); the connectors (`connectors.ts`), the
// connector kind, whose state and methods are its connector's, and the question before a post (`post-request.ts`). The
// things layer admits; nothing here checks a caller.

import {
	type Admission,
	allow,
	constant,
	defineFacet,
	deny,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { bringBotTools } from "./bot-tools.ts";
import { serveBridge } from "./bridge.ts";
import { ConnectorKind } from "./connector-kind.ts";
import { type ConnectorView, DiscordConnectors, serveConnectors } from "./connectors.ts";
import { BOT_SWITCHES, BotKind, BotToolsKind } from "./contract.ts";
import { type BotView, DiscordBridge } from "./own.server.ts";
import { DiscordRelay } from "./own.ts";
import { discordPlugin } from "./plugin.ts";
import { PostRequest } from "./post-request.ts";

/** What a bot shows before the bridge has its row (a make under way). */
const NONE: BotView = { status: { kind: "no-token" }, token: false, application: "", enabled: true, channels: [] };

/** What a connector shows before its token is saved. */
const NO_CONNECTOR: ConnectorView = { status: { kind: "no-token" }, token: false, servers: [] };

const OWN_WORKER: Admission<Record<string, never>> = allow({});
const NOT_OWN: Admission<never> = deny("discord: a session's own worker only");

/** The switches off, per Discord bot tools thing. */
const BotSwitches = discordPlugin.thingValue(BotToolsKind, "bot-tools-switches", switchesValue(BOT_SWITCHES));

export default defineFacet((host, self) => {
	serveToolSwitches(host, BotToolsKind, BOT_SWITCHES, BotSwitches);
	serveBridge(host);
	serveConnectors(host);
	serveRequestTypes(self, [PostRequest]);
	host.serve(
		DiscordRelay,
		({ session }, _principal, _admitted, self) => {
			const bridge = self.get(DiscordBridge, {});
			return {
				bridge: self.derive([bridge.sessions], ([sessions]) => sessions[session] ?? null),
				ended: async (report, ctx) => {
					await bridge.ended({ session, report }, ctx);
					return null;
				},
				sendFile: (file, ctx) => bridge.sendFile({ session, ...file }, ctx),
			};
		},
		{
			admit: ({ session }: { readonly session: SessionId }, principal: PiRoamPrincipal) =>
				constant(principal.kind === "worker" && principal.session === session ? OWN_WORKER : NOT_OWN),
			// A report of version 2 reads as one that names no thread.
			accepts: { 2: { methods: { ended: { args: (report) => report } } } },
		},
	);
	thingServer(host, BotKind, {
		implement: ({ thing, self }) => {
			const bridge = self.get(DiscordBridge, {});
			// One slice for every member a caller is given, declared by whichever builder runs first.
			let view: ReturnType<typeof slice> | undefined;
			const slice = () => self.derive([bridge.bots], ([bots]) => bots[thing] ?? NONE);
			const own = () => {
				view ??= slice();
				return view;
			};
			return {
				status: () => self.derive([own()], ([now]) => now.status),
				token: () => self.derive([own()], ([now]) => now.token),
				application: () => self.derive([own()], ([now]) => now.application),
				enabled: () => self.derive([own()], ([now]) => now.enabled),
				channels: () => self.derive([own()], ([now]) => now.channels),
				setToken: ({ token }, ctx) => bridge.setToken({ bot: thing, token }, ctx),
				removeToken: (_args, ctx) => bridge.removeToken({ bot: thing }, ctx),
				setEnabled: ({ enabled }, ctx) => bridge.setEnabled({ bot: thing, enabled }, ctx),
				switchChannel: ({ channel, on }, ctx) => bridge.switchChannel({ bot: thing, channel, on }, ctx),
			};
		},
		/** The bot's row, before the commit that makes it: its sessions go where it was made, for its maker. */
		making: async ({ thing, workspace, by }, ctx) => {
			const owner = by.kind === "person" ? { owner: by.person } : {};
			await (await ctx.get(DiscordBridge, {})).made({ bot: thing, workspace, ...owner }, ctx);
		},
		/** Its place gets Discord bot tools of its own. */
		made: ({ workspace, by }, ctx) => bringBotTools({ workspace, by }, ctx),
		/** Its rows go with it (its token's secret goes with the thing); safe to repeat. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(DiscordBridge, {})).clear({ bot: thing }, ctx);
		},
	});
	thingServer(host, ConnectorKind, {
		implement: ({ thing: connector, self }) => {
			const connectors = self.get(DiscordConnectors, {});
			const view = () => self.derive([connectors.views], ([views]) => views[connector] ?? NO_CONNECTOR);
			return {
				status: () => self.derive([view()], ([now]) => now.status),
				token: () => self.derive([view()], ([now]) => now.token),
				servers: () => self.derive([view()], ([now]) => now.servers),
				check: (_args, ctx) => connectors.check({ connector }, ctx),
				setToken: ({ token }, ctx) => connectors.setToken({ connector, token }, ctx),
				listServers: (_args, ctx) => connectors.listServers({ connector }, ctx),
				listChannels: (args, ctx) => connectors.listChannels({ connector, args }, ctx),
				listThreads: (args, ctx) => connectors.listThreads({ connector, args }, ctx),
				listArchivedThreads: (args, ctx) => connectors.listArchivedThreads({ connector, args }, ctx),
				search: (args, ctx) => connectors.search({ connector, args }, ctx),
				readMessages: (args, ctx) => connectors.readMessages({ connector, args }, ctx),
				draftPost: (args, ctx) => connectors.draftPost({ connector, args }, ctx),
				post: ({ request }, ctx) => connectors.post({ connector, request }, ctx),
			};
		},
		/** Its rows go with it (its token's secret goes with the thing); safe to repeat. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(DiscordConnectors, {})).clear({ connector: thing }, ctx);
		},
	});
});
