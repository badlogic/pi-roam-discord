// The invite link and the application id: the permissions are the four the connector needs and, for the bot, the one
// that starts threads, the link is Discord's bot flow, a bot token's first part names its application, and anything
// else names none.

import assert from "node:assert/strict";
import { it } from "node:test";
import { applicationOfToken, BOT_PERMISSIONS, CONNECTOR_PERMISSIONS, inviteUrl } from "../discord/invite.ts";

it("asks for View Channels, Send Messages, Read Message History and Send Messages in Threads for the connector", () => {
	assert.equal(CONNECTOR_PERMISSIONS, "274877975552");
	assert.equal(BigInt(CONNECTOR_PERMISSIONS), 0x400n | 0x800n | 0x10000n | 0x4000000000n);
});

it("asks for Create Public Threads too for the bot", () => {
	assert.equal(BOT_PERMISSIONS, "309237713920");
	assert.equal(BigInt(BOT_PERMISSIONS), BigInt(CONNECTOR_PERMISSIONS) | 0x800000000n);
});

it("links Discord's bot flow for the application", () => {
	assert.equal(
		inviteUrl("123456789012345678", BOT_PERMISSIONS),
		"https://discord.com/oauth2/authorize?client_id=123456789012345678&scope=bot&permissions=309237713920",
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
