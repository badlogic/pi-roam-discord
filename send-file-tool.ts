// The agents' tool of the Discord bot tools (`badlogic__discord__bot__send_file`): a file from the machine the agent
// works on, with an optional message, posted to where it answers on Discord (the channel for a channel session's main
// agent, its thread for a thread's subagent). In a session no channel is bridged to it refuses.

import { agentKind, agentTool, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { BotKind } from "./contract.ts";
import { DiscordRelay, FILE_BYTES_MAX } from "./own.ts";

/** The tool's name as the agents call it. */
export const SEND_FILE_NAME = agentTool(BotKind.name, "send-file");

/** The tool's namespace: the bot kind's agent form, with its one line in every request. */
export const BOTS = {
	name: agentKind(BotKind.name),
	description:
		"Discord: send a file from your machine to the Discord channel or thread you answer in (bridged sessions only).",
};

/** The tool (see the file's head). */
export function sendFileTool() {
	return defineTool({
		name: SEND_FILE_NAME,
		description:
			"Posts the file at `path` (a full path on your machine) with an optional `message` to the Discord channel or " +
			"thread you answer in: at most the server's upload limit (10 MiB unless boosted). Only in a session bridged to " +
			"Discord. Your final answer is posted as usual; refer to the file there. Answers `{ channel }`.",
		parameters: obj({ path: str({ min: 1 }), message: opt(str({ max: 2000 })) }),
		structuredOutputSchema: obj({ channel: str() }),
		execute: async ({ path, message }, api, context) => {
			const env = api.env;
			if (env === undefined) throw new Error("discord: you work on no machine, so there is no file to send");
			const info = await env.fileInfo(path, context);
			if (!info.ok) throw new Error(`discord: ${path}: ${info.error.message}`);
			if (info.value.size > FILE_BYTES_MAX)
				throw new Error(`discord: ${path} is larger than ${FILE_BYTES_MAX / 1048576} MiB`);
			const read = await env.readBinaryFile(path, context);
			if (!read.ok) throw new Error(`discord: ${path}: ${read.error.message}`);
			const name = path.split(/[\\/]/).at(-1) || "file";
			const sent = await chord(async (ctx) => {
				const principal = ctx.principal;
				if (principal?.kind !== "worker") throw new Error("discord: not a session's worker");
				const relay = await ctx.get(DiscordRelay, { session: principal.session });
				return relay.sendFile(
					{
						conversation: conversationKey(api.conversationId),
						name,
						data: read.value,
						...(message === undefined ? {} : { text: message }),
					},
					ctx,
				);
			}, context);
			return answered(sent);
		},
	});
}
