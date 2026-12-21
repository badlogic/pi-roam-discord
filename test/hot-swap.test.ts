// The hot swap probe on this plugin (`hotSwapProbe`, idle lane): applied again and again on a real server, worker and
// page, every replaced generation is collected. A browser test: it runs only with `CHROMIUM_BIN` naming a Chromium
// (or a wrapper that exits once its Chromium did), as Pi Roam's own browser tests do.

import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { hotSwapProbe } from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** A probe run builds and applies three times: about 10 s alone, far more under load. */
const BUILDS = { timeout: 600_000, skip: process.env.CHROMIUM_BIN === undefined ? "no CHROMIUM_BIN" : false };

it("keeps at most the current and the previous generation", BUILDS, async () => {
	// The plugin's own files in a folder of their own: Pi Roam's built-ins under its `node_modules` would lie inside it.
	const copy = await mkdtemp(join(tmpdir(), "discord-swap-"));
	try {
		for (const name of await readdir(ROOT))
			if ((/\.(ts|tsx|json|md)$/.test(name) && name !== "package-lock.json") || name === "discord")
				await cp(join(ROOT, name), join(copy, name), { recursive: true });
		const report = await hotSwapProbe({ lane: "idle", plugins: [copy] }, context);
		assert.deepEqual([...report.retained, ...report.applyFailures], [], report.text);
	} finally {
		await rm(copy, { recursive: true, force: true });
	}
});
