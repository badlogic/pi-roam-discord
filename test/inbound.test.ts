// A Discord message as the bridge takes it: its author by their name in the server, mentions as names, attachments as
// addresses; bots', system and empty messages left out.

import assert from "node:assert/strict";
import { it } from "node:test";
import { batchLine, type DiscordMessage, inbound, later, snowflakeAt } from "../discord/inbound.ts";

const ANN = { id: "11", username: "ann", global_name: "Ann" };

/** A message by Ann in channel 100, `fields` over it. */
function message(fields: Partial<DiscordMessage>): DiscordMessage {
	return { id: "1", channel_id: "100", type: 0, content: "hi", author: ANN, ...fields };
}

const names = (id: string) => (id === "200" ? "general" : undefined);

it("names the author by their nick, else their display name, else their user name", () => {
	assert.equal(inbound(message({ member: { nick: "Annie" } }), names)?.author, "Annie");
	assert.equal(inbound(message({}), names)?.author, "Ann");
	assert.equal(inbound(message({ author: { id: "11", username: "ann" } }), names)?.author, "ann");
});

it("writes user and channel mentions as names, unknown ones as they are", () => {
	const read = inbound(
		message({
			content: "<@22> and <@!33>, see <#200> and <#999>",
			mentions: [
				{ id: "22", username: "bob", global_name: "Bob" },
				{ id: "33", username: "cy", member: { nick: "Cyrus" } },
			],
		}),
		names,
	);
	assert.equal(read?.text, "@Bob and @Cyrus, see #general and <#999>");
});

it("lists attachments by name and address", () => {
	const read = inbound(
		message({ content: "look", attachments: [{ filename: "a.png", url: "https://cdn.discordapp.com/a.png" }] }),
		names,
	);
	assert.equal(read?.text, "look\n[attachment: a.png https://cdn.discordapp.com/a.png]");
});

it("leaves out bots' messages, system messages and empty ones", () => {
	assert.equal(inbound(message({ author: { ...ANN, bot: true } }), names), undefined);
	assert.equal(inbound(message({ type: 7 }), names), undefined);
	assert.equal(inbound(message({ content: "  " }), names), undefined);
});

it("takes a reply as a message", () => {
	assert.equal(inbound(message({ type: 19, content: "yes" }), names)?.text, "yes");
});

it("writes a batch line as Name (<@id>): text, a bot's marked, this bot's mentions (user and role) taken out", () => {
	const roles = new Set(["777"]);
	assert.equal(
		batchLine(message({ content: "<@999> and <@&777> what now?" }), names, "999", roles),
		"Ann (<@11>): and what now?",
	);
	assert.equal(
		batchLine(message({ author: { id: "55", username: "helper", bot: true }, content: "beep" }), names, "999", roles),
		"helper (bot, <@55>): beep",
	);
	assert.equal(batchLine(message({ type: 7 }), names, "999", roles), undefined);
});

it("orders snowflakes by time", () => {
	const now = Date.now();
	assert.ok(later(snowflakeAt(now + 1), snowflakeAt(now)));
	assert.equal(later("100", "100"), false);
});
