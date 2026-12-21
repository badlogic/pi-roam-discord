// `DiscordWorker` on a session's worker, for the server alone: the channel commands (stop, status, compact) on a
// conversation, and Discord attachments downloaded into the uploads folder of the machine that conversation works on
// (`<uploads>/<session>`, where a composer's uploads land), each at most `FILE_BYTES_MAX`.

import { randomBytes } from "node:crypto";
import {
	type Admission,
	allow,
	type Context,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, type LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { InboxDoc, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { MachineUploads } from "@earendil-works/pi-roam/v1/worker/environments";
import { type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { type Command, DiscordWorker, FILE_BYTES_MAX, type SavedFile } from "./own.ts";

const SERVER: Admission<Record<string, never>> = allow({});
const NOT_SERVER: Admission<never> = deny("discord: the server only");

/** Serves `DiscordWorker` on a session's worker `host`. */
export function serveChannelWorker(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		DiscordWorker,
		({ session }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const uploads = self.registry(MachineUploads);
			const open = async (ctx: Context): Promise<OpenHarness> =>
				(await until(harness, (value) => value !== undefined, ctx))!;
			/** Conversation `asked`, else the main one. */
			const keyOf = async (asked: ConversationKey | undefined, ctx: Context): Promise<ConversationKey> => {
				if (asked !== undefined) return asked;
				const known = await until(settings, (value) => value !== undefined, ctx);
				if (known === null || known === undefined || !known.known)
					throw invalid("args", "discord: no main conversation");
				return known.main;
			};
			return {
				command: async ({ conversation, command }, ctx) => {
					const harnessNow = await open(ctx);
					const key = await keyOf(conversation, ctx);
					return { text: await run(command, harnessNow, key, session, ctx) };
				},
				save: async ({ conversation, files }, ctx) => {
					const harnessNow = await open(ctx);
					const key = await keyOf(conversation, ctx);
					// A worker just started: its settings (where the conversation works) applied first.
					await harnessNow.ready(ctx);
					const location = await harnessNow.location(key, ctx);
					// Cast: a placed location is a location as a request names it (its folder a placed path).
					const env = location === undefined ? undefined : await harnessNow.env(location as LocationInput, ctx);
					if (env === undefined)
						return files.map((file) => ({ key: file.key, error: "the session works on no machine" }));
					const folder = await env.joinPath([await uploads.value.folder(env, ctx), session], ctx);
					if (!folder.ok) return files.map((file) => ({ key: file.key, error: folder.error.message }));
					const made = await env.createDir(folder.value, { recursive: true }, ctx);
					if (!made.ok) return files.map((file) => ({ key: file.key, error: made.error.message }));
					const saved: SavedFile[] = [];
					for (const file of files) {
						try {
							const bytes = await download(file.url, ctx);
							const name = `${randomBytes(4).toString("hex")}-${safeName(file.name)}`;
							const path = await env.joinPath([folder.value, name], ctx);
							if (!path.ok) throw path.error;
							const written = await env.writeFile(path.value, bytes, ctx);
							if (!written.ok) throw written.error;
							saved.push({ key: file.key, path: path.value });
						} catch (error) {
							saved.push({
								key: file.key,
								error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
							});
						}
					}
					return saved;
				},
			};
		},
		{
			admit: (_params, principal) => constant(principal.kind === "server" ? SERVER : NOT_SERVER),
		},
	);
}

/** Runs channel command `command` on conversation `key` of session `session`: its reply's words. */
async function run(
	command: Command,
	open: OpenHarness,
	key: ConversationKey,
	session: SessionId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	const id = conversationId(key);
	const live = await open.durable.snapshot(LiveDoc, id, ctx);
	const inbox = await open.durable.snapshot(InboxDoc, id, ctx);
	const queued = (inbox?.items ?? []).filter((item) => item.mode !== "write").length;
	const working = live?.run !== undefined;
	const compacting = live?.compactions?.length ?? 0;
	switch (command) {
		case "stop": {
			if (!working && queued === 0) return "Nothing is running.";
			await stopConversation(open, key, ctx);
			return "Stopped.";
		}
		case "compact": {
			const feed = await ctx.get(AgentConversation, { session, conversation: key });
			await withTicks(feed, "configure")!.compact({}, ctx);
			return "Compacting the context.";
		}
		case "status":
			return [
				`Working: ${working ? "yes" : "no"}`,
				...(compacting > 0 ? ["Compacting: yes"] : []),
				`Queued: ${queued}`,
			].join("\n");
	}
}

/** `url`'s bytes, at most `FILE_BYTES_MAX` (a larger file is refused). */
async function download(url: string, ctx: Context): Promise<Uint8Array> {
	const response = await fetch(url, ctx.abortSignal === undefined ? {} : { signal: ctx.abortSignal });
	if (!response.ok || response.body === null) throw new Error(`download failed: ${response.status}`);
	const declared = Number(response.headers.get("content-length") ?? "0");
	if (declared > FILE_BYTES_MAX) throw new Error("too large to download");
	const parts: Uint8Array[] = [];
	let size = 0;
	for await (const part of response.body) {
		size += part.length;
		if (size > FILE_BYTES_MAX) throw new Error("too large to download");
		parts.push(part);
	}
	return Buffer.concat(parts);
}

/** `name` as a file name anywhere: letters, digits, dots, dashes and underscores, at most 100 characters. */
function safeName(name: string): string {
	const safe = name
		.replace(/[^A-Za-z0-9._-]+/g, "_")
		.replace(/^\.+/, "_")
		.slice(-100);
	return safe === "" ? "file" : safe;
}
