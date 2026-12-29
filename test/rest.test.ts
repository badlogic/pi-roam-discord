// The REST client on a fake fetch: a long answer posted as several messages in order, pinging nobody, with the bot's
// token; a rate limit waited out as Discord says; a server error tried again; a refusal thrown with Discord's words;
// a thread started on a message, the one it has already taken.

import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";
import { DiscordError, Rest } from "../discord/rest.ts";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

let calls: Call[];
let answers: Response[];
let slept: number[];
let rest: Rest;

beforeEach(() => {
	calls = [];
	answers = [];
	slept = [];
	rest = new Rest({
		token: "t0k3n",
		url: "https://discord.test/api/v10",
		fetch: (async (url: string, init: RequestInit) => {
			calls.push({
				url,
				method: init.method ?? "GET",
				headers: init.headers as Record<string, string>,
				body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
			});
			return answers.shift() ?? Response.json({ id: String(calls.length) });
		}) as typeof fetch,
		sleep: async (ms) => {
			slept.push(ms);
		},
	});
});

it("posts a long text as messages in order, with the token, pinging users only, the first one a reply", async () => {
	const text = Array.from({ length: 200 }, (_, i) => `line ${i} ${"z".repeat(30)}`).join("\n");
	const ids = await rest.post("42", text, "7");
	assert.ok(calls.length > 1);
	assert.deepEqual(
		ids,
		calls.map((_, i) => String(i + 1)),
	);
	for (const call of calls) {
		assert.equal(call.url, "https://discord.test/api/v10/channels/42/messages");
		assert.equal(call.headers.authorization, "Bot t0k3n");
		assert.deepEqual((call.body as { allowed_mentions: unknown }).allowed_mentions, {
			parse: ["users"],
			replied_user: true,
		});
	}
	assert.deepEqual((calls[0]!.body as { message_reference?: unknown }).message_reference, {
		message_id: "7",
		fail_if_not_exists: false,
	});
	for (const call of calls.slice(1)) {
		assert.equal((call.body as { message_reference?: unknown }).message_reference, undefined);
	}
	assert.equal(calls.map((call) => (call.body as { content: string }).content).join("\n"), text);
});

it("waits out a rate limit as long as Discord says, then posts", async () => {
	answers.push(Response.json({ message: "You are being rate limited.", retry_after: 1.5 }, { status: 429 }));
	await rest.post("42", "hi");
	assert.deepEqual(slept, [1500]);
	assert.equal(calls.length, 2);
});

it("tries again after a server error", async () => {
	answers.push(new Response("oops", { status: 502 }));
	await rest.post("42", "hi");
	assert.equal(calls.length, 2);
});

it("throws a refusal with Discord's words", async () => {
	answers.push(Response.json({ message: "Missing Permissions", code: 50013 }, { status: 403 }));
	await assert.rejects(rest.post("42", "hi"), (error: unknown) => {
		assert.ok(error instanceof DiscordError);
		assert.equal(error.status, 403);
		assert.match(error.message, /Missing Permissions/);
		return true;
	});
});

it("posts nothing for a blank text", async () => {
	assert.deepEqual(await rest.post("42", "  "), []);
	assert.equal(calls.length, 0);
});

it("starts a thread on a message and answers its id", async () => {
	answers.push(Response.json({ id: "7", type: 11, name: "Why it fails" }, { status: 201 }));
	assert.equal(await rest.startThread("42", "7", "Why it fails"), "7");
	assert.deepEqual(
		calls.map(({ method, url, body }) => ({ method, url, body })),
		[
			{
				method: "POST",
				url: "https://discord.test/api/v10/channels/42/messages/7/threads",
				body: { name: "Why it fails" },
			},
		],
	);
});

it("answers the thread a message has already", async () => {
	answers.push(
		Response.json({ message: "A thread has already been created for this message", code: 160004 }, { status: 400 }),
	);
	assert.equal(await rest.startThread("42", "7", "Why it fails"), "7");
	assert.equal(calls.length, 1);
});

it("throws when the bot may not start a thread", async () => {
	answers.push(Response.json({ message: "Missing Permissions", code: 50013 }, { status: 403 }));
	await assert.rejects(
		rest.startThread("42", "7", "Why it fails"),
		(error: unknown) => error instanceof DiscordError && error.code === 50013,
	);
});
