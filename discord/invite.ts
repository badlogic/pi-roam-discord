// A bot's invite link and where its application's id comes from: the gateway's READY names it; before that, a bot
// token's first part is its bot user's id in base64, which is its application's id (Discord makes the two the same for
// a bot). Plain code: the page and the server both use it.

/** The Discord Developer Portal's list of applications. */
export const PORTAL_URL = "https://discord.com/developers/applications";

/**
 * The permissions the connector asks for (Discord's permission bits): View Channels (1 << 10), Send Messages (1 << 11),
 * Read Message History (1 << 16), Send Messages in Threads (1 << 38).
 */
export const CONNECTOR_PERMISSIONS = String((1n << 10n) | (1n << 11n) | (1n << 16n) | (1n << 38n));

/** The permissions the bot asks for: the connector's and Create Public Threads (1 << 35), for its answers in threads. */
export const BOT_PERMISSIONS = String(BigInt(CONNECTOR_PERMISSIONS) | (1n << 35n));

/** The Developer Portal's Bot page of application `application` (its token, its intents); the list when unknown. */
export function botPageUrl(application: string): string {
	return isSnowflake(application) ? `${PORTAL_URL}/${application}/bot` : PORTAL_URL;
}

/** The link that adds application `application`'s bot to a server, asking for `permissions`. */
export function inviteUrl(application: string, permissions: string): string {
	const query = new URLSearchParams({ client_id: application, scope: "bot", permissions });
	return `https://discord.com/oauth2/authorize?${query}`;
}

/** Whether `id` reads as a Discord id (a snowflake's digits). */
export function isSnowflake(id: string): boolean {
	return /^[0-9]{17,20}$/.test(id);
}

/** The application id a bot token names (its first part, base64 of the bot's id); `undefined` for no such token. */
export function applicationOfToken(token: string): string | undefined {
	const first = token.trim().split(".")[0] ?? "";
	if (first === "") return undefined;
	const base64 = first.replace(/-/g, "+").replace(/_/g, "/");
	try {
		const id = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
		return isSnowflake(id) ? id : undefined;
	} catch {
		return undefined;
	}
}
