// The Discord plugin on a session's worker: one always-installed extension. In a session bridged to a Discord channel
// it tells the main agent and the threads' subagents how they are bridged (a prompt section), and reports each run's
// end of those conversations to the server (`DiscordRelay`), which posts the answers to Discord. A run that only
// answered people writing in Pi, or only the bridge's own request to start a thread's subagent, is not reported: its
// answer stays in Pi. An answer that is empty or exactly `NO_REPLY` is reported as quiet: nothing is posted. The main
// agent's answer whose first line is `THREAD: <title>` is reported without that line and with the title: it is posted
// in a new thread. In any other session it does nothing but hold the relay, which answers `null` there.
//
// Apart from that, the bot's tool (`send-file-tool.ts`), through the Discord bot tools in effect, and the Discord
// connector's tools (`connector-tools.ts`), where one applies.

import { type Context, contribute, defineFacet, type Reference, until } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineExtension,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	type RunEnd,
	type RunEndApi,
	section,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	SessionSettings,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { serveChannelWorker } from "./channel-worker.ts";
import { serveConnectorTools } from "./connector-tools.ts";
import { BOT_SWITCHES, BotToolsKind } from "./contract.ts";
import { BRIDGE_NAME, type Bridge, DiscordRelay, type RunEnded, THREAD_TITLE_MAX, threadOfAgent } from "./own.ts";
import { discordPlugin } from "./plugin.ts";
import { BOTS, SEND_FILE_NAME, sendFileTool } from "./send-file-tool.ts";

/** How long a run's end waits for the server's first word on the bridge before it reports anyway. */
const BRIDGE_WAIT_MS = 2_000;

/** How many entries of a run are read at most to find its inputs (a page is 100). */
const RUN_PAGES_MAX = 50;

/** Run failures that are nobody's news in Discord: a Stop, a reset, nothing to answer. */
const QUIET_FAILURES: ReadonlySet<string> = new Set(["aborted", "reset", "nothing_to_answer"]);

/**
 * The set's own make, config and switch. Pi Roam up to 1.12 lists them in the set's own namespace, by `description`;
 * later ones in `namespace`, the bot's (no line more in every request), and take `makes` too. Each reads its own fields;
 * the later one's types refuse them together, hence the cast.
 */
const BOT_SET = {
	description: "Discord bot tools: whether the agents at and below their place have the bot's tool.",
	namespace: BOTS,
	makes: "a bot",
	names: BOT_SWITCHES,
	seed: "Discord bot tools",
} as unknown as Parameters<typeof switchesTools>[2];

export default defineFacet((host, self) => {
	serveChannelWorker(host);
	serveConnectorTools(self);
	switchedTools(self, BotToolsKind, [sendFileTool()], BOTS);
	switchesTools(self, BotToolsKind, BOT_SET);
	// The extension reads registries and holds the relay: a registry is read from an object's `self`.
	contribute(host, discordPlugin.id("relay"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		const settings = self.registry(SessionSettings);
		const relay = self.get(DiscordRelay, { session });
		/** Which conversation `api`'s is to the bridge: the main one, a thread's subagent, or none of its. */
		const roleOf = (conversation: Parameters<typeof conversationKey>[0]) => {
			const now = settings.value;
			if (now === undefined || now === null || !now.known) return undefined;
			const key = conversationKey(conversation);
			if (now.main === key) return { key, main: true } as const;
			const name = now.conversations.get(key)?.name;
			return name !== undefined && threadOfAgent(name) !== undefined
				? ({ key, main: false, subagent: name } as const)
				: undefined;
		};
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: discordPlugin.id("bridge"),
				sections: [
					// Read as it is now, never waited for: no request of any session waits on the bridge.
					section("discord", ({ conversationId, agent }) => {
						const role = roleOf(conversationId);
						if (role === undefined) return undefined;
						const bridge = bridgeKnown(relay);
						if (bridge === null || bridge === undefined) return undefined;
						// Said only while it can be called: the Discord bot tools are switched per place.
						const sends = agent.callable.some(({ name }) => name === SEND_FILE_NAME);
						return role.main ? mainText(bridge, sends) : threadText(sends);
					}),
				],
				hooks: [
					hook(GenerationTask, {
						onRunEnd: async (end, api, context) => {
							const role = roleOf(api.conversationId);
							if (role === undefined || (await bridgeNow(relay, context)) === null) return;
							const ended = await reportOf(end, api, role.main, context);
							if (ended === undefined) return;
							await chord(
								async (ctx) =>
									(await ctx.get(DiscordRelay, { session })).ended(
										{
											conversation: role.key,
											main: role.main,
											...(role.main ? {} : { subagent: role.subagent }),
											end: ended,
										},
										ctx,
									),
								context,
							);
						},
					}),
				],
			}),
		]);
	});
});

