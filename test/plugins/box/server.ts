// The stand-in machine kind on the server: its status, and its connector, whose host's home and uploads folder are in
// `DISCORD_BOX_ROOT` (the test's folder), its files written through Node.

import { join } from "node:path";
import { contribute, defineFacet, type FolderPath } from "@earendil-works/pi-roam/v1";
import { plainFetch } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts, machineGone, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { BoxKind } from "./contract.ts";
import { boxPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	thingServer(host, BoxKind, {
		implement: ({ thing, self }) => ({ status: machineStatus(self, thing) }),
		deleted: (machine, ctx) => machineGone(machine, ctx),
	});
	contribute(host, boxPlugin.id("host"), (self) => {
		self.contribute(MachineHosts, {
			kind: BoxKind.name,
			connect: async () => {
				const root = process.env.DISCORD_BOX_ROOT ?? "/nonexistent";
				return {
					host: {
						env: new NodeExecutionEnv({ cwd: root }),
						// Cast: the test's folder, a full real path.
						home: root as FolderPath,
						hidden: [],
						platform: "posix",
						uploads: join(root, "uploads"),
						fetch: plainFetch,
					},
					close: () => {},
				};
			},
		});
	});
});
