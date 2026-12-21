// The bot's Settings part on page stand-ins: Edit pastes a token and saves it (the field empties, the token never
// shows), switches a channel on, and links a channel's session; a reader sees the rows with no field and no switch
// that turns; the status line says how the connection stands. Run with `npm run test:page`.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BotSettings, BotStatusLine, SETTINGS_READ, STATUS_READ } from "../bot-settings.tsx";
import { type BotChannel, BotKind, type BotStatus, type ChannelId } from "../contract.ts";

const pi = ids.workspace("pi");
const bot = ids.thing("b1", BotKind);
const session = ids.session("s1");

/** #general bridged to its session, #random seen and off. */
const CHANNELS: BotChannel[] = [
	{ channel: "100" as ChannelId, name: "general", guild: "Test server", on: true, session },
	{ channel: "102" as ChannelId, name: "random", guild: "Test server", on: false, session: null },
];

let page: PageStandIns | undefined;
afterEach(() => page?.close(context));

/** The page with the bot in Pi, its reader holding `ticks`; every method taken and logged. */
async function opened(ticks: string[]): Promise<PageStandIns> {
	const token = standInValue<boolean>(false);
	const status = standInValue<BotStatus>({ kind: "connected", user: "Pi Bot" });
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [{ thing: bot, kind: BotKind.name, name: "Pi Bot", ticks }],
			},
			serve: [
				// Each method is recorded as called (`log.calls`) and taken.
				standIn(BotKind, ({ self }) => ({
					status: () => status.watch(self),
					token: () => token.watch(self),
					enabled: () => standInValue(true).watch(self),
					channels: () => standInValue(CHANNELS).watch(self),
					setToken: async () => {
						token.set(true);
						return null;
					},
					removeToken: async () => null,
					setEnabled: async () => null,
					switchChannel: async () => ["100" as ChannelId, "102" as ChannelId],
				})),
			],
		},
		context,
	);
	page.render(<Settings />);
	return page;
}

/** The Settings part and the status line, held as their host holds them. */
function Settings() {
	const hold = useThing(BotKind, pi, bot, [...SETTINGS_READ, ...STATUS_READ]);
	if (hold.kind !== "ready") return null;
	const props = { readOnly: false, kept: null, route: NO_ROUTE, thing: bot, workspace: pi } as const;
	return (
		<>
			<BotStatusLine held={hold.held} {...props} />
			<BotSettings held={hold.held} {...props} />
		</>
	);
}

/** A part's route: none. */
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };

/** The calls the page made of `method`, by their arguments. */
const calls = (on: PageStandIns, method: string) =>
	on.log.calls.filter((call) => call.method === method).map((call) => call.args);

it("saves a pasted token, empties the field and shows only that one is saved", async () => {
	const on = await opened(["read", "edit"]);
	const field = await waitFor(() => {
		const input = document.querySelector<HTMLInputElement>("[data-discord-token-field]");
		assert.ok(input);
		return input;
	});
	assert.equal(field.type, "password");
	await on.user.type(field, "secret-token");
	await on.user.click(document.querySelector<HTMLElement>("[data-discord-save-token]")!);
	await waitFor(() => assert.deepEqual(calls(on, "setToken"), [{ token: "secret-token" }]));
	await waitFor(() =>
		assert.equal(document.querySelector("[data-discord-token]")?.getAttribute("data-discord-token"), "saved"),
	);
	assert.equal(field.value, "");
	assert.equal(document.body.textContent?.includes("secret-token"), false);
	assert.deepEqual(on.errors, []);
});

it("switches a channel on and links a bridged channel's session", async () => {
	const on = await opened(["read", "edit"]);
	const random = await waitFor(() => {
		const row = document.querySelector<HTMLElement>('[data-discord-channel="102"]');
		assert.ok(row);
		return row;
	});
	await on.user.click(random.querySelector<HTMLElement>('[role="switch"]') ?? random);
	await waitFor(() => assert.deepEqual(calls(on, "switchChannel"), [{ channel: "102", on: true }]));
	// #general's row is a link to its session (its switch a target of its own); #random's, with none, is no link.
	const links = [...document.querySelectorAll("a[href]")].map((link) => link.getAttribute("href") ?? "");
	assert.equal(links.filter((href) => href.includes(session)).length, 1, "a link to #general's session");
	assert.match(document.querySelector("[data-discord-status]")?.textContent ?? "", /Connected as Pi Bot/);
});

it("shows a reader the rows with no field and no switch that turns", async () => {
	const on = await opened(["read"]);
	await waitFor(() => assert.ok(document.querySelector('[data-discord-channel="102"]')));
	assert.equal(document.querySelector("[data-discord-token-field]"), null);
	const random = document.querySelector<HTMLElement>('[data-discord-channel="102"]')!;
	await on.user.click(random);
	assert.deepEqual(calls(on, "switchChannel"), []);
});
