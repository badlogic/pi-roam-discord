// The Discord plugin's texts people read: its ticks' labels, its kind's title, its Settings part and status line.

import { discordPlugin } from "./plugin.ts";

export const messages = discordPlugin.messages({
	en: {
		kindTitle: "Discord bot",
		tickRead: "Read",
		tickEdit: "Edit",
		token: "Bot token",
		tokenSaved: "Token saved",
		tokenNone: "No token yet",
		tokenHint: "From the Discord Developer Portal: your application → Bot → Reset Token.",
		tokenPlaceholder: "Paste the bot token",
		saveToken: "Save token",
		removeToken: "Remove token",
		enabled: "Connected to Discord",
		enabledHint: "Off: the bot disconnects and bridges nothing.",
		channels: "Channels",
		channelsHint:
			"Each channel switched on gets a session in this place; each thread there a subagent of that session.",
		channelsNone: "No channels yet: invite the bot to a server, then its channels show here.",
		channelUnseen: "Not seen now",
		openSession: "Open its session",
		statusOff: "Switched off",
		statusNoToken: "Needs a bot token",
		statusConnecting: "Connecting…",
		statusConnected: (user: string) => `Connected as ${user}`,
		statusToken: "Discord refused the token",
		statusIntents: "Turn on the Message Content intent for the bot in the Discord Developer Portal",
		statusOther: (detail: string) => `Failed: ${detail}`,
		setupTitle: "How to set up a Discord bot",
		setupStep1Before: "Open the ",
		setupPortal: "Discord Developer Portal",
		setupStep1After: " and make a New Application.",
		setupStep2:
			"Under Bot, press Reset Token and copy the token: Discord shows it only once. On the same page, under Privileged Gateway Intents, turn on Message Content Intent: without it Discord refuses the connection.",
		setupStep3: "Invite the bot to your server:",
		setupInvite: "Open the invite link",
		setupStep3NoId:
			"Invite the bot to your server: for its invite link, paste the application's id (General Information → Application ID, or OAuth2 → Client ID) here, or paste the token below.",
		applicationId: "Application ID",
		setupPermissions:
			"It adds the bot with the permissions to view channels, send messages, send messages in threads and read message history.",
		setupStep4: "Paste the token below and press Save token; then switch on the channels to bridge.",
	},
	de: {
		kindTitle: "Discord-Bot",
		tickRead: "Lesen",
		tickEdit: "Bearbeiten",
		token: "Bot-Token",
		tokenSaved: "Token gespeichert",
		tokenNone: "Noch kein Token",
		tokenHint: "Aus dem Discord Developer Portal: deine Anwendung → Bot → Reset Token.",
		tokenPlaceholder: "Bot-Token einfügen",
		saveToken: "Token speichern",
		removeToken: "Token entfernen",
		enabled: "Mit Discord verbunden",
		enabledHint: "Aus: Der Bot trennt die Verbindung und leitet nichts weiter.",
		channels: "Kanäle",
		channelsHint:
			"Jeder eingeschaltete Kanal bekommt eine Sitzung an diesem Ort, jeder Thread dort einen Subagenten dieser Sitzung.",
		channelsNone: "Noch keine Kanäle: Lade den Bot auf einen Server ein, dann erscheinen seine Kanäle hier.",
		channelUnseen: "Gerade nicht sichtbar",
		openSession: "Sitzung öffnen",
		statusOff: "Ausgeschaltet",
		statusNoToken: "Braucht ein Bot-Token",
		statusConnecting: "Verbinde…",
		statusConnected: (user: string) => `Verbunden als ${user}`,
		statusToken: "Discord hat das Token abgelehnt",
		statusIntents: "Schalte für den Bot im Discord Developer Portal den Message Content Intent ein",
		statusOther: (detail: string) => `Fehlgeschlagen: ${detail}`,
		setupTitle: "So richtest du einen Discord-Bot ein",
		setupStep1Before: "Öffne das ",
		setupPortal: "Discord Developer Portal",
		setupStep1After: " und lege eine New Application an.",
		setupStep2:
			"Unter Bot: Reset Token drücken und das Token kopieren: Discord zeigt es nur einmal. Auf derselben Seite unter Privileged Gateway Intents den Message Content Intent einschalten: Ohne ihn lehnt Discord die Verbindung ab.",
		setupStep3: "Lade den Bot auf deinen Server ein:",
		setupInvite: "Einladungslink öffnen",
		setupStep3NoId:
			"Lade den Bot auf deinen Server ein: Für seinen Einladungslink füge hier die ID der Anwendung ein (General Information → Application ID oder OAuth2 → Client ID) oder unten das Token.",
		applicationId: "Application ID",
		setupPermissions:
			"Er fügt den Bot mit den Rechten hinzu, Kanäle zu sehen, Nachrichten zu senden, in Threads zu schreiben und den Verlauf zu lesen.",
		setupStep4:
			"Füge das Token unten ein und drücke Token speichern; dann schalte die Kanäle ein, die verbunden werden sollen.",
	},
});
