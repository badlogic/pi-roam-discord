// The project of one Discord server: a bot in several servers keeps each server's sessions in a project of its own, made
// right below the place the bot was made in, with an Agent to agent thing of its own. So the agents of one server's
// channels can message each other, and never those of another server's or of the rest of Pi (each Agent to agent thing
// is an agent network of the sessions below it). All else (machines, tools, instructions) comes down from the bot's
// place, and the project starts with a copy of its session defaults, as any project does: the same machine, folder and
// model, changed for the project in its own Settings from then on.

import {
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type Source,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { type LocationChoiceOrNull, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";

/** Makes the project named `name` below `parent` for a Discord server, by `by`, in `root` (the server's). */
export async function makeServerProject(
	{ parent, name, by }: { readonly parent: WorkspaceId; readonly name: string; readonly by: Source },
	root: Ctx<PiRoamPrincipal>,
): Promise<WorkspaceId> {
	const things = await root.get(Things, {});
	const { location } = await nearestDefaults(parent, root);
	const start =
		location?.kind === "folder"
			? { folder: location.location.folder, machine: location.location.machine }
			: // Any full path: replaced below.
				{ folder: "/", ...(location === null ? {} : { machine: location.machine }) };
	const { workspace } = await makeWorkspace(things, Project, { workspace: parent, name, input: start, by }, root);
	// A project starts in a folder; its parent's sessions may start in a scratch folder each: then its sessions do too.
	if (location?.kind !== "folder") await setLocation(workspace, location, root);
	await makeThing(things, MessagesKind, { workspace, name: "Agent to agent", input: { disabled: [] }, by }, root);
	return workspace;
}

/** Has new sessions in project `project` start at `location`: its own session defaults, made with it, say so. */
async function setLocation(
	project: WorkspaceId,
	location: LocationChoiceOrNull,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const list = await root.get(ThingsList, { workspace: project, kind: SessionDefaultsKind.name, from: "" });
	let own: ReturnType<typeof idOf<typeof SessionDefaultsKind>>;
	try {
		// The list is sent only while followed: one look, then let go.
		const listed = await list.list.watch(root);
		// Its own is the one living there, not one coming down.
		const row = listed.value.rows.find((each) => each.from === null);
		own = row === undefined ? undefined : idOf(SessionDefaultsKind, row);
		await listed.stop();
	} finally {
		list.release();
	}
	if (own === undefined) throw new Error(`discord: project ${project} has no session defaults`);
	const defaults = await root.get(SessionDefaultsKind.contract, { workspace: project, thing: own });
	try {
		await withTicks(defaults, "edit")!.setFields({ location }, root);
	} finally {
		defaults.release();
	}
}
