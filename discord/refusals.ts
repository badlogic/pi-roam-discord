// Why a read or a post through a connector failed, in words an agent can pass on and a person can act on: a token
// Discord refuses, a channel the bot can't see, a missing permission, something gone, a rate limit, Discord down. Never
// the token: only Discord's own words and codes are used, and of a failed connection its code. Plain code.

import { DiscordError } from "./rest.ts";

/** What was tried, as a failure names it (`reading the channel`), and the permissions it needs there. */
export type Attempt = { readonly doing: string; readonly needs: string };

/** Discord's code for a channel or server the bot can't see. */
const MISSING_ACCESS = 50001;

/** Why `error` ended `attempt`. */
export function refusalOf(error: unknown, { doing, needs }: Attempt): string {
	if (!(error instanceof DiscordError)) return unreachable(error);
	const { status, code, retryAfter } = error;
	if (status === 401)
		return (
			"Discord refused the bot's token: it was reset or revoked. A person pastes the bot's new token in the Discord " +
			"connector's Settings (Replace the token)."
		);
	if (status === 403 && code === MISSING_ACCESS)
		return (
			`${doing}: the bot can't see it. Which channels the bot sees is up to the Discord server's admins (it needs ` +
			`${needs} there); or the bot is no longer in that server.`
		);
	if (status === 403) return `${doing}: the bot may not do this there. It needs ${needs} (${wordsOf(error)}).`;
	if (status === 404)
		return (
			`${doing}: Discord knows none with this id for this bot. The id is wrong, it was deleted, or the bot is no ` +
			"longer in that server."
		);
	if (status === 429) return `Discord's rate limit: try again in ${Math.max(1, Math.ceil(retryAfter))} seconds.`;
	if (status >= 500) return `Discord has a problem now (${status}): try again later.`;
	return `${doing}: Discord refused it (${wordsOf(error)}).`;
}

/** Discord's words and codes of `error`. */
export function wordsOf(error: DiscordError): string {
	const words = error.message.replace(/^discord: /, "").slice(0, 300);
	return error.code === 0 ? words : `${words}, code ${error.code}`;
}

/** Why Discord could not be reached at all: the failure's code only, never its text (which may name a header). */
function unreachable(error: unknown): string {
	if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
		return "Discord didn't answer in time: try again later.";
	const cause = error instanceof Error ? error.cause : undefined;
	const code = cause instanceof Error && "code" in cause && typeof cause.code === "string" ? ` (${cause.code})` : "";
	return `Discord can't be reached now${code}: try again later.`;
}
