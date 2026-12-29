// The bridge on the server (`DiscordBridge`, one per Pi): the bots' rows, one live link to Discord per bot switched on
// with a token, and the way of each message.
//
// - A message in a channel switched on goes to that channel's session (made in the project of the channel's Discord
//   server for the bot's maker at the channel's first message, made anew when it was archived or removed) as the
//   plugin's input, authored by the writer's name; its main agent's answers come back through the session's worker
//   (`DiscordRelay`) and are posted: as the reply to the mention, or, when the agent titled a thread, in a new thread
//   on it. That thread is like any other from then on.
// - A message in a thread of such a channel goes to the thread's subagent of that session. Server code can't start a
//   subagent (the subagent tools are the agents' own), so at a thread's first message the bridge asks the main agent,
//   as "Discord bridge", to spawn one named `discord-<thread>`, forked from its conversation as it was before that
//   request (or wake it, when one of that name is there already).
//   Its first answer (a "ready") names its conversation: the bridge keeps it on the thread's row, posts nothing of it,
//   and sends the thread's messages queued meanwhile. A request with no answer within `SETUP_RETRY_MS` is asked again
//   at the thread's next message.
// - Each Discord server a channel is switched on in has a project of its own below the bot's workspace
//   (`server-project.ts`), an agent network of its own. It is found by the server's id, so it may be renamed or moved; one
//   archived or removed is made anew at the next session made for the server. Sessions already made stay where they are.
// - Work for one channel and its threads is taken one at a time, so a channel's first messages make one session and
//   reach it in order.
//
// - What a bot knows is its Discord application's (its bot user's): a token of another application starts it over (its
//   channels, their switches, its threads' subagents dropped; the sessions made stay in Pi, no longer bridged), a new
//   token of the same one keeps all. The channels listed are what the connected bot's gateway reports now.
//
// The token is read from Secrets only to connect; the rows keep Secrets' token for it, never the value. Discord's
// addresses are its own unless `PI_DISCORD_GATEWAY_URL` and `PI_DISCORD_API_URL` name others (a test's stand-in).

import { randomBytes } from "node:crypto";
import {
	bool,
	type Ctx,
	type EpochMs,
	epochNow,
	eq,
	type FacetHost,
	invalid,
	opt,
	PersonId,
	type PiRoamPrincipal,
	query,
	reportError,
	reportWarning,
	type SessionId,
	SessionId as SessionIdSchema,
	type Source,
	sessionOf,
	str,
	type Tx,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, ServerRuntime, Things, WebSocket } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SAID_MAX, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type BotChannel, BotId, type BotStatus, type ChannelId } from "./contract.ts";
import { chunks, MESSAGE_MAX } from "./discord/chunks.ts";
import { download, safeName } from "./discord/files.ts";
import { GATEWAY_URL, type GatewaySocket, type GatewayStatus, GLOBAL_TIMERS } from "./discord/gateway.ts";
import { batchLine, type DiscordMessage, type Inbound, inbound, later, snowflakeAt } from "./discord/inbound.ts";
import { applicationOfToken, isSnowflake } from "./discord/invite.ts";
import { type KnownChannel, Link, type Place } from "./discord/link.ts";
import { wordsOf } from "./discord/refusals.ts";
import { API_URL, DiscordError } from "./discord/rest.ts";
import { type BotView, DiscordBridge } from "./own.server.ts";
import {
	authorName,
	BRIDGE_NAME,
	type Bridge,
	type Command,
	commandOf,
	DiscordWorker,
	FILE_BYTES_MAX,
	FILES_MAX,
	type RunEnded,
	type RunReport,
	threadAgent,
	threadOfAgent,
} from "./own.ts";
import { discordPlugin } from "./plugin.ts";
import { makeServerProject } from "./server-project.ts";

/** How many bots the bridge reads at most (one Pi has a few). */
const BOTS_MAX = 500;

/** How many channel rows the bridge reads at most (one per channel switched on or off once). */
const CHANNELS_MAX = 10_000;

/** How long a request to start a thread's subagent waits for its answer before the thread's next message asks again. */
const SETUP_RETRY_MS = 3 * 60_000;

/** A conversation's key as a column (the schema's pattern is the arguments'). */
const ConversationColumn = str<ConversationKey>();

/** A channel's (or thread's) id as a column: a table column takes no length or pattern (the schema's is the arguments'). */
const ChannelColumn = str<ChannelId>();

/** One row per bot: where its sessions are made and for whom, its token in Secrets (`""`: none), its switch. */
const Bots = discordPlugin.table("bots", {
	version: 1,
	columns: { bot: BotId, workspace: WorkspaceId, owner: opt(PersonId), token: str(), enabled: bool() },
	key: ["bot"],
});

/** One row per channel of a bot switched on (or on once): whether it is on, and its session once made. */
const Channels = discordPlugin.table("channels", {
	version: 1,
	columns: { bot: BotId, channel: ChannelColumn, on: bool(), session: opt(SessionIdSchema) },
	key: ["bot", "channel"],
});

/**
 * One row per thread a bot bridged: its channel, the session its subagent is of, and that subagent's conversation once
 * its first answer named it.
 */
const Threads = discordPlugin.table("threads", {
	version: 1,
	columns: {
		bot: BotId,
		thread: ChannelColumn,
		channel: ChannelColumn,
		session: SessionIdSchema,
		conversation: opt(ConversationColumn),
	},
	key: ["bot", "thread"],
});

/**
 * One row per bot: the Discord application (its bot user) its channel and thread rows belong to. What a bot knows is
 * its application's: a token of another one starts it over (`adopt`).
 */
const Apps = discordPlugin.table("apps", {
	version: 1,
	columns: { bot: BotId, application: str() },
	key: ["bot"],
});

/** One row per Discord server a bot has a project for: that project. */
const Servers = discordPlugin.table("servers", {
	version: 1,
	columns: { bot: BotId, guild: str(), workspace: WorkspaceId },
	key: ["bot", "guild"],
});

/**
 * One row per channel or thread a bot answers in: the message its last batch ended with (the mention it answered), or
 * where it started listening (a channel switched on). The next batch is what was written after it.
 */
const Cursors = discordPlugin.table("cursors", {
	version: 1,
	columns: { bot: BotId, channel: ChannelColumn, after: str() },
	key: ["bot", "channel"],
});

/** The most messages a batch holds: the newest, the earlier ones left out (said in its header). */
const BATCH_MAX = 200;

/** How many pages of 100 messages a catch-up reads at most per channel or thread, looking for a missed mention. */
const CATCH_UP_PAGES = 5;

