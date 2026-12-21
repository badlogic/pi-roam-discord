// How to set up a Discord bot, step by step, for the bot's Settings: the Developer Portal, the token and the Message
// Content intent, the invite link, the token pasted here. The invite link is built from the application's id: the one
// the bridge knows (from the saved token, or Discord's READY), else the one the token being typed names, else one the
// person pastes into the step's field (kept while they type, the link below it). Every link opens in a new tab.

import { Input, Link, List, Stack, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { applicationOfToken, inviteUrl, isSnowflake, PORTAL_URL } from "./discord/invite.ts";
import { messages } from "./messages.ts";

/** What the steps take: the application id the bot knows (`""`: none) and the token being typed. */
export type SetupStepsProps = { readonly application: string; readonly typed: string };

/** The steps (see the file's head). */
export function SetupSteps({ application, typed }: SetupStepsProps) {
	const { t } = useMessages(messages);
	const [pasted, setPasted] = useState("");
	// Known from the bot or the typed token: no field. Else the field, and the link once it holds an id.
	const known = application !== "" ? application : (applicationOfToken(typed) ?? "");
	const id = known !== "" ? known : isSnowflake(pasted.trim()) ? pasted.trim() : "";
	return (
		<List.Root data-discord-setup="" render={<ol />}>
			<List.Item>
				<Text>
					{t("setupStep1Before")}
					<Link data-discord-portal="" href={PORTAL_URL} rel="noopener noreferrer" target="_blank">
						{t("setupPortal")}
					</Link>
					{t("setupStep1After")}
				</Text>
			</List.Item>
			<List.Item>
				<Text>{t("setupStep2")}</Text>
			</List.Item>
			<List.Item>
				<Stack gap="xSmall">
					{known === "" && (
						<>
							<Text>{t("setupStep3NoId")}</Text>
							<Input
								aria-label={t("applicationId")}
								data-discord-application-field=""
								inputMode="numeric"
								onChange={(event) => setPasted(event.currentTarget.value)}
								placeholder={t("applicationId")}
								value={pasted}
							/>
						</>
					)}
					{id !== "" && (
						<Text>
							{t("setupStep3")}{" "}
							<Link data-discord-invite="" href={inviteUrl(id)} rel="noopener noreferrer" target="_blank">
								{t("setupInvite")}
							</Link>
						</Text>
					)}
					<Text>{t("setupPermissions")}</Text>
				</Stack>
			</List.Item>
			<List.Item>
				<Text>{t("setupStep4")}</Text>
			</List.Item>
		</List.Root>
	);
}
