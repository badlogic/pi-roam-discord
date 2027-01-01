// The Discord bot tools (`contract.ts`): the set a session's agents get `send_file` from, on a faux model
// (`testHarness`): the seeded one gives it under its old name, in one line of every request; in a closed place it is
// gone, and what a bridged agent is told no longer names it. A new bot brings its place a set of its own, also where the
// place is closed, switched as the one in effect there; never a second one.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type KindName,
	type PiRoamPrincipal,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { HeldThings } from "@earendil-works/pi-roam/v1/worker/harness";
import { bringBotTools } from "../bot-tools.ts";
import { BotKind, BotToolsKind } from "../contract.ts";
import { BOTS, SEND_FILE_NAME } from "../send-file-tool.ts";
import { mainText, threadText } from "../worker.ts";
import { pluginCopy } from "./connector-world.ts";

let t: TestServer;
let copy: string | undefined;
let pi: WorkspaceId;
let by: { readonly kind: "person"; readonly person: Awaited<ReturnType<typeof machineOwner>>["person"] };
/** The Discord bot tools seeded in Pi. */
let seeded: ThingId;
before(async () => {
	copy = await pluginCopy();
	t = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, context);
	by = { kind: "person", person: (await machineOwner(t, context)).person };
	pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const { thing } = await t.host.get(OneThing, { kind: BotToolsKind.name }, context);
	seeded = (await until(thing, (id) => id !== "", within("the Discord bot tools", context))) as ThingId;
});
after(async () => {
	await t?.close(context);
	if (copy !== undefined) await rm(copy, { recursive: true, force: true });
});

/** Runs `fn` as the machine's owner. */
async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(await machineOwner(t, context), context)).root(fn, context);
}

/** Closes `workspace` to things from above, all but those of kinds `letIn` takes. */
const close = (workspace: WorkspaceId, letIn: (kind: KindName) => boolean = () => false) =>
	asOwner(async (ctx) => {
		const here = await ctx.get(Workspace, { workspace });
		await here.setShowsThings!({ shown: false }, ctx);
		const things = await ctx.get(ThingsList, { workspace, kind: "" as KindName, from: "above" });
		const listed = await things.list.watch(ctx);
		await listed.stop();
		for (const { thing, kind } of listed.value.rows)
			if (letIn(kind)) await here.hideThing!({ thing, shown: true }, ctx);
	});

/** Switches `send_file` in the set `thing` that `workspace` gets. */
const flip = (workspace: WorkspaceId, thing: ThingId, on: boolean) =>
	asOwner(async (ctx) => {
		const set = await ctx.get(BotToolsKind.contract, { workspace, thing: thing as never });
		await set.switchTool!({ tool: "send_file", on }, ctx);
	});

/** The set's own tools. */
const OWN = ["config", "make", "switch"].map((verb) => `badlogic__discord__bot_tools__${verb}`);

describe("the Discord bot tools in a session", () => {
	let h: TestHarness;
	before(async () => {
		h = await testHarness(t, { plugins: [copy!] }, context);
		await h.held(seeded, (held) => held.granted.has("use"), within("the Discord bot tools held", context));
	});
	after(() => h?.close(context));

	/** The bot's tools the agents' scripts can call now, the set's own among them. */
	async function toolsNow(): Promise<string[]> {
		const code =
			'return { names: Object.keys(tools).filter((name) => name.startsWith("badlogic__discord__bot")).sort() };';
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("ok")]),
		]);
		assert.equal((await h.ask("go", context)).status, "done");
		const { text } = h.results().at(-1)!;
		return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).names;
	}

	it("give send_file under the name it had, the set's own make, config and switch too, in few lines of every request", async () => {
		assert.equal(SEND_FILE_NAME, "badlogic__discord__bot__send_file");
		assert.deepEqual(await toolsNow(), [SEND_FILE_NAME, ...OWN]);
		const lines = h
			.sections()
			.get("codemode")!
			.split("\n")
			.filter((line) => line.includes("badlogic__discord__bot"));
		// Pi Roam up to 1.12 gives the set's own tools a line, later ones none.
		assert.ok(lines.length === 1 || lines.length === 2, lines.join("\n"));
		assert.ok(
			lines.some((line) => line.includes(BOTS.description)),
			lines.join("\n"),
		);
	});

	it("are gone in a closed place", async () => {
		// What the agent runs on (its model, code mode, ...) is let in again.
		await close(h.workspace, (kind) => !kind.startsWith("badlogic."));
		await until(
			await h.host.registry(HeldThings, context),
			(holding) => (holding?.things.get(BotToolsKind.name) ?? []).length === 0,
			within("no Discord bot tools held", context),
		);
		const left = await toolsNow();
		// Pi Roam up to 1.12 still gives the set's own tools where no set is (what they may do stays the roles').
		assert.deepEqual(left, left.length === 0 ? [] : OWN);
	});
});

