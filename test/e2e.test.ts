// The bridge end to end: a real Pi Roam server with this plugin and a faux model, a stand-in Discord on localhost
// (`fake-discord.ts`). The owner adds a bot in Pi, pastes its token and switches a channel on; then a message in the
// channel makes the channel's session and its main agent's answer is posted back, and a message in a thread of it has
// the main agent spawn the thread's subagent, whose answers are posted to the thread (the subagent's "ready" and the
// main agent's "ok" stay in Pi). Also: a channel switched off and a bot's message are ignored, people writing in Pi get
// their answers in Pi only, a run answering exactly NO_REPLY posts nothing, an answer with a thread's title goes to a
// new thread on the mention (or, refused, to the channel, once), whose next mention its own subagent answers, an archived channel session is replaced, each
// Discord server's sessions are in a project of its own, a refused token shows, the switch disconnects.
// One server per case: each case's world is its own.

import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	plugin as pluginOf,
	type Reference,
	type SessionId,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type ConversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionControl, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { type BotId, BotKind, type ChannelId } from "../contract.ts";
import { snowflakeAt } from "../discord/inbound.ts";
import { DiscordRelay, DiscordRelayV2, DiscordWorker, threadAgent } from "../own.ts";
import { FAKE_APPLICATION, FakeDiscord } from "./fake-discord.ts";
import { BoxKind } from "./plugins/box/contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The stand-in machine kind's plugin (a machine that is not This device). */
const BOX = fileURLToPath(new URL("./plugins/box/", import.meta.url));

/**
 * The plugin's own files in a folder of their own: the repository can't be a test server's plugin, as Pi Roam's
 * built-in plugins under its `node_modules` would lie inside it.
 */
async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "discord-plugin-"));
	for (const name of await readdir(ROOT))
		if ((/\.(ts|tsx|json|md)$/.test(name) && name !== "package-lock.json") || name === "discord")
			await cp(join(ROOT, name), join(copy, name), { recursive: true });
	return copy;
}
/** A bot token as Discord makes them: its first part the bot's (its application's) id in base64. */
function tokenOf(application: string, secret: string): string {
	return `${btoa(application).replace(/=+$/, "")}.GabcDE.${secret}`;
}

const TOKEN = tokenOf(FAKE_APPLICATION, "first");
/** The same application's token after Reset Token. */
const RESET = tokenOf(FAKE_APPLICATION, "reset");
/** Another application's bot, in no server. */
const OTHER_APPLICATION = "998877665544332211";
const OTHER = tokenOf(OTHER_APPLICATION, "other");
const GENERAL = "100" as ChannelId;
const THREAD = "300";
const RANDOM = "102";

/**
 * The main agent's answers, in the order its requests come: the channel's answer, the bridge's script (the subagent on
 * a model of its own, so its answers are its own script's), and its "ok" (the faux model answers a conversation by how
 * many answers it has).
 */
function mainScript(threadModel: unknown, thread = THREAD, first = "Hello from the channel."): string[] {
	return [
		first,
		callAnswer("codemode", {
			code:
				`const name = ${JSON.stringify(threadAgent(thread as ChannelId))};\n` +
				`try { return await tools.pi__subagents__tools__spawn({ name, task: "Answer with the one word: ready", context: "fork", model: ${JSON.stringify(threadModel)}, wait: true }); }\n` +
				'catch { return await tools.pi__subagents__tools__send({ to: name, message: "Answer with the one word: ready", wait: true }); }',
		}),
		"ok",
		"Second answer.",
	];
}

/** The thread's subagent's answers: its "ready", then its answer to the thread's message. */
// Forked from the main conversation after its one answer, the subagent's first request has one answer before it.
const THREAD_SCRIPT = ["(the main conversation's)", "ready", "Hello from the thread.", "Thread again."];

let t: TestServer;
let discord: FakeDiscord;
let owner: PagePerson;
let bot: BotId;
let pi: WorkspaceId;
let plugin: string;
/** The threads' subagents' model. */
let threadModel: unknown;

/** Runs `fn` as the owner, over a link signed in as them. */
async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(owner, context)).root(fn, context);
}

/** The session defaults living at `workspace` (Pi's, a project's own). */
async function defaultsAt(workspace: WorkspaceId) {
	return t.host.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "" });
		const own = (each: { readonly from: WorkspaceId | null }) => each.from === null;
		const list = await until(things.list, ({ rows }) => rows.some(own), within("the session defaults", ctx));
		return idOf(SessionDefaultsKind, list.rows.find(own)!)!;
	}, context);
}

