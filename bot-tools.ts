// The Discord bot tools of a bot's place: a place that takes nothing from above (Inherit things off) has none of Pi's, so
// a new bot brings its place a set of its own, and its channels' sessions, all at or below it, can send files from the
// start. Whoever writes in Discord talks to those agents, so the set's own tools are off (`manage`). From then on it is the
// place's: switched, or deleted, by people as any set.

import {
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type Source,
	ThingsList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MANAGE } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type BOT_SWITCHES, BotToolsKind } from "./contract.ts";

/** A switch of the set: its tool's, or `manage`. */
type Switch = (typeof BOT_SWITCHES)[number] | typeof MANAGE;

/**
 * Makes Discord bot tools at `workspace`, by `by`, switched as those in effect there (none: every tool on) and never the
 * agents' to change, unless some live there already (Pi's own at Global, another bot's). Safe to repeat.
 */
export async function bringBotTools(
	{ workspace, by }: { readonly workspace: WorkspaceId; readonly by: Source },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const things = await ctx.get(ThingsList, { workspace, kind: BotToolsKind.name, from: "" });
	// The list is sent only while followed: one look, then let go.
	const listed = await things.list.watch(ctx);
	await listed.stop();
	const { rows } = listed.value;
	if (rows.some(({ from }) => from === null)) return;
	// Nearest last: the last one shown applies here.
	const above = rows.findLast(({ hidden }) => !hidden);
	const thing = above === undefined ? undefined : idOf(BotToolsKind, above);
	const off = thing === undefined ? [] : await switchesOff(workspace, thing, ctx);
	const disabled: Switch[] = [...off.filter((name) => name !== MANAGE), MANAGE];
	await makeThing(
		await ctx.get(Things, {}),
		BotToolsKind,
		{ workspace, name: "Discord bot tools", input: { disabled }, by },
		ctx,
	);
}

/** The switches off of Discord bot tools `thing`, as `workspace` gets it. */
async function switchesOff(
	workspace: WorkspaceId,
	thing: NonNullable<ReturnType<typeof idOf<typeof BotToolsKind>>>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Switch[]> {
	const set = await ctx.get(BotToolsKind.contract, { workspace, thing });
	// The server reads every member.
	const disabled = await set.disabled!.watch(ctx);
	await disabled.stop();
	return [...disabled.value];
}
