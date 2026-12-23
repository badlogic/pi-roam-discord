// A Discord message as the connector's tools give it: who wrote it, where, when, its words (mentions as names, embeds,
// polls, forwards and stickers written out, a system message described), what it replies to, its files, the thread it
// started, and its link. Bounded: a message's words are cut past `TEXT_MAX`. Plain code: no host's API.

import type { ChannelId } from "../channel-id.ts";
import { type DiscordMessage, named } from "./inbound.ts";
import { timeOf } from "./times.ts";

/** A message as Discord's reads answer it (the fields read beside those the gateway sends). */
export type ReadMessage = DiscordMessage & {
	readonly edited_timestamp?: string | null;
	readonly referenced_message?: DiscordMessage | null;
	readonly message_reference?: { readonly message_id?: string; readonly channel_id?: string };
	readonly thread?: { readonly id: string; readonly name?: string | null; readonly message_count?: number };
	readonly embeds?: readonly {
		readonly title?: string;
		readonly description?: string;
		readonly url?: string;
		readonly fields?: readonly { readonly name: string; readonly value: string }[];
	}[];
	readonly message_snapshots?: readonly { readonly message?: { readonly content?: string } }[];
	readonly poll?: {
		readonly question?: { readonly text?: string };
		readonly answers?: readonly { readonly poll_media?: { readonly text?: string } }[];
	};
	readonly components?: readonly unknown[];
};

/** Where a message is, as its row names it: its channel or thread, a thread's channel, their server. */
export type RowPlace = {
	readonly id: ChannelId;
	readonly name: string;
	readonly guild: string;
	readonly parent?: { readonly channel: ChannelId; readonly name: string };
};

/** The most characters of one message's words. */
const TEXT_MAX = 6000;

/** The most characters of the message replied to. */
export const EXCERPT_MAX = 300;

/** What a system message with no words of its own says, by its type. */
const SYSTEM: Readonly<Record<number, string>> = {
	1: "added someone",
	2: "removed someone",
	4: "changed the name",
	6: "pinned a message",
	7: "joined the server",
	8: "boosted the server",
	18: "started a thread",
};

/** The message types people and bots write: a message, a reply, an application command's answers. */
const WRITTEN = new Set([0, 19, 20, 23]);

/** The type of a thread's first message when it was started from a message of its channel: that message's stand-in. */
const THREAD_STARTER = 21;

/** The type of the message a channel gets for a thread started from an older message. */
const THREAD_CREATED = 18;

/** A message's row (`MessageRow` of the connector's contract). */
export function rowOf(message: ReadMessage, place: RowPlace, channelName: (id: string) => string | undefined) {
	// A thread's first message only refers to the one it was started from: that one's words and author are the row's.
	const said = message.type === THREAD_STARTER ? (message.referenced_message ?? message) : message;
	const replied = message.type === THREAD_STARTER ? undefined : message.referenced_message;
	const thread = threadOf(message);
	return {
		message: message.id,
		channel: place.id,
		channelName: place.name,
		...(place.parent === undefined ? {} : { parent: place.parent }),
		author: {
			user: said.author?.id ?? "",
			name: nameOf(said),
			bot: said.author?.bot === true,
		},
		at: timeOf(message.id),
		...(message.edited_timestamp ? { edited: message.edited_timestamp } : {}),
		text: cut(textOf(said, channelName), TEXT_MAX),
		...(replied
			? {
					replyTo: {
						message: replied.id,
						author: nameOf(replied),
						text: cut(textOf(replied, channelName), EXCERPT_MAX),
					},
				}
			: {}),
		attachments: (said.attachments ?? []).map((file) => ({
			name: file.filename,
			url: file.url,
			...(file.size === undefined ? {} : { size: file.size }),
		})),
		...(thread === undefined ? {} : { startedThread: thread }),
		link: linkOf(place.guild, place.id, message.id),
	};
}

/** The link that opens message `message` (left out: the channel) of channel or thread `channel` in Discord. */
export function linkOf(guild: string, channel: string, message?: string): string {
	return `https://discord.com/channels/${guild}/${channel}${message === undefined ? "" : `/${message}`}`;
}

/** The thread `message` started, if it did. */
function threadOf(message: ReadMessage) {
	// Casts: threads' ids, as Discord sent them.
	if (message.thread !== undefined)
		return {
			thread: message.thread.id as ChannelId,
			name: message.thread.name ?? "",
			...(message.thread.message_count === undefined ? {} : { messages: message.thread.message_count }),
		};
	const created = message.type === THREAD_CREATED ? message.message_reference?.channel_id : undefined;
	return created === undefined ? undefined : { thread: created as ChannelId, name: message.content ?? "" };
}

/** The name of `message`'s author, as the server shows it where Discord says it. */
function nameOf(message: DiscordMessage): string {
	return message.member?.nick ?? message.author?.global_name ?? message.author?.username ?? "";
}

/** Everything `message` says, as text. */
export function textOf(message: ReadMessage, channelName: (id: string) => string | undefined): string {
	const type = message.type ?? 0;
	const parts = [
		...(WRITTEN.has(type) || type === THREAD_STARTER ? [] : [`[${SYSTEM[type] ?? "a system message"}]`]),
		named(message, channelName).trim(),
		...(message.message_snapshots ?? []).map((forward) => `[forwarded] ${forward.message?.content ?? ""}`),
		...(message.embeds ?? []).map((embed) =>
			[
				`[embed] ${[embed.title, embed.url].filter(Boolean).join(" ")}`.trim(),
				embed.description,
				...(embed.fields ?? []).map((field) => `${field.name}: ${field.value}`),
			]
				.filter(Boolean)
				.join("\n"),
		),
		...(message.poll === undefined
			? []
			: [
					`[poll] ${message.poll.question?.text ?? ""} (${(message.poll.answers ?? [])
						.map((answer) => answer.poll_media?.text ?? "")
						.join(" / ")})`,
				]),
		...(message.sticker_items ?? []).map((sticker) => `[sticker: ${sticker.name}]`),
	];
	return parts.filter((part) => part !== "").join("\n");
}

/** `text`, at most `max` characters of it, saying how much was left out. */
export function cut(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, max)}… [${text.length - max} more characters]`;
}

/**
 * Whether Discord withheld what `message` says: a person's message always holds something, so one with nothing at all
 * was read without the Message Content intent.
 */
export function withheld(message: ReadMessage): boolean {
	const has = (list: readonly unknown[] | undefined) => (list?.length ?? 0) > 0;
	return (
		((message.type ?? 0) === 0 || message.type === 19) &&
		message.author?.bot !== true &&
		(message.content ?? "") === "" &&
		message.poll === undefined &&
		!has(message.attachments) &&
		!has(message.embeds) &&
		!has(message.components) &&
		!has(message.sticker_items) &&
		!has(message.message_snapshots)
	);
}