/** Has new sessions in `at` (Pi) start on a faux model answering with `script`: its session defaults name it. */
async function startSessionsOn(script: readonly string[], name?: string, at: WorkspaceId = pi): Promise<void> {
	const provider = await testModelProvider(
		t,
		{ workspace: pi, by: owner, script, ...(name === undefined ? {} : { name }) },
		context,
	);
	const defaults = await defaultsAt(at);
	await asOwner(async (ctx) => {
		const ref = await ctx.get(SessionDefaultsKind.contract, {
			workspace: at,
			thing: defaults,
		});
		await withTicks(ref, "edit")!.setFields(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
	});
}

beforeEach(async () => {
	discord = await FakeDiscord.start({
		token: TOKEN,
		guild: { id: "g1", name: "Test server" },
		channels: [
			{ id: GENERAL, type: 0, name: "general" },
			{ id: "101", type: 2, name: "voice" },
			{ id: RANDOM, type: 0, name: "random" },
		],
		more: [{ id: THREAD, type: 11, name: "Ideas", parent_id: GENERAL }],
		others: [
			{ token: OTHER, application: OTHER_APPLICATION, name: "Other Bot" },
			{ token: RESET, application: FAKE_APPLICATION, name: "Pi Bot", joined: true },
		],
	});
	process.env.PI_DISCORD_GATEWAY_URL = discord.gateway;
	process.env.PI_DISCORD_API_URL = discord.api;
	plugin = await pluginCopy();
	t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER, BOX] }, context);
	owner = await machineOwner(t, context);
	pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const threads = await testModelProvider(
		t,
		{ workspace: pi, by: owner, script: THREAD_SCRIPT, name: "Threads" },
		context,
	);
	threadModel = { provider: threads, model: ids.model("faux-1"), thinking: "off" } as const;
	await startSessionsOn(mainScript(threadModel));
	bot = await t.host.root(
		async (ctx) =>
			(
				await makeThing(
					await ctx.get(Things, {}),
					BotKind,
					{ workspace: pi, name: "Pi Bot", input: {}, by: { kind: "person", person: owner.person } },
					ctx,
				)
			).thing,
		context,
	);
	// The owner pastes the token and switches #general on once the bot sees it.
	await asOwner(async (ctx) => {
		const ref = await ctx.get(BotKind.contract, { workspace: pi, thing: bot });
		const edit = withTicks(ref, "edit")!;
		await edit.setToken({ token: TOKEN }, ctx);
		await until(ref.status!, (status) => status.kind === "connected", within("the bot connected", ctx));
		// Its application's id, for its invite link: Discord's READY names it.
		assert.equal(await until(ref.application!, (id) => id !== "", within("its application", ctx)), FAKE_APPLICATION);
		const seen = await until(ref.channels!, (channels) => channels.length === 2, within("#general seen", ctx));
		// Only text, announcement and forum channels are offered: the voice channel is not.
		assert.deepEqual(
			seen.map((channel) => [channel.channel, channel.name, channel.guild, channel.on]),
			[
				[GENERAL, "general", "Test server", false],
				[RANDOM, "random", "Test server", false],
			],
		);
		assert.deepEqual(await edit.switchChannel({ channel: GENERAL, on: true }, ctx), [GENERAL]);
	});
});

afterEach(async () => {
	await t?.close(context);
	await discord?.close();
	if (plugin !== undefined) await rm(plugin, { recursive: true, force: true });
	delete process.env.PI_DISCORD_GATEWAY_URL;
	delete process.env.PI_DISCORD_API_URL;
});

it("bridges a channel to a session of its own and a thread to a subagent of it", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.some((post) => post.content === "Hello from the channel."));
	assert.deepEqual(contents(), [{ channel: GENERAL, content: "Hello from the channel." }]);
	// The channel has its session now, shown on the bot.
	const session = await asOwner(async (ctx) => {
		const ref = await ctx.get(BotKind.contract, { workspace: pi, thing: bot });
		const [general] = (
			await until(ref.channels!, (channels) => channels[0]?.session !== null, within("the session", ctx))
		).filter((channel) => channel.channel === GENERAL);
		return general?.session;
	});
	assert.ok(session);

	discord.message(THREAD, "Ann", "A thread question", "mention");
	await discord.until((posted) => posted.some((post) => post.content === "Hello from the thread."));
	// The subagent's "ready" and the main agent's "ok" stay in Pi.
	assert.deepEqual(contents(), [
		{ channel: GENERAL, content: "Hello from the channel." },
		{ channel: THREAD, content: "Hello from the thread." },
	]);
	assert.ok(discord.typing.includes(GENERAL));
	assert.ok(discord.typing.includes(THREAD));
	// The thread's next message goes to its subagent at once: the main agent hears nothing of it.
	discord.message(THREAD, "Bob", "And another", "mention");
	await discord.until((posted) => posted.some((post) => post.content === "Thread again."));
	assert.deepEqual(contents().at(-1), { channel: THREAD, content: "Thread again." });
	assert.equal(discord.posted.length, 3);
});

it("takes no message of a channel switched off, nor a bot's", async () => {
	discord.message(RANDOM, "Ann", "Anyone?", "mention");
	discord.dispatch("MESSAGE_CREATE", {
		id: "b1",
		channel_id: GENERAL,
		type: 0,
		content: "beep",
		author: { id: "other-bot", username: "otherbot", bot: true },
	});
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	assert.deepEqual(contents(), [{ channel: GENERAL, content: "Hello from the channel." }]);
	const channels = await asOwner(async (ctx) =>
		until(
			(await ctx.get(BotKind.contract, { workspace: pi, thing: bot })).channels!,
			(list) => list.some((channel) => channel.session !== null),
			within("general's session", ctx),
		),
	);
	assert.deepEqual(
		channels.map((channel) => [channel.channel, channel.session !== null]),
		[
			[GENERAL, true],
			[RANDOM, false],
		],
	);
});

