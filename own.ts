// What the Discord plugin's own facets share and nobody else uses: the relay a session's worker reports its runs'
// ends to, the names its inputs are sent under, and how a thread's subagent is named.

import { lit, method, nul, obj, opt, Server, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ChannelId } from "./contract.ts";
import { discordPlugin } from "./plugin.ts";

/** What a session bridged to a channel knows of it: the channel's and its server's names (`""` while unknown). */
export const Bridge = obj({ channel: str({ max: 200 }), guild: str({ max: 200 }) });

/** What a bridged session knows of its channel (see `Bridge`). */
export type Bridge = Static<typeof Bridge>;

/**
 * How a run of a bridged session's conversation ended, as its worker reports it: its final answer's words, or why it
 * failed (Durable's `runFailure` reason and detail).
 */
export const RunEnded = union([
	obj({ kind: lit("answer"), text: str() }),
	obj({ kind: lit("failed"), reason: str({ max: 100 }), detail: str({ max: 2000 }) }),
]);

/** How a run ended (see `RunEnded`). */
export type RunEnded = Static<typeof RunEnded>;

/** What a worker reports of one run's end: the conversation, whether it is main, its subagent's name, the end. */
export const RunReport = obj({
	conversation: ConversationKey,
	main: union([lit(true), lit(false)]),
	subagent: opt(str({ max: 200 })),
	end: RunEnded,
});

/** One run's end as reported (see `RunReport`). */
export type RunReport = Static<typeof RunReport>;

/**
 * Session `session`'s bridge to Discord, for that session's own worker alone: `bridge`, the channel it is bridged to
 * (`null`: none, the session is no channel's), and `ended`, where the worker reports each run's end of its main
 * conversation and of its threads' subagents (the server posts the answers to Discord).
 */
export const DiscordRelay = discordPlugin.remote("relay", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { bridge: union([Bridge, nul()]) },
	methods: { ended: method(RunReport) },
});

/**
 * The name the bridge's own requests to a session's main agent are sent under (starting a thread's subagent): a run
 * answering only these is never posted to Discord.
 */
export const BRIDGE_NAME = "Discord bridge";

/** The name a Discord user's message is sent under: their name there, marked as Discord's. */
export function authorName(user: string): string {
	return `${user} (Discord)`;
}

/** What the subagents of threads are named: this, then the thread's id. */
const THREAD_AGENT = "discord-";

/** The name of thread `thread`'s subagent. */
export function threadAgent(thread: ChannelId): string {
	return `${THREAD_AGENT}${thread}`;
}

/** The thread whose subagent is named `name`; `undefined` for any other subagent. */
export function threadOfAgent(name: string): ChannelId | undefined {
	if (!name.startsWith(THREAD_AGENT)) return undefined;
	const id = name.slice(THREAD_AGENT.length);
	// Cast: a thread's id, as `threadAgent` wrote it (a snowflake's digits).
	return /^[0-9]+$/.test(id) ? (id as ChannelId) : undefined;
}
