// The bot's Settings part on page stand-ins: Edit pastes a token and saves it (the field empties, the token never
// shows), switches a channel on, and links a channel's session; a reader sees the rows with no field and no switch
// that turns; the status line says how the connection stands. The setup steps show above the token's field while none
// is saved, their invite link from the application id pasted or the token typed, and fold away once one is, their
// link then the bot's application's. Run with `npm run test:page`.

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

/**
 * The page with the bot in Pi, its reader holding `ticks`, its token saved or not and its application's id as given;
 * every method taken and logged.
 */
async function opened(
	ticks: string[],
	saved: { readonly token: boolean; readonly application: string; readonly status?: BotStatus } = {
		token: false,
		application: "",
	},
): Promise<PageStandIns> {
	const token = standInValue<boolean>(saved.token);
	const application = standInValue(saved.application);
	const status = standInValue<BotStatus>(saved.status ?? { kind: "connected", user: "Pi Bot" });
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
					application: () => application.watch(self),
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

/** An element by selector, once drawn. */
async function drawn<E extends Element>(selector: string): Promise<E> {
	return waitFor(() => {
		const found = document.querySelector<E>(selector);
		assert.ok(found, selector);
		return found;
	});
}

const APP = "123456789012345678";
const INVITE = `https://discord.com/oauth2/authorize?client_id=${APP}&scope=bot&permissions=274877975552`;

it("shows the setup steps above the token's field while none is saved, the invite link once an id is known", async () => {
	const on = await opened(["read", "edit"]);
	const steps = await drawn<HTMLElement>("[data-discord-setup]");
	const field = document.querySelector("[data-discord-token-field]")!;
	assert.ok(steps.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING, "the steps above the field");
	const portal = steps.querySelector<HTMLAnchorElement>("[data-discord-portal]")!;
	assert.deepEqual([portal.href, portal.target], ["https://discord.com/developers/applications", "_blank"]);
	assert.equal(steps.querySelectorAll("li").length, 4);
	assert.match(steps.textContent ?? "", /Message Content Intent/);
	// No id yet: a field for it; pasted, the invite link.
	assert.equal(steps.querySelector("[data-discord-invite]"), null);
	await on.user.type(steps.querySelector<HTMLInputElement>("[data-discord-application-field]")!, APP);
	await waitFor(() => {
		const invite = document.querySelector<HTMLAnchorElement>("[data-discord-invite]");
		assert.deepEqual([invite?.href, invite?.target], [INVITE, "_blank"]);
	});
	assert.deepEqual(on.errors, []);
});

it("builds the invite link from the token being typed", async () => {
	const on = await opened(["read", "edit"]);
	const field = await drawn<HTMLInputElement>("[data-discord-token-field]");
	await on.user.type(field, `${btoa(APP).replace(/=+$/, "")}.GxYzAb.secretpart`);
	assert.equal((await drawn<HTMLAnchorElement>("[data-discord-invite]")).href, INVITE);
});

it("folds the steps away once a token is saved, their invite link the bot's application's", async () => {
	const on = await opened(["read", "edit"], { token: true, application: APP });
	const toggle = await drawn<HTMLElement>("[data-discord-setup-toggle]");
	assert.equal(document.querySelector("[data-discord-setup]"), null);
	await on.user.click(toggle);
	assert.equal((await drawn<HTMLAnchorElement>("[data-discord-invite]")).href, INVITE);
});

it("shows a reader no setup steps", async () => {
	await opened(["read"]);
	await drawn('[data-discord-channel="102"]');
	assert.equal(document.querySelector("[data-discord-setup]"), null);
	assert.equal(document.querySelector("[data-discord-setup-toggle]"), null);
});

it("links the bot's page in the Developer Portal where its status asks for the intent or a new token", async () => {
	await opened(["read", "edit"], {
		token: true,
		application: APP,
		status: { kind: "failed", why: "intents", detail: "4014 Disallowed intent(s)." },
	});
	const link = await drawn<HTMLAnchorElement>("[data-discord-portal-fix]");
	assert.deepEqual([link.href, link.target], [`https://discord.com/developers/applications/${APP}/bot`, "_blank"]);
	assert.match(
		document.querySelector("[data-discord-status]")?.textContent ?? "",
		/Waiting for the Message Content intent/,
	);
});

it("links the portal's applications when the bot's id is not known", async () => {
	await opened(["read", "edit"], {
		token: true,
		application: "",
		status: { kind: "failed", why: "token", detail: "4004 Authentication failed." },
	});
	assert.equal(
		(await drawn<HTMLAnchorElement>("[data-discord-portal-fix]")).href,
		"https://discord.com/developers/applications",
	);
});
