// The invite link and the application id: the permissions are the four the bridge needs, the link is Discord's bot
// flow, a bot token's first part names its application, and anything else names none.

import assert from "node:assert/strict";
import { it } from "node:test";
import { applicationOfToken, inviteUrl, PERMISSIONS } from "../discord/invite.ts";

it("asks for View Channels, Send Messages, Read Message History and Send Messages in Threads", () => {
	assert.equal(PERMISSIONS, "274877975552");
	assert.equal(BigInt(PERMISSIONS), 0x400n | 0x800n | 0x10000n | 0x4000000000n);
});

it("links Discord's bot flow for the application", () => {
	assert.equal(
		inviteUrl("123456789012345678"),
		"https://discord.com/oauth2/authorize?client_id=123456789012345678&scope=bot&permissions=274877975552",
	);
});

it("reads the application's id from a bot token's first part", () => {
	const first = btoa("123456789012345678").replace(/=+$/, "");
	assert.equal(applicationOfToken(`${first}.GxYzAb.abcdefghijklmnopqrstuvwxyz0123456789AB`), "123456789012345678");
	assert.equal(applicationOfToken(` ${first}.x.y `), "123456789012345678");
});

it("reads none from anything else", () => {
	assert.equal(applicationOfToken(""), undefined);
	assert.equal(applicationOfToken("fake-bot-token"), undefined);
	assert.equal(applicationOfToken(`${btoa("not an id")}.x.y`), undefined);
});