it("posts no answer to people writing in Pi: their talk with the channel's session stays there", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const session = await asOwner(async (ctx) => {
		const ref = await ctx.get(BotKind.contract, { workspace: pi, thing: bot });
		return (await until(ref.channels!, (list) => list[0]?.session !== null, within("the session", ctx)))[0]!.session!;
	});
	// The owner writes in the session in Pi; its run (a script, then "ok") answers them alone.
	await asOwner(async (ctx) => {
		const feed = await mainFeed(session, ctx);
		await withTicks(feed, "send")!.submit({ parts: ["From Pi"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(
			withTicks(feed, "read")!.view,
			(view) => answers(view as ConversationView | null).includes("ok"),
			within("the answer in Pi", ctx),
		);
	});
	discord.message(GENERAL, "Ann", "Still there?", "mention");
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(
		discord.posted.map((post) => post.content),
		["Hello from the channel.", "Second answer."],
	);
});

it("posts the answer to another plugin's input to the channel, as no reply", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const session = await asOwner(async (ctx) => {
		const ref = await ctx.get(BotKind.contract, { workspace: pi, thing: bot });
		return (await until(ref.channels!, (list) => list[0]?.session !== null, within("the session", ctx)))[0]!.session!;
	});
	// Another plugin's server code (a scheduler) wakes the channel's session; its run (a script, then "ok") is posted.
	await t.host.root(
		async (ctx) =>
			(await ctx.get(SessionControl, { session })).send(
				{
					text: "Scheduled: check the news",
					author: { kind: "plugin", plugin: pluginOf("badlogic.automation").name, name: "Schedule: news" },
					requestId: "automation:test",
				},
				ctx,
			),
		context,
	);
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(
		discord.posted.map((post) => [post.content, post.replyTo]),
		[
			["Hello from the channel.", discord.posted[0]!.replyTo],
			["ok", undefined],
		],
	);
});

it("posts nothing for another plugin's input whose run answers exactly NO_REPLY", async () => {
	// The channel's session starts on a model of this case's script: its second answer is the scheduled run's.
	const project = await eventually(async () => (await projects())[0]);
	await startSessionsOn(["Hello from the channel.", "NO_REPLY", "After the quiet one."], "Quiet", project.workspace);
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const session = await generalSession();
	await t.host.root(
		async (ctx) =>
			(await ctx.get(SessionControl, { session })).send(
				{
					text: "Scheduled: check the news",
					author: { kind: "plugin", plugin: pluginOf("badlogic.automation").name, name: "Schedule: news" },
					requestId: "automation:quiet",
				},
				ctx,
			),
		context,
	);
	// The scheduled run ends before the next mention, which would otherwise join it.
	await asOwner(async (ctx) => {
		const feed = await mainFeed(session, ctx);
		await until(
			withTicks(feed, "read")!.view,
			(view) => answers(view as ConversationView | null).includes("NO_REPLY"),
			within("the scheduled run's answer", ctx),
		);
	});
	// The next mention's answer is posted after whatever the scheduled run posted: here nothing.
	discord.message(GENERAL, "Ann", "Anything new?", "mention");
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(
		discord.posted.map((post) => post.content),
		["Hello from the channel.", "After the quiet one."],
	);
});

it("starts a new session for a channel whose session was archived", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const sessionNow = () =>
		asOwner(async (ctx) => {
			const ref = await ctx.get(BotKind.contract, { workspace: pi, thing: bot });
			return (await until(ref.channels!, (list) => list[0]?.session !== null, within("a session", ctx)))[0]!
				.session!;
		});
	const first = await sessionNow();
	const project = await parentOf(first);
	await (await thingsStore(t.host, context)).setArchived(
		{ parent: project, workspace: first, archived: true },
		context,
	);
	discord.message(GENERAL, "Ann", "Anyone home?", "mention");
	await discord.until((posted) => posted.length > 1);
	// The new session's first answer: the script's first.
	assert.deepEqual(
		discord.posted.map((post) => post.content),
		["Hello from the channel.", "Hello from the channel."],
	);
	const second = await sessionNow();
	assert.notEqual(second, first);
	// In the same project: its server's.
	assert.equal(await parentOf(second), project);
});

