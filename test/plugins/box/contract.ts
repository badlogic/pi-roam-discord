// The stand-in machine kind (`badlogic.discord-box.box`): a machine that is not This device. Data only.

import { obj } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { boxPlugin } from "./plugin.ts";

/** A box: a machine with the interface's ticks and nothing of its own. */
export const BoxKind = boxPlugin.thing("box", {
	implements: Machine,
	version: 1,
	input: obj({}),
	ticks: {},
});
