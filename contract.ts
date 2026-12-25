// The Discord bot kind (`badlogic.discord.bot`): one Discord bot, bridged into the sessions of the workspace it was
// made in. Its token lives in Pi's Secrets (only whether it has one is state, and its application's id once known, for
// its invite link: `""` while not); Edit (people only, Admin) sets and
// removes it, switches the bot on and off, and picks the channels it bridges among those it sees. Read shows how the
// connection stands and the channels with their sessions. Beside it the Discord bot tools
// (`badlogic.discord.bot-tools`): the set a place's agents get the bot's tool from, which a new bot brings to its place.
// Data only: every facet imports it.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	lit,
	method,
	nul,
	obj,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { ChannelId } from "./channel-id.ts";
import { messages } from "./messages.ts";
import { discordPlugin } from "./plugin.ts";

export { ChannelId } from "./channel-id.ts";
// The other kind of this plugin: a connector the agents search and read Discord with.
export { ConnectorId, ConnectorKind } from "./connector-kind.ts";

/**
 * How a bot's connection to Discord stands: switched off, no token yet, connecting (also between retries), connected
 * as its Discord user, or failed for good until something changes (`token`: Discord refused the token; `intents`:
 * the Message Content intent is not enabled for the bot; `other`: anything else, `detail` Discord's words).
 */
export const BotStatus = union([
	obj({ kind: lit("off") }),
	obj({ kind: lit("no-token") }),
	obj({ kind: lit("connecting"), detail: str({ max: 1000 }) }),
	obj({ kind: lit("connected"), user: str({ max: 200 }) }),
	obj({ kind: lit("failed"), why: union([lit("token"), lit("intents"), lit("other")]), detail: str({ max: 1000 }) }),
]);

/** How a bot's connection stands (see `BotStatus`). */
export type BotStatus = Static<typeof BotStatus>;

/**
 * A channel of a bot: one it sees now (a text, announcement or forum channel of a server it is in) or one switched on
 * that it doesn't see (`name` and `guild` then `""`), whether it is bridged, and its session once it has one.
 */
export const BotChannel = obj({
	channel: ChannelId,
	name: str({ max: 200 }),
	guild: str({ max: 200 }),
	on: bool(),
	session: union([SessionId, nul()]),
});

/** A channel of a bot (see `BotChannel`). */
export type BotChannel = Static<typeof BotChannel>;

/** The longest bot token taken (Discord's are about 72 characters). */
export const TOKEN_MAX = 200;

/** A Discord bot (see the file's head). */
export const BotKind = discordPlugin.thing("bot", {
	version: 1,
	// A bot connects to Discord with a credential and starts sessions for its maker: an Admin of the place, a person.
	make: { atLeast: admin, for: "people" },
	// Agents make none: they disable, move or delete one only as Admin, people as Editor.
	placeAtLeast: { people: editor, agents: admin },
	state: {
		status: BotStatus,
		token: bool(),
		application: str({ max: 32 }),
		enabled: bool(),
		channels: arr(BotChannel),
	},
	methods: {
		/** Keeps `token` as the bot's token in Secrets (replacing the one before) and connects with it. */
		setToken: method(obj({ token: str({ min: 1, max: TOKEN_MAX }) })),
		/** Removes the bot's token: it disconnects. Safe to repeat. */
		removeToken: method(obj({})),
		/** Switches the bot on or off: off, it disconnects and bridges nothing. */
		setEnabled: method(obj({ enabled: bool() })),
		/** Switches the bridging of channel `channel` on or off; answers the channels on now. */
		switchChannel: method(obj({ channel: ChannelId, on: bool() }), arr(ChannelId)),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["status", "token", "application", "enabled", "channels"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "setToken", "removeToken", "setEnabled", "switchChannel"],
			atLeast: admin,
		},
	},
});

/** A Discord bot's id. */
export type BotId = IdOf<typeof BotKind>;

/** A Discord bot's id as a schema. */
export const BotId = str<BotId>();

/** The switches of the bot's tools for the agents: each its tool's last part (`badlogic__discord__bot__send_file`). */
export const BOT_SWITCHES = ["send_file"] as const;

/**
 * The Discord bot tools: whether a place's agents have the bot's tool, one set in Pi with it on. A bot brings its place
 * one of its own (`bot-tools.ts`), so its channels' sessions have it also where nothing comes down from above.
 */
export const BotToolsKind = discordPlugin.thing("bot-tools", toolSwitches(BOT_SWITCHES, "Discord bot tools"));

/** A Discord bot tools thing's id. */
export type BotToolsId = IdOf<typeof BotToolsKind>;