/** The bridge as the server said it last; `undefined` before its first word. */
function bridgeKnown(relay: Reference<typeof DiscordRelay>): Bridge | null | undefined {
	try {
		return relay.bridge.value;
	} catch {
		return undefined;
	}
}

/**
 * The bridge as the server says it now (`null`: this session is no channel's), waiting a moment for its first word;
 * `undefined` when none came (a cold link): a section is then left out, a run's end still reported.
 */
async function bridgeNow(relay: Reference<typeof DiscordRelay>, context: Context): Promise<Bridge | null | undefined> {
	const known = bridgeKnown(relay);
	if (known !== undefined) return known;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			until(relay.bridge, () => true, context),
			new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), BRIDGE_WAIT_MS);
			}),
		]);
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * What run end `end` of the main conversation (`main`) or a thread's subagent reports, read through `api`; `undefined`:
 * nothing for Discord (see the file's head).
 */
async function reportOf(end: RunEnd, api: RunEndApi, main: boolean, context: Context): Promise<RunEnded | undefined> {
	if (end.kind === "unanswered") {
		if (QUIET_FAILURES.has(end.reason)) return undefined;
		if (end.first !== undefined && end.last !== undefined && !(await forDiscord(api, end.first, end.last, context)))
			return undefined;
		return { kind: "failed", reason: end.reason, detail: (end.detail ?? "").slice(0, 2000) };
	}
	if (!(await forDiscord(api, end.first, end.last, context))) return undefined;
	return answerEnd(answerText(await api.entry(end.answer, context)), main);
}

/** The first line of an answer that goes to a new thread, before the title. */
const THREAD_MARK = "THREAD:";

/**
 * What the final answer `text` of the main conversation (`main`) or a thread's subagent reports. A first line
 * `THREAD: <title>` is never posted. Its title is reported only by the main conversation (Discord has no threads in
 * threads) and with an answer below it: without a title the answer is a plain one, without an answer the title is the
 * answer (an agent that wrote it all on that line).
 */
export function answerEnd(text: string, main: boolean): RunEnded {
	let answer = text;
	let title = "";
	if (text.startsWith(THREAD_MARK)) {
		const [line = "", ...below] = text.slice(THREAD_MARK.length).split("\n");
		title = line.trim();
		answer = below.join("\n").trim();
		if (answer === "") [answer, title] = [title, ""];
	}
	if (answer === "" || answer === NO_REPLY) return { kind: "quiet" };
	return { kind: "answer", text: answer, ...(main && title !== "" ? { thread: cutTitle(title) } : {}) };
}

/** `title` within Discord's length, no character (a surrogate pair) cut in half. */
function cutTitle(title: string): string {
	return title
		.slice(0, THREAD_TITLE_MAX)
		.replace(/[\uD800-\uDBFF]$/, "")
		.trimEnd();
}

/** The whole answer of a run with nothing worth posting (a scheduled check with nothing new). */
const NO_REPLY = "NO_REPLY";

/** What the agents are told of `NO_REPLY`. */
const NO_REPLY_TEXT =
	`When there is nothing worth posting (a scheduled check with nothing new), answer with exactly ${NO_REPLY}: ` +
	"nothing is posted.";

/** What the main agent is told of answering in a new thread. */
const THREAD_TEXT =
	"Answer short exchanges in the channel itself. When the question is long and involved, when your answer is long or " +
	"technical, or when somebody asks for a thread, answer in a new Discord thread, started on the message that mentions " +
	`you: make the first line of your final answer exactly \`${THREAD_MARK} <title>\` (a short title; the line is not ` +
	"posted) and write the answer below it. What people ask in that thread later, its own subagent answers.";

/**
 * Whether the run from entry `first` to `last` answers anyone but people writing in Pi and the bridge's own requests:
 * a Discord message, a subagent's report, another agent; also a run with no input (a resumed one) or one too long to
 * read whole.
 */
async function forDiscord(api: RunEndApi, first: EntryId, last: EntryId, context: Context): Promise<boolean> {
	let cursor: Parameters<RunEndApi["entries"]>[2];
	let inputs = 0;
	for (let page = 0; page < RUN_PAGES_MAX; page++) {
		const read = await api.entries({ minEntryId: first, maxEntryId: last, order: "ascending" }, 100, cursor, context);
		for (const entry of read.items) {
			const author = inputAuthor(entry);
			if (author === undefined) continue;
			inputs++;
			if (author.kind === "person") continue;
			if (author.kind === "plugin" && author.plugin === discordPlugin.name && author.name === BRIDGE_NAME) continue;
			return true;
		}
		cursor = read.next;
		if (cursor === undefined) return inputs === 0;
	}
	return true;
}

/** An answer's words: its assistant message's text parts, joined; `""` for none. */
function answerText(entry: EntryRecord | undefined): string {
	const message = entry?.model?.[0];
	if (message?.role !== "assistant") return "";
	return message.content
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("")
		.trim();
}

/** What the agents are told of `send_file` while they have it. */
const SEND_FILE_TEXT = ` To send a file, call ${SEND_FILE_NAME}.`;

/**
 * What the main agent of a channel's session is told (English: prompts are never translated), with `sends` how it sends
 * a file.
 */
export function mainText({ channel, guild }: Bridge, sends: boolean): string {
	const where =
		channel === ""
			? "a Discord channel"
			: `the Discord channel #${channel}${guild === "" ? "" : ` of the server "${guild}"`}`;
	return (
		`This session is ${where}, bridged by the Discord plugin. You are pulled in when someone mentions you there: an ` +
		"input from the Discord plugin is what was written in the channel since you were last mentioned, oldest first, " +
		"one `Name (<@id>): text` paragraph each (write <@id> to mention someone), its last one the message that mentions " +
		"you; attachments are saved on your machine, their paths given. Your final answer of each run is posted to the " +
		"channel as the reply, unless the run only answered people writing in Pi: write Discord Markdown (no tables, no " +
		`HTML); a long answer is split into messages of 2000 characters. ${THREAD_TEXT} ${NO_REPLY_TEXT}` +
		`${sends ? SEND_FILE_TEXT : ""} ` +
		"Each thread of the channel has a subagent of its own, named " +
		"discord-<thread id>, which the Discord plugin talks to directly: never message those subagents or repeat their " +
		`answers. When "${BRIDGE_NAME}" asks you to start or wake one, do exactly what it says and nothing else.`
	);
}

/** What a thread's subagent is told (as `mainText`). */
export function threadText(sends: boolean): string {
	return (
		"You are the agent of a Discord thread, bridged by the Discord plugin. You are pulled in when someone mentions you " +
		"there: an input from the Discord plugin is what was written in the thread since you were last mentioned, oldest " +
		"first, one `Name (<@id>): text` paragraph each, its last one the message that mentions you; attachments are saved " +
		"on your machine, their paths given. Your final answer to each is posted to the thread as the reply: write Discord " +
		`Markdown (no tables, no HTML); a long answer is split into messages of 2000 characters. ${NO_REPLY_TEXT}` +
		(sends ? SEND_FILE_TEXT : "")
	);
}
