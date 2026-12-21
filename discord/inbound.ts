// A Discord message as the bridge reads it: who wrote it (their name in the server), where, and its text for the agent,
// with user and channel mentions written as names and attachments as their addresses. Messages of bots (the bridge's
// own answers among them) and system messages (a pin, a join) are none of the bridge's.

/** A message as the gateway's `MESSAGE_CREATE` carries it (the fields read). */
export type DiscordMessage = {
	readonly id: string;
	readonly channel_id: string;
	readonly guild_id?: string;
	readonly type?: number;
	readonly content?: string;
	readonly author?: {
		readonly id: string;
		readonly username: string;
		readonly global_name?: string | null;
		readonly bot?: boolean;
	};
	readonly member?: { readonly nick?: string | null };
	readonly mentions?: readonly {
		readonly id: string;
		readonly username: string;
		readonly global_name?: string | null;
		readonly member?: { readonly nick?: string | null };
	}[];
	readonly attachments?: readonly { readonly filename: string; readonly url: string; readonly size?: number }[];
	readonly sticker_items?: readonly { readonly name: string }[];
};

/** A message the bridge takes: its id, channel, author's name and text (never blank). */
export type Inbound = { readonly id: string; readonly channel: string; readonly author: string; readonly text: string };

/** Message types people write: a plain message and a reply. */
const PEOPLE_TYPES = new Set([0, 19]);

/**
 * `message` as the bridge takes it, channel names read through `channelName` (`undefined`: not known); `undefined`
 * for a bot's or a system message, or one with nothing to read.
 */
export function inbound(message: DiscordMessage, channelName: (id: string) => string | undefined): Inbound | undefined {
	const author = message.author;
	if (author === undefined || author.bot === true) return undefined;
	if (!PEOPLE_TYPES.has(message.type ?? 0)) return undefined;
	const names = new Map(
		(message.mentions ?? []).map((user) => [user.id, user.member?.nick ?? user.global_name ?? user.username]),
	);
	const content = (message.content ?? "")
		.replace(/<@!?([0-9]+)>/g, (whole, id: string) => {
			const name = names.get(id);
			return name === undefined ? whole : `@${name}`;
		})
		.replace(/<#([0-9]+)>/g, (whole, id: string) => {
			const name = channelName(id);
			return name === undefined ? whole : `#${name}`;
		});
	const extras = [
		...(message.attachments ?? []).map((file) => `[attachment: ${file.filename} ${file.url}]`),
		...(message.sticker_items ?? []).map((sticker) => `[sticker: ${sticker.name}]`),
	];
	const text = [content.trim(), ...extras].filter((part) => part !== "").join("\n");
	if (text === "") return undefined;
	return {
		id: message.id,
		channel: message.channel_id,
		author: message.member?.nick ?? author.global_name ?? author.username,
		text,
	};
}
