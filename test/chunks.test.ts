// An answer split into Discord messages: short ones whole, long ones at line breaks within the limit, a long line cut
// at a space, a code block closed and opened again across messages, no chunk starting blank, nothing for blank text.

import assert from "node:assert/strict";
import { it } from "node:test";
import { chunks, MESSAGE_MAX } from "../discord/chunks.ts";

it("keeps a short answer whole, trimmed", () => {
	assert.deepEqual(chunks("  Hello, Ann.\n", MESSAGE_MAX), ["Hello, Ann."]);
});

it("posts nothing for a blank answer", () => {
	assert.deepEqual(chunks(" \n\n ", MESSAGE_MAX), []);
});

it("splits a long answer at line breaks, each chunk within the limit, nothing lost", () => {
	const lines = Array.from({ length: 300 }, (_, i) => `Line ${i}: ${"x".repeat(20)}`);
	const out = chunks(lines.join("\n"), MESSAGE_MAX);
	assert.ok(out.length > 1);
	for (const chunk of out) assert.ok(chunk.length <= MESSAGE_MAX, `${chunk.length} characters`);
	assert.deepEqual(out.join("\n").split("\n"), lines);
});

it("cuts a line longer than a message at a space", () => {
	const words = Array.from({ length: 1000 }, (_, i) => `w${i}`).join(" ");
	const out = chunks(words, 500);
	for (const chunk of out) assert.ok(chunk.length <= 500);
	assert.deepEqual(out.join(" ").split(" "), words.split(" "));
});

it("closes a code block at a chunk's end and opens it again with its language", () => {
	const code = Array.from({ length: 80 }, (_, i) => `const v${i} = ${i};`).join("\n");
	const out = chunks(`Here:\n\`\`\`ts\n${code}\n\`\`\`\nDone.`, 400);
	assert.ok(out.length > 2);
	for (const chunk of out) {
		assert.ok(chunk.length <= 400);
		// Every chunk's fences pair up: it renders as code on its own.
		assert.equal((chunk.match(/```/g) ?? []).length % 2, 0, chunk);
	}
	assert.ok(out[1]!.startsWith("```ts\n"));
	assert.ok(out.at(-1)!.endsWith("Done."));
});

it("starts no chunk with a blank line", () => {
	const paragraphs = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ${"y".repeat(60)}`).join("\n\n");
	for (const chunk of chunks(paragraphs, 300)) assert.notEqual(chunk[0], "\n");
});
