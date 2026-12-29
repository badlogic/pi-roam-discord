// What the Discord plugin's own facets share and nobody else uses: the relay a session's worker reports its runs'
// ends to, the names its inputs are sent under, and how a thread's subagent is named.

import {
	bytes,
	evolve,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import type { ChannelId } from "./contract.ts";
import { discordPlugin } from "./plugin.ts";

/** The largest file the bridge moves either way: an attachment downloaded into a session, a file an agent sends. */
export const FILE_BYTES_MAX = 25 * 1024 * 1024;

/** What a session bridged to a channel knows of it: the channel's and its server's names (`""` while unknown). */
export const Bridge = obj({ channel: str({ max: 200 }), guild: str({ max: 200 }) });

/** What a bridged session knows of its channel (see `Bridge`). */
export type Bridge = Static<typeof Bridge>;

/** The most characters Discord takes in a thread's name. */
export const THREAD_TITLE_MAX = 100;

/** A run with nothing to post (see `RunEnded`). */
const QUIET = obj({ kind: lit("quiet") });

/** A run that failed (see `RunEnded`). */
const FAILED = obj({ kind: lit("failed"), reason: str({ max: 100 }), detail: str({ max: 2000 }) });

/**
 * How a run of a bridged session's conversation ended, as its worker reports it: its final answer's words, with
 * `thread` (the main conversation's only) the title of the new Discord thread they go to; nothing to post (`quiet`: an
 * empty answer or exactly `NO_REPLY`; its "typing…" stops); or why it failed (Durable's `runFailure` reason and detail).
 */
export const RunEnded = union([
	obj({ kind: lit("answer"), text: str(), thread: opt(str({ min: 1, max: THREAD_TITLE_MAX })) }),
	QUIET,
	FAILED,
]);

/** How a run ended (see `RunEnded`). */
export type RunEnded = Static<typeof RunEnded>;

/** Whose run a report is of: the conversation, whether it is main, its subagent's name. */
const RUN = {
	conversation: ConversationKey,
	main: union([lit(true), lit(false)]),
	subagent: opt(str({ max: 200 })),
};

/** What a worker reports of one run's end: whose run it was, and the end. */
export const RunReport = obj({ ...RUN, end: RunEnded });

/** One run's end as reported (see `RunReport`). */
export type RunReport = Static<typeof RunReport>;

/**
 * `DiscordRelay` before an answer could name a thread. An apply loads the server before the sessions' workers: a run
 * that ends in between is reported by a worker still on this version, which the server serves so its answer is posted.
 */
export const DiscordRelayV2 = discordPlugin.remote("relay", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { bridge: union([Bridge, nul()]) },
	methods: {
		ended: method(obj({ ...RUN, end: union([obj({ kind: lit("answer"), text: str() }), QUIET, FAILED]) })),
		/**
		 * Posts file `name` (`data`) with `text` to where `conversation` answers (the channel for the main one, its thread
		 * for a thread's subagent); answers where it went, refused when the session is no channel's or the file is too
		 * large for the server.
		 */
		sendFile: method(
			obj({
				conversation: ConversationKey,
				name: str({ min: 1, max: 300 }),
				data: bytes({ max: FILE_BYTES_MAX }),
				text: opt(str({ max: 2000 })),
			}),
			obj({ channel: str() }),
		),
	},
});

/**
 * Session `session`'s bridge to Discord, for that session's own worker alone: `bridge`, the channel it is bridged to
 * (`null`: none, the session is no channel's), and `ended`, where the worker reports each run's end of its main
 * conversation and of its threads' subagents (the server posts the answers to Discord).
 */
export const DiscordRelay = evolve(DiscordRelayV2, (e) => e.args("ended", RunReport));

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

/** The channel commands: a mention of the bot whose remaining text is exactly one (any case, an optional leading `/`). */
export const COMMANDS = ["stop", "status", "compact"] as const;

/** A channel command (see `COMMANDS`). */
export type Command = (typeof COMMANDS)[number];

/** The most attachments one batch downloads. */
export const FILES_MAX = 20;

/**
 * What the server asks of session `session`'s worker for its Discord channel, the server alone: `command` runs a
 * channel command on `conversation` (the main one when left out) and answers its reply's words; `location` answers
 * where `conversation` works (its own location, else its owner's, else the session's; `null`: nowhere), so the server
 * writes a batch's attachments there through the machine's connection.
 */
export const DiscordWorker = discordPlugin.remote("worker", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		command: method(obj({ conversation: opt(ConversationKey), command: oneOf(...COMMANDS) }), obj({ text: str() })),
		location: method(obj({ conversation: opt(ConversationKey) }), union([Location, nul()])),
	},
});

/** The command `content` (a message mentioning the bot) is, if it is one: with `mentions` taken out, exactly one. */
export function commandOf(content: string, mentions: readonly string[]): Command | undefined {
	let rest = content;
	for (const mention of mentions) rest = rest.replaceAll(mention, "");
	const word = rest.trim().toLowerCase().replace(/^\//, "");
	return COMMANDS.find((command) => command === word);
}
