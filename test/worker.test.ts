// What a final answer reports to the server (`answerEnd`), and what the agents are told of threads: a first line
// `THREAD: <title>` is never posted, its title kept only for the main conversation with an answer below it, and no
// answer is lost over it; `NO_REPLY` and an empty answer are quiet, also below the line.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answerEnd, mainText, threadText } from "../worker.ts";

describe("an answer of the main conversation", () => {
	it("is reported as it is without the line", () => {
		assert.deepEqual(answerEnd("Hello.", true), { kind: "answer", text: "Hello." });
		// Only the first line counts, and only when it starts with the mark.
		for (const text of ["Hello.\nTHREAD: No", "A THREAD: no", "**THREAD: no**\nHello."])
			assert.deepEqual(answerEnd(text, true), { kind: "answer", text });
	});

	it("is reported with the title and without the line", () => {
		const expected = { kind: "answer", text: "First.\n\nSecond.", thread: "Why the build fails" };
		assert.deepEqual(answerEnd("THREAD: Why the build fails\n\nFirst.\n\nSecond.", true), expected);
		assert.deepEqual(answerEnd("THREAD:  Why the build fails \r\nFirst.\n\nSecond.", true), expected);
	});

	it("has its title cut to Discord's 100 characters, no character cut in half", () => {
		const titleOf = (title: string) => {
			const end = answerEnd(`THREAD: ${title}\nHello.`, true);
			return end.kind === "answer" ? end.thread : undefined;
		};
		assert.equal(titleOf("x".repeat(100)), "x".repeat(100));
		assert.equal(titleOf("x".repeat(101)), "x".repeat(100));
		assert.equal(titleOf(`${"x".repeat(99)}😀`), "x".repeat(99));
		assert.equal(titleOf(`${"x".repeat(99)} y`), "x".repeat(99));
	});

	it("is a plain answer when the title is empty", () => {
		assert.deepEqual(answerEnd("THREAD:\nHello.", true), { kind: "answer", text: "Hello." });
		assert.deepEqual(answerEnd("THREAD:   \n\nHello.", true), { kind: "answer", text: "Hello." });
	});

	it("is the title when nothing is below it, whole", () => {
		const text = `It fails because ${"x".repeat(200)}`;
		assert.deepEqual(answerEnd(`THREAD: ${text}`, true), { kind: "answer", text });
	});

	it("is quiet when it is empty or NO_REPLY, also below the line", () => {
		for (const text of [
			"",
			"NO_REPLY",
			"THREAD:",
			"THREAD: News\nNO_REPLY",
			"THREAD: News\n\nNO_REPLY",
			"THREAD: NO_REPLY",
		])
			assert.deepEqual(answerEnd(text, true), { kind: "quiet" }, text);
	});
});

it("strips the line of a thread's subagent and reports no title", () => {
	assert.deepEqual(answerEnd("THREAD: More\nHello.", false), { kind: "answer", text: "Hello." });
	assert.deepEqual(answerEnd("THREAD: Hello.", false), { kind: "answer", text: "Hello." });
	assert.deepEqual(answerEnd("THREAD: More\nNO_REPLY", false), { kind: "quiet" });
});

it("tells the main agent alone how to answer in a new thread", () => {
	assert.ok(mainText({ channel: "general", guild: "Test server" }, false).includes("`THREAD: <title>`"));
	assert.doesNotMatch(threadText(false), /THREAD:/);
});