it("keeps each Discord server's sessions in a project of its own, an agent network of its own", async () => {
	// A second server the bot is in, with a channel switched on.
	discord.dispatch("GUILD_CREATE", { id: "g2", name: "Second", channels: [{ id: "200", type: 0, name: "far" }] });
	await onBot(async (ref, ctx) => {
		await until(ref.channels!, (list) => list.length === 3, within("the second server's channel", ctx));
		await withTicks(ref, "edit")!.switchChannel({ channel: "200" as ChannelId, on: true }, ctx);
		await withTicks(ref, "edit")!.switchChannel({ channel: RANDOM as ChannelId, on: true }, ctx);
	});
	// Both channels of the first server at once: they make one project.
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	discord.message(RANDOM, "Bob", "Hi too!", "mention");
	discord.message("200", "Cid", "Hello there!", "mention");
	await discord.until((posted) => posted.length > 2);
	const [general, random, far] = await onBot(async (ref, ctx) => {
		const list = await until(
			ref.channels!,
			(now) => now.every((channel) => channel.session !== null),
			within("the sessions", ctx),
		);
		return [GENERAL, RANDOM, "200"].map((id) => list.find((channel) => channel.channel === id)!.session!);
	});
	const first = await parentOf(general!);
	const second = await parentOf(far!);
	assert.equal(await parentOf(random!), first);
	assert.notEqual(first, second);
	// One project a server, below the bot's place: none made twice.
	assert.deepEqual(
		new Map((await projects()).map((row) => [row.workspace, row.name])),
		new Map([
			[first, "Test server"],
			[second, "Second"],
		]),
	);
	// Each has an Agent to agent thing of its own, the nearest at its sessions.
	const networks = await Promise.all([general!, random!, far!, pi].map(networkOf));
	assert.equal(networks[0], networks[1]);
	assert.equal(new Set(networks).size, 3);
	// New sessions start as the bot's place says: here each in a scratch folder of its own.
	const folders = await Promise.all([general!, random!].map(folderOf));
	assert.ok(folders[0]!.endsWith(general!), folders[0]);
	assert.ok(folders[1]!.endsWith(random!), folders[1]);
});

it("makes a server's project when its first channel is switched on, and anew once it was archived", async () => {
	// Before any message: #general is on already.
	const first = await eventually(async () => (await projects())[0]);
	assert.equal(first.name, "Test server");
	const store = await thingsStore(t.host, context);
	await store.setArchived({ parent: pi, workspace: first.workspace, archived: true }, context);
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const now = await parentOf(await generalSession());
	assert.notEqual(now, first.workspace);
	assert.equal((await store.workspace(now, context))?.name, "Test server");
});

/** The bot's reference, as the owner holds it, for `fn`. */
function onBot<T>(fn: (ref: Reference<typeof BotKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return asOwner(async (ctx) => fn(await ctx.get(BotKind.contract, { workspace: pi, thing: bot }), ctx));
}

it("starts over for another application's token: channels and links dropped, their sessions kept in Pi", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const session = await onBot(
		async (ref, ctx) =>
			(await until(ref.channels!, (list) => list[0]?.session !== null, within("the session", ctx)))[0]!.session!,
	);
	await onBot(async (ref, ctx) => {
		await withTicks(ref, "edit")!.setToken({ token: OTHER }, ctx);
		await until(
			ref.status!,
			(status) => status.kind === "connected" && status.user === "Other Bot",
			within("the other bot connected", ctx),
		);
		assert.equal(
			await until(ref.application!, (id) => id === OTHER_APPLICATION, within("its id", ctx)),
			OTHER_APPLICATION,
		);
		// The other bot is in no server: nothing of the first one's is listed.
		await until(ref.channels!, (list) => list.length === 0, within("no channels", ctx));
	});
	// Its session stays in Pi, as it was.
	const [state] = await t.host.root(
		async (ctx) => (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx),
		context,
	);
	assert.deepEqual(state, { workspace: session, archived: false });
	// Back to the first application: it starts over too, #general off and unlinked.
	await onBot(async (ref, ctx) => {
		await withTicks(ref, "edit")!.setToken({ token: TOKEN }, ctx);
		const list = await until(ref.channels!, (now) => now.length === 2, within("its channels again", ctx));
		assert.deepEqual(
			list.map((channel) => [channel.channel, channel.on, channel.session]),
			[
				[GENERAL, false, null],
				[RANDOM, false, null],
			],
		);
	});
});

it("keeps everything for a new token of the same application (Reset Token)", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const before = await onBot(async (ref, ctx) =>
		until(ref.channels!, (list) => list[0]?.session !== null, within("the session", ctx)),
	);
	await onBot(async (ref, ctx) => {
		await withTicks(ref, "edit")!.setToken({ token: RESET }, ctx);
		await until(ref.status!, (status) => status.kind === "connected", within("connected again", ctx));
		await until(
			ref.channels!,
			(list) => JSON.stringify(list) === JSON.stringify(before),
			within("its channels as they were", ctx),
		);
	});
	discord.message(GENERAL, "Ann", "Still there?", "mention");
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(
		discord.posted.map((post) => post.channel),
		[GENERAL, GENERAL],
	);
});

it("lists no channel of a server the bot was removed from", async () => {
	discord.dispatch("GUILD_DELETE", { id: "g1" });
	await onBot(async (ref, ctx) => {
		await until(ref.channels!, (list) => list.length === 0, within("the server gone", ctx));
		assert.match(JSON.stringify(ref.status!.value), /connected/);
	});
});

/** #general's session, once it has one. */
function generalSession(): Promise<SessionId> {
	return onBot(async (ref, ctx) => {
		const list = await until(
			ref.channels!,
			(now) => now.some((channel) => channel.channel === GENERAL && channel.session !== null),
			within("#general's session", ctx),
		);
		return list.find((channel) => channel.channel === GENERAL)!.session!;
	});
}

/** Session `session`'s agent thing, as the owner reads it. */
async function agentOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("A's row", ctx))).rows;
	return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
}

