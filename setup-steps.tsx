// What the bot's and the connector's Settings share of making a Discord bot: the steps in Discord's Developer Portal
// (the application, its token and intent), the token's field, and a link that opens in a new tab.

import { Button, ButtonLink, Input, List, Stack, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { PORTAL_URL } from "./discord/invite.ts";
import { messages } from "./messages.ts";

/** A link opening in a new tab, as a button. */
export function Out({
	href,
	data,
	children,
	primary,
}: {
	href: string;
	data: string;
	children: ReactNode;
	primary?: boolean;
}) {
	return (
		<ButtonLink
			data-discord-action={data}
			hierarchy={primary === true ? "primary" : "secondary"}
			href={href}
			rel="noopener noreferrer"
			target="_blank"
		>
			{children}
		</ButtonLink>
	);
}

/** The token's field and Save, in a card. */
export function TokenForm({
	value,
	pending,
	onChange,
	onSave,
}: {
	value: string;
	pending: boolean;
	onChange: (value: string) => void;
	onSave: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<Stack direction="row" gap="xSmall" wrap="wrap">
			<Input
				aria-label={t("tokenPlaceholder")}
				autoComplete="off"
				data-discord-token-field=""
				onChange={(event) => onChange(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter") onSave();
				}}
				placeholder={t("tokenPlaceholder")}
				style={{ minWidth: "22em" }}
				type="password"
				value={value}
			/>
			<Button
				data-discord-save-token=""
				disabled={value.trim() === ""}
				hierarchy="primary"
				onClick={onSave}
				pending={pending}
			>
				{t("saveToken")}
			</Button>
		</Stack>
	);
}

/** The steps to a bot's token, the last one its field (`children`); `note` says more of the bot's page. */
export function BotSteps({ children, note }: { children: ReactNode; note?: string }) {
	const { t } = useMessages(messages);
	return (
		<List.Root render={<ol />}>
			<List.Item>
				<Stack align="start" gap="xSmall">
					<Text>{t("setupStep1")}</Text>
					<Out data="portal" href={PORTAL_URL}>
						{t("openPortal")}
					</Out>
				</Stack>
			</List.Item>
			<List.Item>
				<Stack gap="xSmall">
					<Text>{t("setupStep2")}</Text>
					{note !== undefined && <Text>{note}</Text>}
				</Stack>
			</List.Item>
			<List.Item>
				<Stack gap="xSmall">
					<Text>{t("setupStep3")}</Text>
					{children}
				</Stack>
			</List.Item>
		</List.Root>
	);
}
