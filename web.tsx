// The Discord bot and the Discord connector on the page: each kind's title and icon, no view of its own (it is
// configuration: its Settings face is where it is set up and watched), its Settings part and status line; the form of
// the question before a post; the Discord bot tools' switches; the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, ForumIcon, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { BotSettings, BotStatusLine, SETTINGS_READ, STATUS_READ } from "./bot-settings.tsx";
import { ConnectorKind } from "./connector-kind.ts";
import {
	CONNECTOR_SETTINGS_READ,
	CONNECTOR_STATUS_READ,
	ConnectorSettings,
	ConnectorStatusLine,
} from "./connector-settings.tsx";
import { BOT_SWITCHES, BotKind, BotToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { PostDescription, PostForm } from "./post-form.tsx";
import { PostRequest } from "./post-request.ts";

export default defineFacet((_host, self) => {
	thingPage(self, BotKind, {
		title: messages.message("kindTitle"),
		icon: ForumIcon,
		views: [],
		configuration: true,
		settings: { component: BotSettings, read: SETTINGS_READ },
		status: { component: BotStatusLine, read: STATUS_READ },
	});
	thingPage(self, ConnectorKind, {
		title: messages.message("connectorTitle"),
		icon: ForumIcon,
		views: [],
		configuration: true,
		settings: { component: ConnectorSettings, read: CONNECTOR_SETTINGS_READ },
		status: { component: ConnectorStatusLine, read: CONNECTOR_STATUS_READ },
		hiddenLine: messages.message("connectorHidden"),
	});
	switchesPage(self, BotToolsKind, {
		title: messages.message("botToolsTitle"),
		icon: ForumIcon,
		makeRow: CheckRow,
		note: messages.message("botToolsNote"),
		hiddenLine: messages.message("botToolsHidden"),
		switches: BOT_SWITCHES,
		labels: { send_file: { label: messages.message("toolSendFile"), line: messages.message("toolSendFileLine") } },
	});
	// Kept mounted through a reread, so an edit under way isn't lost.
	requestForm(self, PostRequest, PostForm, {
		title: messages.message("postTitle"),
		icon: ForumIcon,
		description: PostDescription,
		keepDraft: true,
	});
	self.contribute(Translations, messages.translations);
});