/** Session `session`'s main conversation, as the owner reads and writes it. */
async function mainFeed(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const agent = await agentOf(session, ctx);
	const main = (await until(agent.main, (key) => key !== null, within("A's main", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** The conversation of thread `thread`'s subagent in `session`, as the owner reads it. */
async function threadFeed(session: SessionId, thread: string, ctx: Ctx<PiRoamPrincipal>) {
	const named = ({ name }: { readonly name: string }) => name === threadAgent(thread as ChannelId);
	const agent = await agentOf(session, ctx);
	const all = await until(agent.conversations, ({ rows }) => rows.some(named), within("the thread's subagent", ctx));
	return ctx.get(AgentConversation, { session, conversation: all.rows.find(named)!.conversation });
}

/** The texts of the inputs of `session`'s main conversation, or of thread `thread`'s subagent, oldest first. */
function inputsOf(session: SessionId, thread?: string): Promise<string[]> {
	return asOwner(async (ctx) => {
		const feed = await (thread === undefined ? mainFeed(session, ctx) : threadFeed(session, thread, ctx));
		const view = (await until(
			withTicks(feed, "read")!.view,
			(now) => now !== null,
			within("the view", ctx),
		)) as ConversationView;
		return view.entries.flatMap((entry) => {
			if (inputAuthor(entry) === undefined) return [];
			const message = entry.model?.[0];
			if (message?.role !== "user" || typeof message.content === "string") return [];
			return [message.content.map((part) => (part.type === "text" ? part.text : "")).join("")];
		});
	});
}

/** Whether `text` holds `parts` in this order. */
function inOrder(text: string, parts: readonly string[]): boolean {
	let at = -1;
	for (const part of parts) {
		const found = text.indexOf(part, at + 1);
		if (found <= at) return false;
		at = found;
	}
	return true;
}

it("starts no run for a message that doesn't mention the bot", async () => {
	discord.message(GENERAL, "Ann", "Just chatting");
	discord.message(GENERAL, "Bob", "Me too");
	discord.message(GENERAL, "Ann", "Now you", "mention");
	await discord.until((posted) => posted.length > 0);
	const inputs = await inputsOf(await generalSession());
	assert.equal(inputs.length, 1, "one input: the mention's batch");
	assert.deepEqual(
		discord.posted.map((post) => post.content),
		["Hello from the channel."],
	);
});

it("sends the messages since the channel was switched on with the mention as one input, oldest first", async () => {
	for (const [i, author] of ["Ann", "Bob", "Cy", "Bob", "Ann"].entries())
		discord.message(GENERAL, author, `line ${i + 1}`);
	discord.message(GENERAL, "Dee", "what do you think?", "mention");
	await discord.until((posted) => posted.length > 0);
	const [input] = await inputsOf(await generalSession());
	assert.ok(
		inOrder(input!, [
			"[Discord #general (Test server): 6 messages",
			"Ann (<@",
			"): line 1",
			"): line 2",
			"Cy (<@",
			"): line 3",
			"): line 4",
			"): line 5",
			"Dee (<@",
			"): what do you think?",
		]),
		input,
	);
	// The bot's mention is taken out of the text.
	assert.equal(input!.includes(`<@${FAKE_APPLICATION}>`), false, input);
});

it("sends a second mention only what came after the first", async () => {
	discord.message(GENERAL, "Ann", "early");
	discord.message(GENERAL, "Ann", "first question", "mention");
	await discord.until((posted) => posted.length > 0);
	discord.message(GENERAL, "Bob", "later");
	discord.message(GENERAL, "Bob", "second question", "mention");
	await discord.until((posted) => posted.length > 1);
	const inputs = await inputsOf(await generalSession());
	assert.equal(inputs.length, 2);
	assert.ok(inOrder(inputs[1]!, ["since you were last mentioned", "): later", "): second question"]), inputs[1]);
	// Nothing of the first batch, nor the bot's own answer.
	for (const old of ["early", "first question", "Hello from the channel."])
		assert.equal(inputs[1]!.includes(old), false, `${old} in ${inputs[1]}`);
});

it("posts the answer as a reply to the mention", async () => {
	const mention = discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	assert.equal(discord.posted[0]!.replyTo, mention);
});

/** Has #general's session start on a model of its own answering with `script`. */
async function generalAnswers(script: readonly string[]): Promise<void> {
	const project = await eventually(async () => (await projects())[0]);
	await startSessionsOn(script, "Case", project.workspace);
}

it("answers in a new thread on the mention when the answer has a title, and in the channel when it has none", async () => {
	const long = Array.from({ length: 80 }, (_, i) => `line ${i} ${"z".repeat(40)}`).join("\n");
	await generalAnswers([`THREAD: Why it fails\n\n${long}`, "Short."]);
	const mention = discord.message(GENERAL, "Ann", "Why does it fail?", "mention");
	await discord.until((posted) => posted.map((post) => post.content).join("\n").length >= long.length);
	assert.deepEqual(
		discord.started.map(({ id, name, parent_id }) => ({ id, name, parent_id })),
		[{ id: mention, name: "Why it fails", parent_id: GENERAL }],
	);
	assert.ok(discord.posted.length > 1);
	const inThread = discord.posted.length;
	const next = discord.message(GENERAL, "Ann", "Thanks. Again?", "mention");
	await discord.until((posted) => posted.length > inThread);
	// The whole answer in the thread, a reply to nothing (its mention is the channel's), and nothing of it in the channel.
	assert.ok(discord.posted.slice(0, inThread).every((post) => post.channel === mention && post.replyTo === undefined));
	assert.equal(
		discord.posted
			.slice(0, inThread)
			.map((post) => post.content)
			.join("\n"),
		long,
	);
	assert.deepEqual(discord.posted.slice(inThread), [{ channel: GENERAL, content: "Short.", replyTo: next }]);
	assert.equal(discord.started.length, 1);
});

it("answers in the thread somebody started on the mention meanwhile", async () => {
	await generalAnswers(["THREAD: Why it fails\nBecause.", "Short."]);
	const mention = discord.nextId();
	discord.startThread(GENERAL, mention, "Ann's thread");
	discord.message(GENERAL, "Ann", "Why does it fail?", "mention", [], mention);
	await discord.until((posted) => posted.length > 0);
	discord.message(GENERAL, "Ann", "Again?", "mention");
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(contents(), [
		{ channel: mention, content: "Because." },
		{ channel: GENERAL, content: "Short." },
	]);
	assert.equal(discord.started.length, 1);
});

it("answers in the channel, once and saying why, when it may not start the thread", async () => {
	await generalAnswers(["THREAD: Why it fails\nBecause.", "Short."]);
	discord.refuse(/\/threads$/, 403, { message: "Missing Permissions", code: 50013 });
	const mention = discord.message(GENERAL, "Ann", "Why does it fail?", "mention");
	await discord.until((posted) => posted.length > 0);
	discord.message(GENERAL, "Ann", "Again?", "mention");
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(discord.posted[0], {
		channel: GENERAL,
		content: "Because.\n-# Not in a thread: the bot needs the permission Create Public Threads here.",
		replyTo: mention,
	});
	assert.equal(discord.posted[1]!.content, "Short.");
	assert.deepEqual(discord.started, []);
});

it("answers in the channel when Discord cuts the call that starts the thread", async () => {
	await generalAnswers(["THREAD: Why it fails\nBecause."]);
	discord.refuse(/\/threads$/, 0, {});
	discord.message(GENERAL, "Ann", "Why does it fail?", "mention");
	await discord.until((posted) => posted.length > 0);
	assert.deepEqual(contents(), [
		{ channel: GENERAL, content: "Because.\n-# Not in a thread: Discord didn't answer." },
	]);
});

it("answers the rest in the channel when the bot may not write on in the thread it started", async () => {
	const long = Array.from({ length: 60 }, (_, i) => `line ${i} ${"z".repeat(40)}`).join("\n");
	await generalAnswers([`THREAD: Why it fails\n${long}`]);
	const mention = discord.nextId();
	// The first message goes through, the ones after it don't.
	const posts = new RegExp(`/channels/${mention}/messages$`);
	discord.refuse(posts, 403, { message: "Missing Permissions", code: 50013 }, 100, 1);
	discord.message(GENERAL, "Ann", "Why does it fail?", "mention", [], mention);
	const note = "-# Not in a thread: the bot needs the permission Send Messages in Threads here.";
	await discord.until((posted) => posted.some((post) => post.content.endsWith(note)));
	assert.deepEqual(
		discord.posted.map((post) => [post.channel, post.replyTo]),
		[
			[mention, undefined],
			[GENERAL, mention],
		],
	);
	assert.equal(discord.posted.map((post) => post.content).join("\n"), `${long}\n${note}`, "every line once, in order");
});

it("posts a scheduled run's answer to the channel, its title left out", async () => {
	await generalAnswers(["Hello from the channel.", "THREAD: The news\nNothing broke."]);
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const session = await generalSession();
	await t.host.root(
		async (ctx) =>
			(await ctx.get(SessionControl, { session })).send(
				{
					text: "Scheduled: check the news",
					author: { kind: "plugin", plugin: pluginOf("badlogic.automation").name, name: "Schedule: news" },
					requestId: "automation:titled",
				},
				ctx,
			),
		context,
	);
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(discord.posted[1], { channel: GENERAL, content: "Nothing broke." });
	assert.deepEqual(discord.started, []);
});

it("has a subagent answer the next mention in the thread it started, which knows the mention already", async () => {
	const mention = discord.nextId();
	await generalAnswers(mainScript(threadModel, mention, "THREAD: Why it fails\nBecause."));
	discord.message(GENERAL, "Ann", "Why does it fail?", "mention", [], mention);
	await discord.until((posted) => posted.length > 0);
	discord.message(mention, "Bob", "I see it too");
	const question = discord.message(mention, "Ann", "And how do I fix it?", "mention");
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(discord.posted, [
		{ channel: mention, content: "Because." },
		{ channel: mention, content: "Hello from the thread.", replyTo: question },
	]);
	const session = await generalSession();
	const input = (await inputsOf(session, mention)).at(-1)!;
	assert.ok(
		inOrder(input, ['[Discord thread "Why it fails" in #general', "): I see it too", "): And how do I fix it?"]),
		input,
	);
	// The question and the answer are in the conversation it was forked from: not a second time in its first batch.
	for (const known of ["Why does it fail?", "Because."]) assert.equal(input.includes(known), false, input);
	// The channel's own next mention is the main agent's, with nothing of the thread.
	discord.message(GENERAL, "Ann", "Something else", "mention");
	await discord.until((posted) => posted.length > 2);
	assert.deepEqual(contents().at(-1), { channel: GENERAL, content: "Second answer." });
	const main = (await inputsOf(session)).at(-1)!;
	assert.ok(main.includes("): Something else"), main);
	assert.equal(main.includes("how do I fix it"), false, main);
});

it("gives a thread's subagent the message somebody started the thread on", async () => {
	// Known before the script is, and later than the mention that comes first.
	const starter = snowflakeAt(Date.now() + 60_000);
	await generalAnswers(mainScript(threadModel, starter));
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	discord.message(GENERAL, "Bob", "The build is red", undefined, [], starter);
	discord.startThread(GENERAL, starter, "Red build");
	discord.message(starter, "Ann", "Can you look?", "mention");
	await discord.until((posted) => posted.length > 1);
	const input = (await inputsOf(await generalSession(), starter)).at(-1)!;
	assert.ok(inOrder(input, ["before the thread]", "): The build is red", "[The thread]", "): Can you look?"]), input);
});

it("posts an answer reported by a worker of before threads (an apply loads the server first)", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const session = await generalSession();
	await t.host.root(
		async (ctx) =>
			(await ctx.get(DiscordRelayV2, { session })).ended(
				{ conversation: "1" as ConversationKey, main: true, end: { kind: "answer", text: "From the old code." } },
				ctx,
			),
		context,
		{ principal: { kind: "worker", session } },
	);
	await discord.until((posted) => posted.length > 1);
	assert.deepEqual(discord.posted[1], { channel: GENERAL, content: "From the old code." });
});

it("answers the channel commands as replies, and keeps them out of the next batch", async () => {
	// Before any session: nothing runs.
	const stop = discord.message(GENERAL, "Ann", "stop", "mention");
	await discord.until((posted) => posted.length > 0);
	assert.deepEqual(discord.posted[0], { channel: GENERAL, content: "Nothing is running.", replyTo: stop });
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 1);
	const status = discord.message(GENERAL, "Ann", "/STATUS", "mention");
	await discord.until((posted) => posted.length > 2);
	assert.match(discord.posted[2]!.content, /Working: no/);
	assert.equal(discord.posted[2]!.replyTo, status);
	discord.message(GENERAL, "Ann", "and now?", "mention");
	await discord.until((posted) => posted.length > 3);
	const inputs = await inputsOf(await generalSession());
	assert.equal(inputs.length, 2);
	assert.equal(inputs[1]!.includes("STATUS"), false, inputs[1]);
});

it("downloads a mention's attachments into the session's machine, their paths in the input", async () => {
	const bytes = new TextEncoder().encode("hello from a file");
	discord.message(GENERAL, "Ann", "look at this", "mention", [{ name: "notes.txt", bytes }]);
	await discord.until((posted) => posted.length > 0);
	const [input] = await inputsOf(await generalSession());
	const path = /\[attachment: notes\.txt, saved at ([^\]]+)\]/.exec(input!)?.[1];
	assert.ok(path, input);
	assert.equal(await readFile(path, "utf8"), "hello from a file");
});

it("catches up on a mention it missed while offline, with what came before it", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	await onBot(async (ref, ctx) => {
		await withTicks(ref, "edit")!.setEnabled({ enabled: false }, ctx);
		await until(ref.status!, (status) => status.kind === "off", within("the bot off", ctx));
	});
	// Written while the bot is offline: nobody hears it now.
	discord.message(GENERAL, "Bob", "while you were away");
	discord.message(GENERAL, "Bob", "are you there?", "mention");
	await onBot(async (ref, ctx) => {
		await withTicks(ref, "edit")!.setEnabled({ enabled: true }, ctx);
	});
	await discord.until((posted) => posted.length > 1);
	const inputs = await inputsOf(await generalSession());
	assert.equal(inputs.length, 2);
	assert.ok(inOrder(inputs[1]!, ["): while you were away", "): are you there?"]), inputs[1]);
});

