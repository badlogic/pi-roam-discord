// A Discord connector's Settings part and status line. On top, the next step as a card: make a bot and paste its token
// (the bot thing's own steps, `setup-steps.tsx`), a token Discord refuses, Message Content Intent switched off, the bot
// in no server yet, or all set. Below, the bot's servers, its invite link (to open, or to copy for an admin of the
// server), and its token, which can be replaced; always, who can read what through it. Discord is asked how the bot
// stands when the part opens and whenever the person comes back to its tab (from Discord's own pages). A token typed
// goes to the server once, on Save, and is never shown again; a reader sees the rows only.

import { Button, Card, CopyButton, Heading, Link, List, Notice, Stack, Text } from "@earendil-works/elanor-react";
import {
	ActionRow,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ConnectorKind } from "./connector-kind.ts";
import { botPageUrl, CONNECTOR_PERMISSIONS, inviteUrl } from "./discord/invite.ts";
import { messages } from "./messages.ts";
import { BotSteps, Out, TokenForm } from "./setup-steps.tsx";

/** What the Settings part reads (its registration's `read`, `web.tsx`). */
export const CONNECTOR_SETTINGS_READ = ["status", "token", "servers"] as const;

/** What the status line reads. */
export const CONNECTOR_STATUS_READ = ["status", "servers"] as const;

/** The card of the next step: its name, its title, what it says and offers. */
type Step = { readonly step: string; readonly title: string; readonly body: ReactNode };

/** The connector's Settings part (see the file's head). */
export function ConnectorSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ConnectorKind, typeof CONNECTOR_SETTINGS_READ>) {
	const { status, token, servers } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const saving = useAction(held);
	const checking = useAction(held);
	const { t } = useMessages(messages);
	const [typed, setTyped] = useState("");
	const read = held.can.read;
	/** Whether a check is out: the listener and the button share it. */
	const asking = useRef(false);
	const check = () => {
		if (read === undefined || asking.current) return;
		asking.current = true;
		void checking
			.run((ctx) => read.check({}, ctx))
			.finally(() => {
				asking.current = false;
			});
	};
	// The current one, for listeners set once.
	const current = useRef(check);
	current.current = check;
	useEffect(() => {
		const look = () => {
			if (document.visibilityState === "visible") current.current();
		};
		look();
		window.addEventListener("focus", look);
		return () => window.removeEventListener("focus", look);
	}, []);
	const save = () => {
		const value = typed.trim();
		if (edit === undefined || value === "" || saving.pending) return;
		void saving.run(async (ctx) => {
			await edit.setToken({ token: value }, ctx);
			setTyped("");
		});
	};
	const tokenForm = <TokenForm onChange={setTyped} onSave={save} pending={saving.pending} value={typed} />;
	const again = (
		<Button data-discord-action="check-again" hierarchy="secondary" onClick={check} pending={checking.pending}>
			{t("checkAgain")}
		</Button>
	);
	function nextStep(): Step {
		switch (status.kind) {
			case "no-token":
				return {
					step: "setup",
					title: t("connectorSetupTitle"),
					body: (
						<>
							<Text>{t("connectorSetupIntro")}</Text>
							<BotSteps note={t("connectorPublicBot")}>{tokenForm}</BotSteps>
						</>
					),
				};
			case "unchecked":
				return {
					step: "connecting",
					title: t("connectorChecking"),
					body: <Text>{t("connectingBody")}</Text>,
				};
			case "failed":
				return status.why === "token"
					? {
							step: "token",
							title: t("tokenTitle"),
							body: (
								<>
									<Text>{t("tokenBody")}</Text>
									<Out data="bot-page" href={botPageUrl("")}>
										{t("openBotPage")}
									</Out>
									{tokenForm}
								</>
							),
						}
					: {
							step: "other",
							title: t("otherTitle"),
							body: (
								<>
									<Text>{status.detail}</Text>
									{again}
								</>
							),
						};
			case "connected":
				break;
		}
		if (!status.content)
			return {
				step: "intents",
				title: t("connectorContentTitle"),
				body: (
					<>
						<Text>{t("connectorContentBody")}</Text>
						<Out data="bot-page" href={botPageUrl(status.application)} primary>
							{t("turnOnIntent")}
						</Out>
						{again}
					</>
				),
			};
		if (servers.length === 0)
			return {
				step: "invite",
				title: t("connectorInviteTitle"),
				body: (
					<>
						<Invite application={status.application} label={t("connectorInvite")} publicBot={status.publicBot} />
						<List.Root render={<ol />}>
							<List.Item>
								<Text>{t("inviteStep1")}</Text>
							</List.Item>
							<List.Item>
								<Text>{t("inviteStep2")}</Text>
							</List.Item>
							<List.Item>
								<Text>{t("connectorInviteBack")}</Text>
							</List.Item>
						</List.Root>
						<Text>{t("inviteNoServer")}</Text>
						{again}
					</>
				),
			};
		return { step: "ready", title: t("connectorReadyTitle"), body: <Text>{t("connectorReadyBody")}</Text> };
	}
	const next = edit === undefined ? undefined : nextStep();
	return (
		<Stack align="stretch" gap="medium">
			{next !== undefined && (
				<Card data-discord-step={next.step}>
					<Stack align="start" gap="small">
						<Heading level={3} size={5}>
							{next.title}
						</Heading>
						{next.body}
					</Stack>
				</Card>
			)}
			{servers.length > 0 && (
				<div>
					<RowHeading>{t("servers")}</RowHeading>
					<RowList data={{ "data-discord-servers": String(servers.length) }}>
						{servers.map(({ server, name }) => (
							<ValueRow data={{ "data-discord-server": server }} key={server} label={name} value="" />
						))}
					</RowList>
				</div>
			)}
			{edit !== undefined && status.kind === "connected" && servers.length > 0 && (
				<Stack align="start" gap="small">
					<Invite
						application={status.application}
						label={t("connectorInviteAnother")}
						publicBot={status.publicBot}
					/>
				</Stack>
			)}
			{token && (
				<div>
					<RowHeading>{t("bot")}</RowHeading>
					<RowList data={{ "data-discord-token": "saved" }}>
						<ValueRow label={t("token")} value={t("tokenSaved")} />
						{/* A refused token's card has the field. */}
						{edit !== undefined && !(status.kind === "failed" && status.why === "token") && (
							<>
								<InputRow
									data={{ "data-discord-replace-field": "" }}
									label={t("replaceToken")}
									onChange={setTyped}
									onSubmit={save}
									placeholder={t("tokenPlaceholder")}
									secret
									value={typed}
								/>
								<ActionRow
									data={{ "data-discord-replace-token": "" }}
									disabled={typed.trim() === "" || saving.pending}
									label={t("saveToken")}
									onChoose={save}
								/>
							</>
						)}
					</RowList>
				</div>
			)}
			<RowNote data={{ "data-discord-access": "" }}>{`${t("connectorAccess")} ${t("connectorPosts")}`}</RowNote>
			<ErrorLine text={saving.error ?? checking.error} />
		</Stack>
	);
}

