// A Discord bot's Settings part and status line: how to set up a Discord bot (right above the token's field while none
// is saved, folded away once one is: `setup-steps.tsx`), its token (saved or not; a field to paste one and Save, Remove),
// its switch, and the channels it sees, each with its switch and a link to its session. Edit draws the fields and
// switches; a reader sees the same rows read only. The token typed goes to the server once, on Save, and is never
// shown again.

import { Link, Text } from "@earendil-works/elanor-react";
import {
	ActionRow,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useLinks,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { BotChannel, BotKind, BotStatus } from "./contract.ts";
import { botPageUrl } from "./discord/invite.ts";
import { messages } from "./messages.ts";
import { SetupSteps } from "./setup-steps.tsx";

/** What the Settings part reads (its registration's `read`, `web.tsx`). */
export const SETTINGS_READ = ["token", "application", "enabled", "channels"] as const;

/** What the status line reads. */
export const STATUS_READ = ["status", "application"] as const;

/** The bot's Settings part (see the file's head). */
export function BotSettings({ held, readOnly }: ThingSettingsProps<typeof BotKind, typeof SETTINGS_READ>) {
	const { token, application, enabled, channels } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const links = useLinks();
	const { t } = useMessages(messages);
	const [typed, setTyped] = useState("");
	const [setupOpen, setSetupOpen] = useState(false);
	const save = () => {
		const value = typed.trim();
		if (edit === undefined || value === "") return;
		void action.run(async (ctx) => {
			await edit.setToken({ token: value }, ctx);
			setTyped("");
		});
	};
	const sessionHref = (channel: BotChannel) =>
		channel.session === null ? undefined : links.href({ kind: "workspace", workspace: channel.session });
	const steps = <SetupSteps application={application} typed={typed} />;
	return (
		<>
			{edit !== undefined &&
				(token ? (
					// Set up already: the steps out of the way, a press away.
					<>
						<RowList>
							<ActionRow
								data={{ "data-discord-setup-toggle": String(setupOpen) }}
								label={t("setupTitle")}
								onChoose={() => setSetupOpen(!setupOpen)}
								plain
							/>
						</RowList>
						{setupOpen && steps}
					</>
				) : (
					<>
						<RowHeading>{t("setupTitle")}</RowHeading>
						{steps}
					</>
				))}
			<RowList data={{ "data-discord-token": token ? "saved" : "none" }}>
				<ValueRow label={t("token")} value={token ? t("tokenSaved") : t("tokenNone")} />
				{edit !== undefined && (
					<>
						<InputRow
							data={{ "data-discord-token-field": "" }}
							description={t("tokenHint")}
							label={t(token ? "saveToken" : "token")}
							onChange={setTyped}
							onSubmit={save}
							placeholder={t("tokenPlaceholder")}
							secret
							value={typed}
						/>
						<ActionRow
							data={{ "data-discord-save-token": "" }}
							disabled={typed.trim() === "" || action.pending}
							label={t("saveToken")}
							onChoose={save}
						/>
						{token && (
							<ActionRow
								danger
								data={{ "data-discord-remove-token": "" }}
								disabled={action.pending}
								label={t("removeToken")}
								onChoose={() => void action.run((ctx) => edit.removeToken({}, ctx))}
							/>
						)}
					</>
				)}
				<SwitchRow
					checked={enabled}
					data={{ "data-discord-enabled": String(enabled) }}
					description={t("enabledHint")}
					disabled={edit === undefined || action.pending}
					label={t("enabled")}
					{...(edit === undefined
						? {}
						: { onChange: (on: boolean) => void action.run((ctx) => edit.setEnabled({ enabled: on }, ctx)) })}
				/>
			</RowList>
			<RowHeading>{t("channels")}</RowHeading>
			<RowNote>{channels.length === 0 ? t("channelsNone") : t("channelsHint")}</RowNote>
			{channels.length > 0 && (
				<RowList data={{ "data-discord-channels": String(channels.length) }}>
					{channels.map((channel) => {
						const href = sessionHref(channel);
						return (
							<SwitchRow
								checked={channel.on}
								data={{ "data-discord-channel": channel.channel, "data-on": String(channel.on) }}
								description={channel.guild === "" && channel.name === "" ? t("channelUnseen") : channel.guild}
								disabled={edit === undefined}
								key={channel.channel}
								label={channel.name === "" ? channel.channel : `#${channel.name}`}
								{...(href === undefined ? {} : { href })}
								{...(edit === undefined
									? {}
									: {
											onChange: (on: boolean) =>
												void action.overlap((ctx) =>
													edit.switchChannel({ channel: channel.channel, on }, ctx),
												),
										})}
							/>
						);
					})}
				</RowList>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}

/** The bot's status line under its name (see `BotStatus`). */
export function BotStatusLine({ held }: ThingSettingsProps<typeof BotKind, typeof STATUS_READ>) {
	const { t } = useBotMessages();
	const { status, application } = held.data;
	// What the person fixes in the Developer Portal: its words, and a link straight to the bot's page there.
	const portal =
		status.kind === "failed" && status.why !== "other"
			? status.why === "token"
				? { text: t("statusToken"), link: t("statusTokenLink") }
				: { text: t("statusIntents"), link: t("statusIntentsLink") }
			: undefined;
	return (
		<Text data-discord-status={status.kind}>
			{portal === undefined ? (
				statusText(status, t)
			) : (
				<>
					{portal.text}{" "}
					<Link
						data-discord-portal-fix=""
						href={botPageUrl(application)}
						rel="noopener noreferrer"
						target="_blank"
					>
						{portal.link}
					</Link>
				</>
			)}
		</Text>
	);
}

/** The plugin's translator, as `useMessages` gives it. */
type T = ReturnType<typeof useBotMessages>["t"];

/** `useMessages` for this plugin's catalog (named for its type). */
function useBotMessages() {
	return useMessages(messages);
}

/** `status` in words. */
function statusText(status: BotStatus, t: T): string {
	switch (status.kind) {
		case "off":
			return t("statusOff");
		case "no-token":
			return t("statusNoToken");
		case "connecting":
			return t("statusConnecting");
		case "connected":
			return t("statusConnected", status.user);
		case "failed":
			return status.why === "token"
				? t("statusToken")
				: status.why === "intents"
					? t("statusIntents")
					: t("statusOther", status.detail);
	}
}