it("posts a file an agent sends to its channel, refused past the server's limit", async () => {
	discord.message(GENERAL, "Ann", "Hi bot!", "mention");
	await discord.until((posted) => posted.length > 0);
	const session = await generalSession();
	// As the session's worker does for its agent's send_file (the file read from its machine).
	const asWorker = <T>(fn: (relay: Reference<typeof DiscordRelay>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		t.host.root(async (ctx) => fn(await ctx.get(DiscordRelay, { session }), ctx), context, {
			principal: { kind: "worker", session },
		});
	const data = new TextEncoder().encode("a,b\n1,2\n");
	const sent = await asWorker((relay, ctx) =>
		relay.sendFile({ conversation: "1" as ConversationKey, name: "table.csv", data, text: "Here it is" }, ctx),
	);
	assert.deepEqual(sent, { channel: GENERAL });
	await discord.until((posted) => posted.length > 1);
	const posted = discord.posted[1]!;
	assert.deepEqual([posted.channel, posted.content, posted.file?.name], [GENERAL, "Here it is", "table.csv"]);
	assert.deepEqual([...posted.file!.bytes], [...data]);
	await assert.rejects(
		asWorker((relay, ctx) =>
			relay.sendFile(
				{ conversation: "1" as ConversationKey, name: "big.bin", data: new Uint8Array(11 * 1048576) },
				ctx,
			),
		),
		/at most 10 MiB/,
	);
});

it("writes attachments through the connection of the session's machine, whatever its kind", async () => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "discord-box-")));
	process.env.DISCORD_BOX_ROOT = root;
	try {
		const box = await t.host.root(
			async (ctx) =>
				(
					await makeThing(
						await ctx.get(Things, {}),
						BoxKind,
						{ workspace: pi, name: "Box", input: {}, by: { kind: "person", person: owner.person } },
						ctx,
					)
				).thing,
			context,
		);
		// New sessions in the server's project work in the box's folder.
		const { workspace: project } = await eventually(async () => (await projects())[0]);
		const defaults = await defaultsAt(project);
		await asOwner(async (ctx) => {
			const ref = await ctx.get(SessionDefaultsKind.contract, {
				workspace: project,
				thing: defaults,
			});
			await withTicks(ref, "edit")!.setFields(
				{ location: { kind: "folder", location: { machine: box as unknown as MachineId, folder: root } } },
				ctx,
			);
		});
		discord.message(GENERAL, "Ann", "a file", "mention", [
			{ name: "data.txt", bytes: new TextEncoder().encode("boxed") },
		]);
		await discord.until((posted) => posted.length > 0);
		const session = await generalSession();
		const [input] = await inputsOf(session);
		const path = /\[attachment: data\.txt, saved at ([^\]]+)\]/.exec(input!)?.[1];
		assert.ok(path?.startsWith(join(root, "uploads", session)), input);
		assert.equal(await readFile(path!, "utf8"), "boxed");
	} finally {
		delete process.env.DISCORD_BOX_ROOT;
		await rm(root, { recursive: true, force: true });
	}
});