/** The bot's invite link, to open or to copy for an admin, and who can add the bot. */
function Invite({
	application,
	label,
	publicBot,
}: {
	readonly application: string;
	readonly label: string;
	readonly publicBot: boolean;
}) {
	const { t } = useMessages(messages);
	const link = inviteUrl(application, CONNECTOR_PERMISSIONS);
	return (
		<>
			<Stack align="center" direction="row" gap="xSmall" wrap="wrap">
				<Out data="invite" href={link} primary>
					{label}
				</Out>
				<CopyButton copiedLabel={t("copied")} data-discord-action="copy-invite" value={link}>
					{t("copyInvite")}
				</CopyButton>
			</Stack>
			<Text data-discord-invite-who="">{`${t("inviteWho")} ${t("inviteAdmin")}`}</Text>
			{!publicBot && (
				<Notice.Root data-discord-private-bot="" live={false} semantic="warning">
					<Notice.Icon />
					<Notice.Title>
						{t("invitePrivate")}{" "}
						<Link href={botPageUrl(application)} rel="noopener noreferrer" target="_blank">
							{t("openBotPage")}
						</Link>
					</Notice.Title>
				</Notice.Root>
			)}
		</>
	);
}

/** The connector's status line under its name. */
export function ConnectorStatusLine({ held }: ThingSettingsProps<typeof ConnectorKind, typeof CONNECTOR_STATUS_READ>) {
	const { t } = useMessages(messages);
	const { status, servers } = held.data;
	const words = () => {
		switch (status.kind) {
			case "no-token":
				return t("statusNoToken");
			case "unchecked":
				return t("connectorChecking");
			case "failed":
				return status.why === "token" ? t("statusToken") : t("statusOther", status.detail);
			case "connected": {
				const where = servers.length === 0 ? t("statusNoServer") : t("statusServers", servers.length);
				const line = `${t("statusConnected", status.user)} · ${where}`;
				return status.content ? line : `${line}. ${t("connectorContentOff")}`;
			}
		}
	};
	return <Text data-discord-status={status.kind}>{words()}</Text>;
}
