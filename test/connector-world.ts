// What the connector's tests share: the plugin's own files in a folder of their own, a Discord with a server of two
// channels, a forum and threads, and its ids.

import { cp, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FAKE_APPLICATION, type FakeOptions } from "./fake-discord.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The plugin's own files in a folder of their own, for a test server to load (as in `e2e.test.ts`). */
export async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "discord-connector-"));
	for (const name of await readdir(ROOT))
		if ((/\.(ts|tsx|json|md)$/.test(name) && name !== "package-lock.json") || name === "discord")
			await cp(join(ROOT, name), join(copy, name), { recursive: true });
	return copy;
}

export const SECRET = "GabcDE.the-secret-part";
export const TOKEN = `${btoa(FAKE_APPLICATION).replace(/=+$/, "")}.${SECRET}`;

export const GUILD = "500000000000000001";
export const GENERAL = "100000000000000001";
export const RELEASES = "100000000000000002";
export const FORUM = "100000000000000003";
export const DM = "100000000000000009";
export const THREAD = "300000000000000001";
export const POST = "300000000000000002";
export const OLD_THREAD = "300000000000000003";

export const HOUR = 3_600_000;
export const NOW = Date.now();

/** A Discord with a server of two channels, a forum, and threads: active, a forum's post, and an archived one. */
export const WORLD: FakeOptions = {
	token: TOKEN,
	guild: { id: GUILD, name: "Test server" },
	channels: [
		{ id: "100000000000000000", type: 4, name: "Main", position: 0 },
		{ id: GENERAL, type: 0, name: "general", parent_id: "100000000000000000", position: 1, topic: "Anything" },
		{ id: RELEASES, type: 5, name: "releases", parent_id: "100000000000000000", position: 2 },
		{ id: FORUM, type: 15, name: "help", position: 3 },
	],
	more: [{ id: DM, type: 1, name: "", guild_id: undefined }],
	threads: [
		{ id: THREAD, type: 11, name: "Pricing", parent_id: GENERAL },
		{ id: POST, type: 11, name: "It crashes", parent_id: FORUM },
	],
	archived: [
		{
			id: OLD_THREAD,
			type: 11,
			name: "Lunch",
			parent_id: GENERAL,
			thread_metadata: { archived: true, archive_timestamp: new Date(NOW - HOUR).toISOString() },
		},
	],
	members: [
		{ nick: "Annie", user: { id: "90000000000000065", username: "ann", global_name: "Ann" } },
		{ nick: null, user: { id: "90000000000000066", username: "bob", global_name: "Bob" } },
		{ nick: null, user: { id: "90000000000000067", username: "bobby", global_name: "Bobby" } },
	],
	roles: [{ id: "700000000000000001", name: "Team" }],
};