/** How many messages a channel's first batch holds when it has no cursor (switched on before cursors were kept). */
const FIRST_BATCH = 50;

/** A channel row as the bridge keeps it in memory. */
type ChannelRow = {
	readonly bot: BotId;
	readonly channel: ChannelId;
	readonly on: boolean;
	readonly session?: SessionId;
};

/** A bot's live link and what the bridge keeps beside it, in memory. */
type Running = {
	readonly link: Link;
	/** The Secrets token it connected with: another one connects anew. */
	readonly secret: string;
	/** The threads whose subagent was asked for, and when. */
	readonly awaiting: Map<ChannelId, EpochMs>;
	/** The messages of each such thread waiting for its subagent. */
	readonly pending: Map<ChannelId, Inbound[]>;
	/** Per channel or thread, the newest mention delivered: its answer is posted as the reply to it. */
	readonly mentions: Map<string, string>;
	/** Per channel or thread, the runs bots started in a row since a person last wrote there (the loop guard). */
	readonly botTurns: Map<string, { turns: number; noticed: boolean }>;
};

/** Runs bots may start in a row in one channel or thread before a person writes there. */
const MAX_BOT_TURNS = 3;

const OFF: BotStatus = { kind: "off" };
const NO_TOKEN: BotStatus = { kind: "no-token" };
const CONNECTING: BotStatus = { kind: "connecting", detail: "" };