it("a bridged agent is told of send_file only while it has it", () => {
	const bridge = { channel: "general", guild: "Test server" };
	for (const text of [mainText(bridge, true), threadText(true)]) assert.ok(text.includes(SEND_FILE_NAME));
	for (const text of [mainText(bridge, false), threadText(false)]) assert.doesNotMatch(text, /send_file|send a file/);
	// The rest is the same, a space between two sentences either way.
	assert.equal(
		mainText(bridge, true).replace(` To send a file, call ${SEND_FILE_NAME}.`, ""),
		mainText(bridge, false),
	);
});

describe("a new bot", () => {
	/** A project below Pi named `name`. */
	const project = (name: string) =>
		t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			return (await makeWorkspace(things, Project, { workspace: pi, name, input: { folder: "/" }, by }, ctx))
				.workspace;
		}, context);

	/** A bot made in `workspace` by the owner. */
	const bot = (workspace: WorkspaceId) =>
		t.host.root(
			async (ctx) =>
				makeThing(await ctx.get(Things, {}), BotKind, { workspace, name: "Pi Bot", input: {}, by }, ctx),
			context,
		);

	/** The Discord bot tools living in `workspace`, once there are some: each with what it has off. */
	const own = (workspace: WorkspaceId) =>
		t.host.root(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace, kind: BotToolsKind.name, from: "here" });
			const { rows } = await until(things.list, (list) => list.rows.length > 0, within("a set of its own", ctx));
			return Promise.all(
				rows.map(async ({ thing, name, fixed }) => {
					const set = await ctx.get(BotToolsKind.contract, { workspace, thing: thing as never });
					const disabled = await set.disabled!.watch(ctx);
					await disabled.stop();
					return { name, fixed, off: disabled.value };
				}),
			);
		}, context);

	it("brings a closed place a set of its own", async () => {
		const closed = await project("Closed");
		await close(closed);
		await bot(closed);
		assert.deepEqual(await own(closed), [{ name: "Discord bot tools", fixed: false, off: ["manage"] }]);
	});

	it("brings one switched as the one in effect there, and no second one with another bot", async () => {
		await flip(pi, seeded, false);
		try {
			const open = await project("Open");
			await bot(open);
			const first = await own(open);
			assert.deepEqual(first, [{ name: "Discord bot tools", fixed: false, off: ["send_file", "manage"] }]);
			// What another bot made there runs.
			await t.host.root((ctx) => bringBotTools({ workspace: open, by }, ctx), context);
			assert.deepEqual(await own(open), first);
		} finally {
			await flip(pi, seeded, true);
		}
	});

	it("leaves Pi's own at Global alone", async () => {
		await t.host.root((ctx) => bringBotTools({ workspace: pi, by }, ctx), context);
		assert.deepEqual(await own(pi), [{ name: "Discord bot tools", fixed: true, off: [] }]);
	});
});
