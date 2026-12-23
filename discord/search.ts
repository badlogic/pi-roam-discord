// Discord's search of a server's messages (Search Guild Messages): its parameters, its "index not yet available" answer
// (202, waited out for a while), and what its refusals mean. Plain code: no host's API.

import type { ReadMessage } from "./message-row.ts";
import { type Attempt, refusalOf, wordsOf } from "./refusals.ts";
import { DiscordError, type Rest } from "./rest.ts";
import type { DiscordThread } from "./threads.ts";

/** What to search for: every part narrows. `min` and `max` are ids the messages lie between. */
export type SearchQuery = {
	readonly text?: string;
	readonly authors: readonly string[];
	readonly channels: readonly string[];
	readonly min?: string;
	readonly max?: string;
	readonly order: "newest" | "oldest" | "relevance";
	readonly limit: number;
	readonly offset: number;
};

/** What a search found: a page of messages, how many match in all, the threads they are in. */
export type SearchFound = {
	readonly messages: readonly ReadMessage[];
	readonly total: number;
	readonly threads: readonly DiscordThread[];
	/** Discord is still indexing older messages: they may be missing. */
	readonly partial: boolean;
};

/** The last offset Discord takes. */
export const OFFSET_MAX = 9975;

/** How long a search waits in all for an index that is not there yet. */
const INDEX_WAIT_MS = 12_000;

/** Discord's code for an index that is not there yet. */
const NOT_INDEXED = 110_000;

/** Discord's code for something no bot may use. */
const NOT_FOR_BOTS = 20_001;

/** What searching needs, as a refusal says it. */
const SEARCHING: Attempt = { doing: "searching the server", needs: "Read Message History" };

/** A server Discord has not indexed yet, after the wait. */
export class NotIndexed extends Error {}

/** Searches server `guild` for `query`; `NotIndexed` once the wait for its index ran out. */
export async function searchGuild(
	rest: Rest,
	guild: string,
	query: SearchQuery,
	sleep: (ms: number) => Promise<void>,
): Promise<SearchFound> {
	const params = new URLSearchParams({ limit: String(query.limit), offset: String(query.offset) });
	if (query.text !== undefined) params.set("content", query.text);
	for (const author of query.authors) params.append("author_id", author);
	for (const channel of query.channels) params.append("channel_id", channel);
	if (query.min !== undefined) params.set("min_id", query.min);
	if (query.max !== undefined) params.set("max_id", query.max);
	params.set("sort_by", query.order === "relevance" ? "relevance" : "timestamp");
	params.set("sort_order", query.order === "oldest" ? "asc" : "desc");
	for (let waited = 0; ; ) {
		const answer = (await rest.get(`/guilds/${guild}/messages/search`, params)) as {
			code?: number;
			retry_after?: number;
			messages?: ReadMessage[][];
			total_results?: number;
			threads?: DiscordThread[];
			doing_deep_historical_index?: boolean;
		};
		if (answer.code !== NOT_INDEXED && answer.messages !== undefined)
			return {
				messages: answer.messages.flat(),
				total: answer.total_results ?? 0,
				threads: answer.threads ?? [],
				partial: answer.doing_deep_historical_index === true,
			};
		// Zero means "after a short delay".
		const wait = Math.max(1000, Math.ceil((answer.retry_after ?? 0) * 1000));
		if (waited + wait > INDEX_WAIT_MS) throw new NotIndexed();
		await sleep(wait);
		waited += wait;
	}
}

/** Why `error` ended a search, with what to do instead. */
export function searchRefusal(error: unknown): string {
	if (error instanceof NotIndexed)
		return "Discord is still indexing this server's messages, so it can't be searched yet: try again in a minute or two.";
	if (!(error instanceof DiscordError)) return refusalOf(error, SEARCHING);
	if (error.code === NOT_FOR_BOTS) return `Discord doesn't let this bot search messages (${wordsOf(error)}).`;
	if (error.status === 403)
		return (
			`Discord refused the search (${wordsOf(error)}). The bot needs Read Message History in that server, and Message ` +
			"Content Intent switched on (its page in the Discord Developer Portal); or it is no longer in that server."
		);
	return refusalOf(error, SEARCHING);
}