/** Serves `DiscordBridge` on `host`. */
export function serveBridge(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DiscordBridge, (_params, self) => {
		const bots = self.table(Bots);
		const channels = self.table(Channels);
		const threads = self.table(Threads);
		const apps = self.table(Apps);
		const cursors = self.table(Cursors);
		const servers = self.table(Servers);
		/**
		 * Bot `bot`'s rows taken for application `application` in `tx`: one of another application (or of none recorded,
		 * rows from before the application was kept) drops its channels, threads and servers (their sessions and projects
		 * stay in Pi, no longer bridged), the same one keeps them (a reset token). Answers whether it dropped them.
		 */
		const adopt = async (tx: Tx, bot: BotId, application: string): Promise<boolean> => {
			const now = await tx.get(apps, { bot });
			if (now?.application === application) return false;
			tx.deleteWhere(channels, (row) => eq(row.bot, bot));
			tx.deleteWhere(threads, (row) => eq(row.bot, bot));
			tx.deleteWhere(cursors, (row) => eq(row.bot, bot));
			tx.deleteWhere(servers, (row) => eq(row.bot, bot));
			tx.put(apps, { bot, application });
			return true;
		};
		// Windows over every row: a Pi has a few bots, and a row per channel switched once.
		const botRows = self.query(bots, query(Bots), BOTS_MAX);
		const channelRows = self.query(channels, query(Channels), CHANNELS_MAX);
		const secrets = self.get(Secrets, {});
		const runtime = self.registry(ServerRuntime);
		const machines = self.registry(MachineConnections);
		const statuses = self.writable<Readonly<Record<string, BotStatus>>>({});
		const seen = self.writable<Readonly<Record<string, readonly KnownChannel[]>>>({});
		/** Each running bot's application id: its token's, then the one Discord's READY names. */
		const applications = self.writable<Readonly<Record<string, string>>>({});
		const setApplication = (bot: BotId, application: string | undefined) => {
			if (applications.value[bot] === application) return;
			const next = { ...applications.value };
			if (application === undefined) delete next[bot];
			else next[bot] = application;
			applications.set(next);
		};
		const links = self.open(
			async () => new Map<BotId, Running>(),
			(running) => {
				for (const run of running.values()) run.link.stop();
				running.clear();
			},
		);
		/** The channel rows in memory: by bot and channel, and the bridged ones by session. */
		let byChannel = new Map<string, ChannelRow>();
		let bySession = new Map<SessionId, ChannelRow>();
		/** The attempt's context, for work no call carries (a message from Discord), once live. */
		const live = new Promise<Ctx<PiRoamPrincipal>>((resolve) =>
			self.onLive(async (ctx) => {
				resolve(ctx);
				await untilAborted(ctx);
			}),
		);

		const setStatus = (bot: BotId, status: BotStatus | undefined) => {
			const next = { ...statuses.value };
			if (status === undefined) delete next[bot];
			else next[bot] = status;
			statuses.set(next);
		};

		/** Runs `fn` as the server (the only caller `SessionControl` and the things layer's makes take from here). */
		const asServer = <T>(fn: (root: Ctx<PiRoamPrincipal>) => Promise<T>, ctx: Ctx<PiRoamPrincipal>) =>
			runtime.value.host.root(fn, ctx);

		/**
		 * The project of channel `channel`'s Discord server for bot `bot`: the one it has while it is live, else a new one
		 * (one at a time per server: two of its channels' first messages make one). With `once`, one it had is answered as
		 * it is, archived or removed: nothing is made anew before a session needs it.
		 */
		const serverProject = (
			run: Running,
			bot: BotId,
			channel: KnownChannel,
			ctx: Ctx<PiRoamPrincipal>,
			{ once }: { readonly once: boolean },
		): Promise<WorkspaceId> => {
			const made = Promise.withResolvers<WorkspaceId>();
			const guild = channel.guildId;
			const find = () =>
				asServer(async (root) => {
					const [row, owner] = await self.tx(
						async (tx) => [await tx.get(servers, { bot, guild }), await tx.get(bots, { bot })] as const,
						root,
					);
					if (owner === undefined) throw invalid("args", `discord: no bot ${bot}`);
					if (row !== undefined && (once || (await isLive(row.workspace, root)))) return row.workspace;
					const name = channel.guild === "" ? `Discord server ${guild}` : channel.guild;
					const parent = owner.workspace;
					const workspace = await makeServerProject({ parent, name, by: makerOf(bot, owner.owner) }, root);
					await self.tx(async (tx) => tx.put(servers, { bot, guild, workspace }), root);
					return workspace;
				}, ctx);
			void run.link.turn(`server:${guild}`, () => find().then(made.resolve, made.reject)).catch(made.reject);
			return made.promise;
		};

		/** Makes the project of each Discord server bot `bot` has a channel switched on in and none for yet. */
		const serverProjects = async (bot: BotId, run: Running) => {
			const ctx = await live;
			const first = new Map<string, KnownChannel>();
			for (const channel of seen.value[bot] ?? [])
				if (byChannel.get(channelKey(bot, channel.id))?.on === true && !first.has(channel.guildId))
					first.set(channel.guildId, channel);
			for (const channel of first.values()) {
				if (links.value.get(bot) !== run) return;
				await serverProject(run, bot, channel, ctx, { once: true }).catch((error: unknown) =>
					reportError(`discord: the project of server ${channel.guild}`, error, ctx),
				);
			}
		};

		/** Whether workspace `workspace` is there and not archived. */
		const isLive = async (workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<boolean> => {
			const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [workspace] }, root);
			return state !== undefined && !state.archived;
		};

		/** Channel `channel`'s session for bot `bot`: the one it has while it is live, else a new one. */
		const sessionFor = (
			run: Running,
			bot: BotId,
			channel: KnownChannel,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<SessionId> =>
			asServer(async (root) => {
				const id = channel.id as ChannelId;
				const [row, owner] = await self.tx(
					async (tx) => [await tx.get(channels, { bot, channel: id }), await tx.get(bots, { bot })] as const,
					root,
				);
				if (owner === undefined) throw invalid("args", `discord: no bot ${bot}`);
				if (row?.session !== undefined && (await isLive(row.session, root))) return row.session;
				const project = await serverProject(run, bot, channel, root, { once: false });
				const name = channel.name === "" ? `Discord ${channel.id}` : `#${channel.name}`;
				const { workspace } = await makeWorkspace(
					await root.get(Things, {}),
					SessionWorkspace,
					{ workspace: project, name, input: {}, by: makerOf(bot, owner.owner) },
					root,
				);
				const session = sessionOf(workspace);
				await self.tx(async (tx) => tx.update(channels, { bot, channel: id }, { session }), root);
				return session;
			}, ctx);

		/** Sends `input` (or the bridge's own `text`) to `conversation` of `session` (the main one when undefined). */
		const send = (
			session: SessionId,
			conversation: ConversationKey | undefined,
			input: {
				readonly text: string;
				readonly author: InputAuthor;
				readonly requestId: string;
				readonly steer: boolean;
			},
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			asServer(
				async (root) =>
					(await root.get(SessionControl, { session })).send(
						{
							...(conversation === undefined ? {} : { conversation }),
							text: input.text.slice(0, SAID_MAX),
							author: input.author,
							requestId: input.requestId,
							whenBusy: input.steer ? "steer" : "followUp",
						},
						root,
					),
				ctx,
			);

		/** A Discord user's message as the session's input. */
		const fromDiscord = (message: Inbound) => ({
			text: message.text,
			author: { kind: "plugin", plugin: discordPlugin.name, name: authorName(message.author) } as const,
			requestId: `discord:${message.id}`,
			// A message written while the agent works reaches it at its next step.
			steer: true,
		});

		/** Message `message` of bot `bot` (see the file's head). */
		const onMessage = async (bot: BotId, run: Running, message: DiscordMessage) => {
			// A link replaced (a new token, a switch off and on) hears nothing more: its successor does.
			if (links.value.get(bot) !== run) return;
			if (message.author === undefined || message.author.id === run.link.botId) return;
			// A person's message, mention or not, ends the bots' streak where it was written.
			if (message.author.bot !== true) run.botTurns.delete(message.channel_id);
			// The bot answers only where it is mentioned: any other message starts nothing.
			if (!run.link.mentionsBot(message)) return;
			const ctx = await live;
			const place = await run.link.placeOf(message.channel_id);
			if (place === undefined) return;
			const channel = place.kind === "channel" ? place.channel : place.parent;
			if (byChannel.get(channelKey(bot, channel.id))?.on !== true) return;
			// Read as a person's: another bot may wake this one too, within the loop guard.
			const mentioner = inbound({ ...message, author: { ...message.author, bot: false } }, (id) =>
				run.link.nameOf(id),
			);
			if (mentioner === undefined) return;
			// A command runs at once, never behind a batch under way (a stop must reach the run).
			const command = commandOf(message.content ?? "", botMentions(run));
			if (command !== undefined) return runCommand(bot, run, place, message, command, ctx);
			if (!botTurnAllowed(run, message)) return;
			run.link.typing(message.channel_id);
			// One at a time per channel: a second mention starts where the first one's batch ended.
			await run.link.turn(channel.id, async () => {
				const where = (place.kind === "channel" ? place.channel.id : place.thread.id) as ChannelId;
				// Delivered already (a catch-up, then the same mention again from a resumed gateway).
				const at = (await self.tx((tx) => tx.get(cursors, { bot, channel: where }), ctx))?.after;
				if (at !== undefined && !later(message.id, at)) return;
				const session = await sessionFor(run, bot, channel, ctx);
				const input = await batchOf(bot, run, place, message, mentioner.author, session, ctx);
				// Before it is sent: a quick answer finds what it replies to.
				run.mentions.set(where, message.id);
				if (place.kind === "thread") await toThread(bot, run, session, place, input, ctx);
				else {
					await send(session, undefined, fromDiscord(input), ctx);
					run.link.typing(channel.id);
				}
				await self.tx(async (tx) => tx.put(cursors, { bot, channel: where, after: message.id }), ctx);
			});
		};

		/**
		 * What bot `bot` missed while it was offline: in each channel switched on and each thread it answers in, the newest
		 * mention after the cursor (no command, none of its own) delivers, as if it had just arrived, with every message
		 * before it in its batch. A place without a cursor, or with more than `CATCH_UP_PAGES` pages since, is skipped.
		 */
		const catchUp = async (bot: BotId, run: Running) => {
			const ctx = await live;
			const threadRows = await self.tx(
				(tx) =>
					tx.page(
						threads,
						query(Threads).where((row) => eq(row.bot, bot)),
						CHANNELS_MAX,
					),
				ctx,
			);
			const places = [
				...[...byChannel.values()].filter((row) => row.bot === bot && row.on).map((row) => row.channel),
				...threadRows.items.map((row) => row.thread),
			];
			for (const place of places) {
				if (links.value.get(bot) !== run) return;
				try {
					const after = (await self.tx((tx) => tx.get(cursors, { bot, channel: place }), ctx))?.after;
					if (after === undefined) continue;
					let from = snowflakeAt(Date.now() + 60_000);
					let newest: DiscordMessage | undefined;
					for (let page = 0; page < CATCH_UP_PAGES && newest === undefined; page++) {
						const messages = await run.link.rest.messagesBefore(place, from, 100);
						const fresh = messages.filter((each) => later(each.id, after));
						newest = fresh.find(
							(each) =>
								each.author?.id !== run.link.botId && run.link.mentionsBot(each) && !isCommand(run, each),
						);
						if (fresh.length < messages.length || messages.length < 100) break;
						from = messages.at(-1)!.id;
					}
					if (newest !== undefined) await onMessage(bot, run, { ...newest, channel_id: place });
				} catch (error) {
					// A channel or thread gone away skips only itself.
					reportError(`discord: catching up in ${place}`, error, ctx);
				}
			}
		};

		/** How the bot is mentioned in a message's text: its user (both forms) and its roles. */
		const botMentions = (run: Running): string[] => [
			`<@${run.link.botId}>`,
			`<@!${run.link.botId}>`,
			...[...run.link.botRoles].map((role) => `<@&${role}>`),
		];

		/** Whether `message` is a channel command (a mention of the bot whose remaining text is one). */
		const isCommand = (run: Running, message: DiscordMessage): boolean =>
			run.link.mentionsBot(message) && commandOf(message.content ?? "", botMentions(run)) !== undefined;

		/**
		 * Channel command `command` of `message` in `place`: run on the channel session's main conversation, or the thread's
		 * subagent, its words posted as the reply.
		 */
		const runCommand = async (
			bot: BotId,
			run: Running,
			place: Place,
			message: DiscordMessage,
			command: Command,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<void> => {
			const channel = place.kind === "channel" ? place.channel : place.parent;
			const where = place.kind === "channel" ? place.channel.id : place.thread.id;
			const session = byChannel.get(channelKey(bot, channel.id))?.session;
			let text: string;
			try {
				let conversation: ConversationKey | undefined;
				if (place.kind === "thread") {
					const row = await self.tx((tx) => tx.get(threads, { bot, thread: place.thread.id as ChannelId }), ctx);
					conversation = row?.session === session ? row?.conversation : undefined;
				}
				if (session === undefined || (place.kind === "thread" && conversation === undefined))
					text = command === "stop" ? "Nothing is running." : "Nobody answers here yet: mention the bot to start.";
				else {
					({ text } = await asServer(
						async (root) =>
							(await root.get(DiscordWorker, { session })).command(
								{ ...(conversation === undefined ? {} : { conversation }), command },
								root,
							),
						ctx,
					));
					if (command === "stop") {
						run.link.stopTyping(where);
						run.mentions.delete(where);
					}
				}
			} catch (error) {
				text = `Could not reach Pi: ${error instanceof Error ? error.message : String(error)}`;
			}
			await run.link.rest
				.post(where, text, message.id)
				.catch(async (error: unknown) => reportError(`discord: a command's reply in ${where}`, error, await live));
		};

		/**
		 * Whether `message` may start a run: a person's always; a bot's while fewer than `MAX_BOT_TURNS` runs in a row there
		 * were started by bots (two bots mentioning each other would talk forever). The first one refused gets a short
		 * notice; a person writing there ends the streak.
		 */
		const botTurnAllowed = (run: Running, message: DiscordMessage): boolean => {
			if (message.author?.bot !== true) return true;
			const streak = run.botTurns.get(message.channel_id) ?? { turns: 0, noticed: false };
			run.botTurns.set(message.channel_id, streak);
			if (streak.turns < MAX_BOT_TURNS) {
				streak.turns++;
				return true;
			}
			if (!streak.noticed) {
				streak.noticed = true;
				void run.link.rest
					.post(
						message.channel_id,
						`Not answering more bots here until a person writes (${MAX_BOT_TURNS} bot turns in a row).`,
						message.id,
					)
					.catch(() => {});
			}
			return false;
		};

		/**
		 * The messages of channel `id` before message `before` and after message `after` (none: no bound), the newest `most`
		 * of them, oldest first; `cut` when earlier ones were left out.
		 */
		const collect = async (
			run: Running,
			id: string,
			before: string,
			after: string | undefined,
			most: number,
		): Promise<{ readonly messages: DiscordMessage[]; readonly cut: boolean }> => {
			const earlier: DiscordMessage[] = [];
			let from = before;
			let cut = false;
			for (;;) {
				const page = await run.link.rest.messagesBefore(id, from, 100);
				const fresh = after === undefined ? page : page.filter((each) => later(each.id, after));
				earlier.push(...fresh);
				if (earlier.length >= most) {
					// More than kept, or the cursor not reached yet: earlier ones are left out.
					cut = earlier.length > most || fresh.length === page.length;
					break;
				}
				if (fresh.length < page.length || page.length < 100) break;
				from = page.at(-1)!.id;
			}
			return { messages: earlier.slice(0, most).reverse(), cut };
		};

		/**
		 * The batch mention `mention` (by `author`) of `place` sends: every message there after its cursor up to the mention
		 * (a thread without one from its start, a channel without one its last `FIRST_BATCH`), the newest `BATCH_MAX`,
		 * oldest first, one `Name (<@id>): text` line each, the bot's own messages left out, under a header.
		 */
		const batchOf = async (
			bot: BotId,
			run: Running,
			place: Place,
			mention: DiscordMessage,
			author: string,
			session: SessionId,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<Inbound> => {
			const where = place.kind === "channel" ? place.channel : place.thread;
			const cursorOf = async (id: string) =>
				(await self.tx((tx) => tx.get(cursors, { bot, channel: id as ChannelId }), ctx))?.after;
			const after = await cursorOf(where.id);
			const most = after === undefined && place.kind === "channel" ? FIRST_BATCH : BATCH_MAX;
			const here = await collect(run, where.id, mention.id, after, most);
			// A thread's first batch starts with what its channel said after the channel's cursor until the thread was made:
			// its subagent was forked from before that. The message it was started on has the thread's id and is the
			// channel's; the mention the bot answered in a new thread is at the cursor, so the subagent has it already.
			const first = place.kind === "thread" && after === undefined;
			const before = first
				? await collect(
						run,
						place.parent.id,
						String(BigInt(place.thread.id) + 1n),
						await cursorOf(place.parent.id),
						BATCH_MAX,
					)
				: { messages: [], cut: false };
			// Commands are never in a batch; nor are the bot's own messages.
			const keep = (messages: readonly DiscordMessage[]) =>
				messages.filter(
					(each) => each.author?.id !== run.link.botId && (each === mention || !isCommand(run, each)),
				);
			const channelPart = keep(before.messages);
			const herePart = keep([...here.messages, mention]);
			const saved = await attachmentsOf(bot, place, [...channelPart, ...herePart], session, ctx);
			const names = (id: string) => run.link.nameOf(id);
			const linesOf = (messages: readonly DiscordMessage[]) =>
				messages.flatMap((each) => {
					const line = batchLine(each, names, run.link.botId, run.link.botRoles);
					return line === undefined ? [] : [saved(each, line)];
				});
			const channelLines = linesOf(channelPart);
			const hereLines = linesOf(herePart);
			const count = channelLines.length + hereLines.length;
			const cut = here.cut || before.cut;
			const server = place.kind === "channel" ? place.channel.guild : place.parent.guild;
			const name =
				(place.kind === "channel"
					? `Discord #${place.channel.name}`
					: `Discord thread "${place.thread.name}" in #${place.parent.name}`) +
				(server === "" ? "" : ` (${server})`);
			const since =
				after === undefined
					? place.kind === "thread"
						? "since the thread started"
						: "the newest ones"
					: "since you were last mentioned there";
			const header = `[${name}: ${count} message${count === 1 ? "" : "s"} ${since}${cut ? ", earlier ones left out" : ""}; the last one mentions you]`;
			const lines =
				channelLines.length === 0
					? hereLines
					: [
							`[#${place.kind === "thread" ? place.parent.name : ""}, before the thread]`,
							...channelLines,
							"[The thread]",
							...hereLines,
						];
			return { id: mention.id, channel: mention.channel_id, author, text: [header, ...lines].join("\n\n") };
		};

		/** Message `input` of thread `place` to its subagent of `session`, asking for one first if it has none. */
		const toThread = async (
			bot: BotId,
			run: Running,
			session: SessionId,
			place: Extract<Place, { kind: "thread" }>,
			input: Inbound,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const thread = place.thread.id as ChannelId;
			const row = await self.tx(async (tx): Promise<{ readonly conversation?: ConversationKey }> => {
				const now = await tx.get(threads, { bot, thread });
				if (now !== undefined && now.session === session) return now;
				// New, or of a session the channel no longer has: its subagent is asked for anew.
				tx.put(threads, { bot, thread, channel: place.parent.id as ChannelId, session });
				return {};
			}, ctx);
			if (row.conversation !== undefined && !run.awaiting.has(thread)) {
				await send(session, row.conversation, fromDiscord(input), ctx);
				run.link.typing(thread);
				return;
			}
			run.pending.set(thread, [...(run.pending.get(thread) ?? []), input]);
			run.link.typing(thread);
			const asked = run.awaiting.get(thread);
			if (asked !== undefined && epochNow() - asked < SETUP_RETRY_MS) return;
			run.awaiting.set(thread, epochNow());
			await send(
				session,
				undefined,
				{
					text: setupText(place),
					author: { kind: "plugin", plugin: discordPlugin.name, name: BRIDGE_NAME },
					requestId: `discord-setup:${thread}:${input.id}`,
					// After what the agent works on now: a run of its own, whose answer stays in Pi.
					steer: false,
				},
				ctx,
			);
		};

		/**
		 * The attachments of `messages` (at most `FILES_MAX`, each at most `FILE_BYTES_MAX`) downloaded into the session's
		 * machine, where its thread's subagent (if known) or main conversation works; answers how a message's line names
		 * them: its saved ones by their paths, the rest by their addresses as they were.
		 */
		const attachmentsOf = async (
			bot: BotId,
			place: Place,
			messages: readonly DiscordMessage[],
			session: SessionId,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<(message: DiscordMessage, line: string) => string> => {
			const files = messages
				.flatMap((message) =>
					(message.attachments ?? []).map((file, at) => ({ message, file, key: `${message.id}:${at}` })),
				)
				.filter(({ file }) => (file.size ?? 0) <= FILE_BYTES_MAX)
				.slice(-FILES_MAX);
			if (files.length === 0) return (_message, line) => line;
			let conversation: ConversationKey | undefined;
			if (place.kind === "thread") {
				const row = await self.tx((tx) => tx.get(threads, { bot, thread: place.thread.id as ChannelId }), ctx);
				conversation = row?.session === session ? row?.conversation : undefined;
			}
			const saved = await saveFiles(session, conversation, files, ctx);
			const byKey = new Map(saved.map((each) => [each.key, each] as const));
			return (message, line) => {
				let named = line;
				for (const [at, file] of (message.attachments ?? []).entries()) {
					const done = byKey.get(`${message.id}:${at}`);
					if (done?.error !== undefined)
						named = named.replace(
							`[attachment: ${file.filename} ${file.url}]`,
							`[attachment: ${file.filename} ${file.url} (not downloaded: ${done.error})]`,
						);
					const path = done?.path;
					if (path === undefined) continue;
					const image = /\.(png|jpe?g|gif|webp)$/i.test(file.filename) ? "; an image: read it to see it" : "";
					named = named.replace(
						`[attachment: ${file.filename} ${file.url}]`,
						`[attachment: ${file.filename}, saved at ${path}${image}]`,
					);
				}
				return named;
			};
		};

		/**
		 * `files` downloaded by the server and written through the connection of the machine where `conversation` (the
		 * main one when left out) of `session` works, into the session's folder of that machine's uploads folder: This
		 * device, SSH, a sandbox alike (the machine never reaches Discord). Answers where each went, or why not (the
		 * machine offline or refusing: its reason).
		 */
		const saveFiles = async (
			session: SessionId,
			conversation: ConversationKey | undefined,
			files: readonly { readonly file: { readonly url: string; readonly filename: string }; readonly key: string }[],
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<SavedFile[]> => {
			const all = (error: string) => files.map(({ key }) => ({ key, error }));
			let host: MachineHost | undefined;
			try {
				const location = await asServer(
					async (root) =>
						(await root.get(DiscordWorker, { session })).location(
							conversation === undefined ? {} : { conversation },
							root,
						),
					ctx,
				);
				if (location === null) return all("the session works on no machine");
				host = await asServer(
					async (root) =>
						reachMachine(await root.get(Things, {}), machines.value, session, location.machine, root),
					ctx,
				);
				if (host === undefined) return all(`machine ${location.machine} can't be reached from here`);
			} catch (error) {
				return all(`the session's machine can't be reached: ${messageOf(error)}`);
			}
			const env = host.env;
			const folder = await env.joinPath([host.uploads, session], ctx);
			if (!folder.ok) return all(`the uploads folder: ${folder.error.message}`);
			const made = await env.createDir(folder.value, { recursive: true }, ctx);
			if (!made.ok) return all(`the uploads folder: ${made.error.message}`);
			const saved: SavedFile[] = [];
			for (const { file, key } of files) {
				try {
					const bytes = await download(file.url, FILE_BYTES_MAX, ctx.abortSignal);
					const path = await env.joinPath(
						[folder.value, `${randomBytes(4).toString("hex")}-${safeName(file.filename)}`],
						ctx,
					);
					if (!path.ok) throw path.error;
					const written = await env.writeFile(path.value, bytes, ctx);
					if (!written.ok) throw written.error;
					saved.push({ key, path: path.value });
				} catch (error) {
					saved.push({ key, error: messageOf(error) });
				}
			}
			return saved;
		};

		/**
		 * Posts `text` in a new thread `title` on message `mention` of channel `channel` (the one it has already, if any).
		 * Answers what is left for the channel when Discord refuses: the part not posted yet, and a line saying why.
		 */
		const postInThread = async (
			run: Running,
			channel: string,
			mention: string,
			title: string,
			text: string,
		): Promise<string | undefined> => {
			const { rest } = run.link;
			let thread: string;
			try {
				thread = await rest.startThread(channel, mention, title);
			} catch (error) {
				reportError(`discord: starting a thread in channel ${channel}`, error, await live);
				return `${text}\n${noThread(error, "Create Public Threads")}`;
			}
			const left = chunks(text, MESSAGE_MAX);
			try {
				for (; left.length > 0; left.shift()) await rest.post(thread, left[0]!);
				return undefined;
			} catch (error) {
				// No answer from Discord: the message may be in the thread, so it isn't posted again.
				if (!(error instanceof DiscordError)) throw error;
				reportError(`discord: posting to thread ${thread}`, error, await live);
				return `${left.join("\n")}\n${noThread(error, "Send Messages in Threads")}`;
			}
		};

		/**
		 * Posts what run end `end` says to channel `channel` of `run`'s bot, after what was posted there before: as the
		 * reply to the mention, or in a new thread on it when the answer has a title (no mention, no thread). A quiet end
		 * posts nothing, its "typing…" stopped all the same.
		 */
		const post = (run: Running, channel: string, end: RunEnded) =>
			run.link.turn(`post:${channel}`, async () => {
				run.link.stopTyping(channel);
				const replyTo = run.mentions.get(channel);
				run.mentions.delete(channel);
				let text = textOf(end);
				if (text === undefined) return;
				try {
					if (end.kind === "answer" && end.thread !== undefined && replyTo !== undefined)
						text = await postInThread(run, channel, replyTo, end.thread, text);
					if (text === undefined) return;
					await run.link.rest.post(channel, text, replyTo);
				} catch (error) {
					reportError(`discord: posting to channel ${channel}`, error, await live);
				}
			});

		/** Session `session`'s run end `report` (see the file's head). */
		const onEnded = async (session: SessionId, report: RunReport, ctx: Ctx<PiRoamPrincipal>) => {
			const channel = bySession.get(session);
			const run = channel === undefined ? undefined : links.value.get(channel.bot);
			if (channel === undefined || run === undefined) return;
			if (report.main) return void post(run, channel.channel, report.end);
			const thread = threadOfAgent(report.subagent ?? "");
			if (thread === undefined) return;
			const key = { bot: channel.bot, thread };
			const row = await self.tx((tx) => tx.get(threads, key), ctx);
			if (row === undefined || row.session !== session) return;
			const asked = run.awaiting.has(thread);
			if (!asked && row.conversation !== undefined) {
				// Its subagent at work: a conversation other than the one kept is one the main agent started for it since.
				if (row.conversation !== report.conversation)
					await self.tx(async (tx) => tx.update(threads, key, { conversation: report.conversation }), ctx);
				return void post(run, thread, report.end);
			}
			// The answer to the bridge's request: it names the subagent's conversation; the queued messages go there.
			await self.tx(async (tx) => tx.update(threads, key, { conversation: report.conversation }), ctx);
			run.awaiting.delete(thread);
			const queued = run.pending.get(thread) ?? [];
			run.pending.delete(thread);
			if (report.end.kind === "failed") void post(run, thread, report.end);
			if (queued.length === 0) return run.link.stopTyping(thread);
			// After this call: the worker reporting waits for nothing of it.
			void run.link
				.turn(channel.channel, async () => {
					const background = await live;
					for (const input of queued) await send(session, report.conversation, fromDiscord(input), background);
				})
				.catch(async (error: unknown) =>
					reportError(`discord: thread ${thread}'s first messages`, error, await live),
				);
		};

		// The bots' links follow their rows: one per bot switched on with a token, made anew for a new token.
		self.on(botRows, async ({ value: rows }, ctx) => {
			if (rows.length >= BOTS_MAX) reportWarning(`discord: more than ${BOTS_MAX} bots; the rest are left out`, ctx);
			const running = links.value;
			const wanted = new Map(rows.filter((row) => row.enabled && row.token !== "").map((row) => [row.bot, row]));
			for (const [bot, run] of running) {
				if (wanted.get(bot)?.token === run.secret) continue;
				run.link.stop();
				running.delete(bot);
				setStatus(bot, undefined);
				setApplication(bot, undefined);
			}
			for (const [bot, row] of wanted) {
				if (running.has(bot)) continue;
				let token: string;
				try {
					token = await withSecret(
						secrets,
						{ thing: bot, token: row.token },
						(bytes) => new TextDecoder().decode(bytes),
						ctx,
					);
				} catch (error) {
					reportError(`discord: bot ${bot}'s token can't be read`, error, ctx);
					setStatus(bot, { kind: "failed", why: "other", detail: "the token can't be read from Secrets" });
					continue;
				}
				const run: Running = {
					link: new Link({
						token,
						gateway: process.env.PI_DISCORD_GATEWAY_URL ?? GATEWAY_URL,
						api: process.env.PI_DISCORD_API_URL ?? API_URL,
						// Cast: `ws`'s socket has the WHATWG listeners the gateway uses (`message`'s `data`, `close`'s code).
						socket: (url) => new WebSocket(url) as unknown as GatewaySocket,
						fetch: globalThis.fetch,
						timers: GLOBAL_TIMERS,
						events: {
							status: (status) => {
								if (links.value.get(bot) !== run) return;
								setStatus(bot, statusOf(status));
								// A new gateway session (a start, a reconnect after an outage): what was missed meanwhile.
								if (status.kind === "ready")
									void catchUp(bot, run).catch(async (error: unknown) =>
										reportError(`discord: bot ${bot}'s catch-up`, error, await live),
									);
								if (
									status.kind === "ready" &&
									status.application !== undefined &&
									isSnowflake(status.application)
								) {
									setApplication(bot, status.application);
									// Discord names the application for sure (a token it can't be read from included).
									const application = status.application;
									void live
										.then((background) => self.tx((tx) => adopt(tx, bot, application), background))
										.catch(async (error: unknown) =>
											reportError(`discord: bot ${bot}'s application`, error, await live),
										);
								}
							},
							channels: (list) => {
								if (links.value.get(bot) !== run) return;
								seen.set({ ...seen.value, [bot]: list });
								void serverProjects(bot, run);
							},
							message: (message) =>
								void onMessage(bot, run, message).catch(async (error: unknown) =>
									reportError("discord: a message from Discord", error, await live),
								),
						},
						report: (what, error) => reportError(what, error, ctx),
					}),
					secret: row.token,
					awaiting: new Map(),
					pending: new Map(),
					mentions: new Map(),
					botTurns: new Map(),
				};
				running.set(bot, run);
				setStatus(bot, CONNECTING);
				// A new connection lists what its gateway reports, nothing an earlier one saw.
				const { [bot]: _before, ...others } = seen.value;
				seen.set(others);
				setApplication(bot, applicationOfToken(token));
				run.link.start();
			}
			// A bot gone or switched off shows no channels it saw.
			const kept = Object.fromEntries(Object.entries(seen.value).filter(([bot]) => running.has(bot as BotId)));
			if (Object.keys(kept).length !== Object.keys(seen.value).length) seen.set(kept);
		});

		self.on(channelRows, ({ value: rows }, ctx) => {
			if (rows.length >= CHANNELS_MAX)
				reportWarning(`discord: more than ${CHANNELS_MAX} channel rows; the rest are left out`, ctx);
			byChannel = new Map(rows.map((row) => [channelKey(row.bot, row.channel), row]));
			bySession = new Map(
				rows.flatMap((row) => (row.on && row.session !== undefined ? [[row.session, row] as const] : [])),
			);
			for (const [bot, run] of links.value) void serverProjects(bot, run);
		});

		// Secrets of a bot other than its token now (a save cancelled half-way) go at the start.
		self.onLive(async (ctx) => {
			const rows = await self.tx((tx) => tx.page(bots, query(Bots), BOTS_MAX), ctx);
			for (const row of rows.items)
				await secrets.keepOnly({ thing: row.bot, tokens: row.token === "" ? [] : [row.token] }, ctx);
		});

		return {
			bots: self.derive(
				[botRows, channelRows, statuses, seen, applications],
				([rows, channelList, now, known, ids]) => viewsOf(rows, channelList, now, known, ids),
			),
			sessions: self.derive([channelRows, seen], ([rows, known]) => bridgesOf(rows, known)),
			made: ({ bot, workspace, owner }, ctx) =>
				self.tx(async (tx) => {
					tx.put(bots, { bot, workspace, ...(owner === undefined ? {} : { owner }), token: "", enabled: true });
					return null;
				}, ctx),
			setToken: async ({ bot, token }, ctx) => {
				const value = new TextEncoder().encode(token.trim());
				let secret: string;
				try {
					secret = await secrets.put({ thing: bot, value }, ctx);
				} finally {
					value.fill(0);
				}
				let before: string;
				try {
					before = await self.tx(async (tx) => {
						const row = await tx.get(bots, { bot });
						if (row === undefined) throw invalid("args", `discord: no bot ${bot}`);
						tx.update(bots, { bot }, { token: secret });
						// Another application's token starts the bot over now; one it can't be read from, at READY.
						const application = applicationOfToken(token);
						if (application !== undefined) await adopt(tx, bot, application);
						return row.token;
					}, ctx);
				} catch (error) {
					await secrets.remove({ thing: bot, token: secret }, ctx);
					throw error;
				}
				if (before !== "") await secrets.remove({ thing: bot, token: before }, ctx);
				return null;
			},
			removeToken: async ({ bot }, ctx) => {
				const before = await self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					if (row === undefined || row.token === "") return "";
					tx.update(bots, { bot }, { token: "" });
					return row.token;
				}, ctx);
				if (before !== "") await secrets.remove({ thing: bot, token: before }, ctx);
				return null;
			},
			setEnabled: ({ bot, enabled }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(bots, { bot })) === undefined) throw invalid("args", `discord: no bot ${bot}`);
					tx.update(bots, { bot }, { enabled });
					return null;
				}, ctx),
			switchChannel: ({ bot, channel, on }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(bots, { bot })) === undefined) throw invalid("args", `discord: no bot ${bot}`);
					// The bot's channels as stored before this write (a page reads no write of its own transaction).
					const all = await tx.page(
						channels,
						query(Channels).where((each) => eq(each.bot, bot)),
						CHANNELS_MAX,
					);
					const row = all.items.find((each) => each.channel === channel);
					if (row === undefined) tx.put(channels, { bot, channel, on });
					else if (row.on !== on) tx.update(channels, { bot, channel }, { on });
					// Switched on, the channel's first batch starts now: nothing said before reaches the agent.
					// The id just before this millisecond's first: a message written in it is after the cursor.
					if (on && row?.on !== true)
						tx.put(cursors, { bot, channel, after: String(BigInt(snowflakeAt(Date.now())) - 1n) });
					const others = all.items
						.filter((each) => each.on && each.channel !== channel)
						.map((each) => each.channel);
					return on ? [...others, channel].sort() : others;
				}, ctx),
			clear: ({ bot }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(bots, { bot });
					tx.deleteWhere(channels, (row) => eq(row.bot, bot));
					tx.deleteWhere(threads, (row) => eq(row.bot, bot));
					tx.deleteWhere(cursors, (row) => eq(row.bot, bot));
					tx.deleteWhere(servers, (row) => eq(row.bot, bot));
					tx.delete(apps, { bot });
					return null;
				}, ctx),
			ended: async ({ session, report }, ctx) => {
				await onEnded(session, report, ctx);
				return null;
			},
			sendFile: async ({ session, conversation, name, data, text }, ctx) => {
				const channel = bySession.get(session);
				if (channel === undefined) throw invalid("args", "discord: this session is no Discord channel's");
				const run = links.value.get(channel.bot);
				if (run === undefined) throw invalid("args", "discord: the bot is not connected to Discord now");
				// A thread's subagent sends to its thread; the main agent (and any other conversation) to the channel.
				const rows = await self.tx(
					(tx) =>
						tx.page(
							threads,
							query(Threads).where((row) => eq(row.bot, channel.bot)),
							CHANNELS_MAX,
						),
					ctx,
				);
				const thread = rows.items.find((row) => row.session === session && row.conversation === conversation);
				const target = thread?.thread ?? channel.channel;
				const limit = run.link.uploadLimit(target);
				if (data.length > limit)
					throw invalid(
						"args",
						`discord: ${name} is ${(data.length / 1048576).toFixed(1)} MiB; this server takes at most ${limit / 1048576} MiB a message`,
					);
				await run.link.rest.postFile(target, name, data, text ?? "");
				return { channel: target };
			},
		};
	});
}