it("says Discord refused the token", async () => {
	await asOwner(async (ctx) => {
		const ref = await ctx.get(BotKind.contract, { workspace: pi, thing: bot });
		await withTicks(ref, "edit")!.setToken({ token: "wrong" }, ctx);
		await until(
			ref.status!,
			(status) => status.kind === "failed" && status.why === "token",
			within("the token refused", ctx),
		);
		assert.equal(ref.token!.value, true);
	});
});

it("disconnects when switched off, and connects again when switched on", async () => {
	await asOwner(async (ctx) => {
		const ref = await ctx.get(BotKind.contract, { workspace: pi, thing: bot });
		const edit = withTicks(ref, "edit")!;
		await edit.setEnabled({ enabled: false }, ctx);
		await until(ref.status!, (status) => status.kind === "off", within("the bot off", ctx));
		await edit.setEnabled({ enabled: true }, ctx);
		await until(ref.status!, (status) => status.kind === "connected", within("the bot on again", ctx));
	});
	assert.equal(discord.connections, 1);
});

/** The final answers' texts in a conversation's window. */
function answers(view: ConversationView | null): string[] {
	return (view?.entries ?? []).flatMap((entry) => {
		const message = entry.model?.[0];
		if (entry.kind !== "pi.assistant" || message?.role !== "assistant") return [];
		return [message.content.map((part) => (part.type === "text" ? part.text : "")).join("")];
	});
}

