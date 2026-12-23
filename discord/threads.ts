// The threads of a server's channels (a forum's and a media channel's posts are threads too): the active ones of the
// whole server, private ones only where the bot is a member, and a channel's archived public ones, the last archived
// first. Reading them needs no permission beyond the channel's. Plain code: no host's API.

import type { ChannelId } from "../channel-id.ts";
import { linkOf } from "./message-row.ts";
import type { DiscordChannel, Rest } from "./rest.ts";
import { timeOf } from "./times.ts";

/** A thread as Discord answers it (the fields read). */
export type DiscordThread = DiscordChannel & {
	readonly last_message_id?: string | null;
	readonly message_count?: number;
	readonly thread_metadata?: { readonly archived?: boolean; readonly archive_timestamp?: string };
};

/** Thread kinds: an announcement's, a public and a private thread. */
export const THREAD_TYPES: ReadonlySet<number> = new Set([10, 11, 12]);

/** The kinds of channels that hold only threads: a forum, a media channel. */
export const FORUM_TYPES: ReadonlySet<number> = new Set([15, 16]);

/** The kinds of channels that may have threads. */
const THREADED_TYPES: ReadonlySet<number> = new Set([0, 5, 15, 16]);

/** How many threads a page of archived ones asks for. */
const PAGE = 100;

/** How many pages of archived threads are read at most to find those with newer messages. */
const PAGES_MAX = 3;

/** The threads of a thread list as Discord answers it. */
export function threadsIn(answer: unknown): readonly DiscordThread[] {
	return (answer as { threads?: DiscordThread[] }).threads ?? [];
}

/** A page of channel `channel`'s archived public threads, those archived before `before` (an ISO time). */
export async function archivedThreads(
	rest: Rest,
	channel: string,
	before: string | undefined,
	limit: number,
): Promise<{ readonly threads: readonly DiscordThread[]; readonly next?: string }> {
	const query = new URLSearchParams({ limit: String(limit), ...(before === undefined ? {} : { before }) });
	const page = (await rest.get(`/channels/${channel}/threads/archived/public`, query)) as { has_more?: boolean };
	const threads = threadsIn(page);
	const next = page.has_more === true ? threads.at(-1)?.thread_metadata?.archive_timestamp : undefined;
	return { threads, ...(next === undefined ? {} : { next }) };
}

/**
 * The threads of channel `channel` (of kind `type`) with a message after id `since`, the newest first: those among
 * `active`, and the archived ones (a thread is archived after its last message, so the pages stop at `since`'s time).
 * `more`: some archived ones were left unread.
 */
export async function threadsSince(
	rest: Rest,
	{
		channel,
		type,
		since,
		active,
	}: {
		readonly channel: string;
		readonly type: number;
		readonly since: string;
		readonly active: readonly DiscordThread[];
	},
): Promise<{ readonly threads: readonly DiscordThread[]; readonly more: boolean }> {
	if (!THREADED_TYPES.has(type)) return { threads: [], more: false };
	const found = new Map(active.filter((each) => each.parent_id === channel).map((each) => [each.id, each]));
	const from = timeOf(since);
	let before: string | undefined;
	let more = false;
	for (let page = 0; page < PAGES_MAX; page++) {
		const { threads, next } = await archivedThreads(rest, channel, before, PAGE);
		for (const each of threads) if (!found.has(each.id)) found.set(each.id, each);
		more = next !== undefined && Date.parse(next) >= Date.parse(from);
		if (!more) break;
		before = next;
	}
	const newer = [...found.values()].filter((each) => BigInt(lastOf(each)) > BigInt(since));
	return { threads: newestFirst(newer), more };
}

/** The id of `thread`'s last message (its own while it has none). */
function lastOf(thread: DiscordThread): string {
	return thread.last_message_id ?? thread.id;
}

/** `threads`, those written in last first. */
export function newestFirst(threads: readonly DiscordThread[]): DiscordThread[] {
	return [...threads].sort((a, b) => (BigInt(lastOf(a)) > BigInt(lastOf(b)) ? -1 : 1));
}

/** `thread` of server `guild` as the connector's tools give it (`ThreadRow` of its contract), its channel's name known. */
export function threadRow(thread: DiscordThread, guild: string, parentName: string) {
	return {
		// Casts: ids as Discord sent them; every thread has a channel.
		thread: thread.id as ChannelId,
		name: thread.name ?? "",
		parent: { channel: (thread.parent_id ?? "0") as ChannelId, name: parentName },
		messages: thread.message_count ?? 0,
		lastMessageAt: timeOf(lastOf(thread)),
		archived: thread.thread_metadata?.archived === true,
		private: thread.type === 12,
		link: linkOf(guild, thread.id),
	};
}