/** Who makes bot `bot`'s sessions and projects: the person who made it, else the bot. */
function makerOf(bot: BotId, owner: PersonId | undefined): Source {
	return owner === undefined ? { kind: "thing", thing: bot } : { kind: "person", person: owner };
}

/** Where an attachment went: its path on the session's machine, or why it isn't there. */
type SavedFile = { readonly key: string; readonly path?: string; readonly error?: string };

/** `error`'s words, at most 500 characters. */
function messageOf(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

/** The key of bot `bot`'s channel `channel` in the bridge's memory. */
function channelKey(bot: BotId, channel: string): string {
	return JSON.stringify([bot, channel]);
}

/** A gateway's status as the bot shows it. */
function statusOf(status: GatewayStatus): BotStatus {
	switch (status.kind) {
		case "connecting":
			return { kind: "connecting", detail: status.detail.slice(0, 1000) };
		case "ready":
			return { kind: "connected", user: (status.user.global_name ?? status.user.username).slice(0, 200) };
		case "failed":
			return { kind: "failed", why: status.why, detail: status.detail.slice(0, 1000) };
	}
}

/** What a run's end posts: its answer, why there is none, or nothing (a quiet one). */
function textOf(end: RunEnded): string | undefined {
	switch (end.kind) {
		case "answer":
			return end.text;
		case "quiet":
			return undefined;
		case "failed":
			return `⚠️ No answer (${end.reason}${end.detail === "" ? "" : `: ${end.detail}`})`;
	}
}

/** Discord's codes for a permission the bot lacks: Missing Access, Missing Permissions. */
const LACKS_PERMISSION: ReadonlySet<number> = new Set([50001, 50013]);

/** The small line under an answer that is in the channel because `error` kept it from a thread, which needs `needs`. */
function noThread(error: unknown, needs: string): string {
	if (!(error instanceof DiscordError)) return "-# Not in a thread: Discord didn't answer.";
	const why = LACKS_PERMISSION.has(error.code) ? `the bot needs the permission ${needs} here` : wordsOf(error);
	return `-# Not in a thread: ${why}.`;
}

/**
 * Every bot's view (see `BotView`) from its row, its channel rows, its link's status, the channels it sees and its
 * application's id.
 */
function viewsOf(
	rows: readonly { bot: BotId; token: string; enabled: boolean }[],
	channelRows: readonly ChannelRow[],
	statuses: Readonly<Record<string, BotStatus>>,
	seen: Readonly<Record<string, readonly KnownChannel[]>>,
	applications: Readonly<Record<string, string>>,
): Record<string, BotView> {
	const views: Record<string, BotView> = {};
	for (const row of rows) {
		const own = new Map(
			channelRows.filter((each) => each.bot === row.bot).map((each) => [each.channel as string, each]),
		);
		// What the connected bot's gateway reports now, nothing else: no channel of a server it left or of another bot.
		const known = seen[row.bot] ?? [];
		const channelsOf: BotChannel[] = known.map((each) => {
			const stored = own.get(each.id);
			return {
				// Cast: a channel's id as Discord sent it (a snowflake).
				channel: each.id as ChannelId,
				name: each.name.slice(0, 200),
				guild: each.guild.slice(0, 200),
				on: stored?.on ?? false,
				session: stored?.on === true ? (stored.session ?? null) : null,
			};
		});
		views[row.bot] = {
			status: !row.enabled ? OFF : row.token === "" ? NO_TOKEN : (statuses[row.bot] ?? CONNECTING),
			token: row.token !== "",
			application: row.token === "" ? "" : (applications[row.bot] ?? ""),
			enabled: row.enabled,
			channels: channelsOf,
		};
	}
	return views;
}

/** Every bridged session's channel, by the session's id (names as its bot sees them now, `""` while unseen). */
function bridgesOf(
	rows: readonly ChannelRow[],
	seen: Readonly<Record<string, readonly KnownChannel[]>>,
): Record<string, Bridge> {
	const bridges: Record<string, Bridge> = {};
	for (const row of rows) {
		if (!row.on || row.session === undefined) continue;
		const known = seen[row.bot]?.find((each) => each.id === row.channel);
		bridges[row.session] = { channel: known?.name ?? "", guild: known?.guild ?? "" };
	}
	return bridges;
}

/** What the bridge asks a channel's main agent to start thread `place`'s subagent with (English: it is a prompt). */
function setupText({ thread, parent }: Extract<Place, { kind: "thread" }>): string {
	const name = threadAgent(thread.id as ChannelId);
	const where = `#${parent.name}${parent.guild === "" ? "" : ` of the server "${parent.guild}"`}`;
	// Forked: it starts from the main conversation as it was before this request (it knows the channel's talk so far,
	// and not this request), with the main agent's model and tools.
	const task =
		`From now on you answer in the Discord thread "${thread.name}" of ${where}, opened from the channel you know, ` +
		"bridged by the Discord plugin: when someone mentions you there, the Discord plugin sends you what was written in " +
		"the thread since you were last mentioned (the first time: since it started, its starter message included), and " +
		"your final answer is posted to the thread. Answer this message with the one word: ready";
	return (
		`The Discord thread "${thread.name}" was opened in ${where}. It gets a subagent of its own, forked from this ` +
		"conversation, which the Discord plugin talks to directly. Run exactly this script now, then end your turn with " +
		"the one word: ok\n\n" +
		"```js\n" +
		`const name = ${JSON.stringify(name)};\n` +
		`const task = ${JSON.stringify(task)};\n` +
		"try {\n" +
		'\treturn await tools.pi__subagents__tools__spawn({ name, task, context: "fork", wait: true });\n' +
		"} catch {\n" +
		'\treturn await tools.pi__subagents__tools__send({ to: name, message: "Answer with the one word: ready", wait: true });\n' +
		"}\n" +
		"```"
	);
}

/** Resolves once `ctx` is aborted (the attempt ended). */
function untilAborted(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const signal = ctx.abortSignal;
	if (signal === undefined) return new Promise(() => {});
	if (signal.aborted) return Promise.resolve();
	return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
}