/** What was posted, by channel and words. */
function contents(): { channel: string; content: string }[] {
	return discord.posted.map(({ channel, content }) => ({ channel, content }));
}

/** The place right above workspace `workspace`. */
async function parentOf(workspace: WorkspaceId): Promise<WorkspaceId> {
	const row = await (await thingsStore(t.host, context)).workspace(workspace, context);
	return row!.path.at(-2)!;
}

/** The projects right below the bot's place. */
async function projects(): Promise<{ workspace: WorkspaceId; name: string }[]> {
	const rows = await (await thingsStore(t.host, context)).children(pi, context);
	return rows.filter((row) => row.kind === Project.name).map(({ workspace, name }) => ({ workspace, name }));
}

/** The Agent to agent thing in effect at `workspace`: the nearest one. */
async function networkOf(workspace: WorkspaceId): Promise<string> {
	return t.host.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace, kind: MessagesKind.name, from: "" });
		const listed = await until(things.list, (list) => list.rows.length > 0, within("a network", ctx));
		return idOf(MessagesKind, listed.rows.findLast((row) => !row.hidden)!)!;
	}, context);
}

/** The folder session `session`'s main conversation works in. */
async function folderOf(session: SessionId): Promise<string> {
	return t.host.root(
		async (ctx) => (await (await ctx.get(DiscordWorker, { session })).location({}, ctx))!.folder,
		context,
	);
}

/** What `read` answers once it is there. */
async function eventually<T>(read: () => Promise<T | undefined>): Promise<T> {
	const until = Date.now() + 20_000;
	for (;;) {
		const value = await read();
		if (value !== undefined) return value;
		if (Date.now() > until) throw new Error("it never came");
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}
