// One bot's live link to Discord: its gateway connection and REST client, what it knows of the channels it sees (their
// names, servers, kinds and parents, from the gateway's events and, for one it hasn't seen, a REST read), "typing…"
// while an agent works on a message, and work for one channel taken one at a time. What it reads goes to the bridge
// through `events`; nothing of Pi Roam's here.

import { Gateway, type GatewaySocket, type GatewayStatus, type GatewayTimers, INTENTS } from "./gateway.ts";
import type { DiscordMessage } from "./inbound.ts";
import { type DiscordChannel, Rest } from "./rest.ts";

/** Channel kinds a bot bridges: text, announcement, forum. */
const BRIDGED_TYPES = new Set([0, 5, 15]);

/** Thread kinds: an announcement's, a public and a private thread. */
const THREAD_TYPES = new Set([10, 11, 12]);

/** How often "typing…" is shown again while an agent works (Discord shows it for about 10 s). */
const TYPING_EVERY_MS = 8_000;

/** How long "typing…" is shown at most for one message: a run not answered by then is given up on. */
const TYPING_MAX_MS = 6 * 60 * 60_000;

/** A server's role as the gateway names it (the fields read). */
type Role = { readonly id: string; readonly tags?: { readonly bot_id?: string } };

/** A channel a bot knows: its name, its server's name, its kind, and a thread's parent channel. */
export type KnownChannel = {
	readonly id: string;
	readonly name: string;
	/** Its server's id and name (`""`: not known). */
	readonly guildId: string;
	readonly guild: string;
	readonly type: number;
	readonly parent: string | undefined;
};

/** Where a message was written: a channel, or a thread of channel `parent`. */
export type Place =
	| { readonly kind: "channel"; readonly channel: KnownChannel }
	| { readonly kind: "thread"; readonly thread: KnownChannel; readonly parent: KnownChannel };

/** What a link tells the bridge. */
export type LinkEvents = {
	readonly status: (status: GatewayStatus) => void;
	/** The channels it may bridge (text, announcement, forum), each time they change. */
	readonly channels: (channels: readonly KnownChannel[]) => void;
	readonly message: (message: DiscordMessage) => void;
};

/** What a link is made with. */
export type LinkOptions = {
	readonly token: string;
	readonly gateway: string;
	readonly api: string;
	readonly socket: (url: string) => GatewaySocket;
	readonly fetch: typeof fetch;
	readonly timers: GatewayTimers;
	readonly events: LinkEvents;
	/** Where a failure nobody awaits goes (a "typing…" refused). */
	readonly report: (what: string, error: unknown) => void;
};

/** One bot's live link (see the file's head). */
export class Link {
	readonly rest: Rest;
	readonly #options: LinkOptions;
	readonly #gateway: Gateway;
	readonly #channels = new Map<string, KnownChannel>();
	readonly #guilds = new Map<string, string>();
	/** Each server's boost tier (its upload limit). */
	readonly #tiers = new Map<string, number>();
	readonly #typing = new Map<string, { readonly interval: unknown; readonly until: unknown }>();
	readonly #turns = new Map<string, Promise<void>>();
	#stopped = false;
	/** The bot's own user id, once Discord's READY named it (`""` before). */
	#botId = "";
	/** The roles Discord made for the bot in its servers (a mention of one is a mention of the bot). */
	readonly #botRoles = new Set<string>();

	constructor(options: LinkOptions) {
		this.#options = options;
		this.rest = new Rest({
			token: options.token,
			url: options.api,
			fetch: options.fetch,
			sleep: (ms) => new Promise((resolve) => options.timers.setTimeout(resolve, ms)),
		});
		this.#gateway = new Gateway({
			token: options.token,
			intents: INTENTS,
			url: options.gateway,
			socket: options.socket,
			timers: options.timers,
			status: options.events.status,
			dispatch: (type, data) => this.#dispatch(type, data),
		});
	}

	start(): void {
		this.#gateway.start();
	}

	/** Disconnects for good and stops every "typing…". */
	stop(): void {
		this.#stopped = true;
		this.#gateway.stop();
		for (const channel of [...this.#typing.keys()]) this.stopTyping(channel);
	}

	/** The bot's own user id (`""` before READY named it). */
	get botId(): string {
		return this.#botId;
	}

	/** The bot's roles (its servers' roles Discord made for it). */
	get botRoles(): ReadonlySet<string> {
		return this.#botRoles;
	}

	/** Whether `message` mentions this bot: its user or its role; none does before READY named it. */
	mentionsBot(message: DiscordMessage): boolean {
		if (this.#botId === "") return false;
		return (
			(message.mentions ?? []).some((user) => user.id === this.#botId) ||
			(message.mention_roles ?? []).some((role) => this.#botRoles.has(role))
		);
	}

	/** How many bytes a message's files may have in channel `id`: its server's limit by its boost tier. */
	uploadLimit(id: string): number {
		const tier = this.#tiers.get(this.#channels.get(id)?.guildId ?? "") ?? 0;
		return (tier >= 3 ? 100 : tier === 2 ? 50 : 10) * 1024 * 1024;
	}

	/** Channel `id`'s name as known (`undefined`: not known). */
	nameOf(id: string): string | undefined {
		return this.#channels.get(id)?.name;
	}

	/** Where channel `id` is: a channel, a thread of one, or `undefined` (neither, or Discord didn't say). */
	async placeOf(id: string): Promise<Place | undefined> {
		const known = await this.#known(id);
		if (known === undefined) return undefined;
		if (!THREAD_TYPES.has(known.type))
			return BRIDGED_TYPES.has(known.type) ? { kind: "channel", channel: known } : undefined;
		const parent = known.parent === undefined ? undefined : await this.#known(known.parent);
		return parent === undefined ? undefined : { kind: "thread", thread: known, parent };
	}

	/** Runs `work` after the work for channel `channel` asked before it ended (one at a time per channel). */
	turn(channel: string, work: () => Promise<void>): Promise<void> {
		const before = this.#turns.get(channel) ?? Promise.resolve();
		const next = before.then(work, work);
		const kept = next.catch(() => {});
		this.#turns.set(channel, kept);
		void kept.then(() => {
			if (this.#turns.get(channel) === kept) this.#turns.delete(channel);
		});
		return next;
	}

	/** Shows "typing…" in channel `channel` until `stopTyping` (or a while at most). */
	typing(channel: string): void {
		if (this.#stopped) return;
		this.stopTyping(channel);
		const show = () =>
			void this.rest.typing(channel).catch((error: unknown) => this.#options.report("discord: typing", error));
		show();
		const timers = this.#options.timers;
		const interval = timers.setInterval(show, TYPING_EVERY_MS);
		const until = timers.setTimeout(() => this.stopTyping(channel), TYPING_MAX_MS);
		this.#typing.set(channel, { interval, until });
	}

	stopTyping(channel: string): void {
		const shown = this.#typing.get(channel);
		if (shown === undefined) return;
		this.#options.timers.clearInterval(shown.interval);
		this.#options.timers.clearTimeout(shown.until);
		this.#typing.delete(channel);
	}

	/** Channel `id` as known, else as Discord answers it (kept); `undefined` when Discord refuses. */
	async #known(id: string): Promise<KnownChannel | undefined> {
		const known = this.#channels.get(id);
		if (known !== undefined) return known;
		let read: DiscordChannel;
		try {
			read = await this.rest.channel(id);
		} catch (error) {
			this.#options.report(`discord: channel ${id}`, error);
			return undefined;
		}
		return this.#keep(read);
	}

	#keep(channel: DiscordChannel): KnownChannel {
		const known: KnownChannel = {
			id: channel.id,
			name: channel.name ?? "",
			guildId: channel.guild_id ?? "",
			guild: channel.guild_id === undefined ? "" : (this.#guilds.get(channel.guild_id) ?? ""),
			type: channel.type,
			parent: channel.parent_id ?? undefined,
		};
		this.#channels.set(channel.id, known);
		return known;
	}

	#dispatch(type: string, data: unknown): void {
		// Trust boundary: the gateway's events, read for the fields named.
		switch (type) {
			case "READY":
				this.#botId = (data as { user?: { id?: string } }).user?.id ?? "";
				return;
			case "GUILD_CREATE": {
				const guild = data as {
					id: string;
					name?: string;
					unavailable?: boolean;
					channels?: DiscordChannel[];
					threads?: DiscordChannel[];
				};
				if (guild.unavailable === true) return;
				this.#guilds.set(guild.id, guild.name ?? "");
				this.#tiers.set(guild.id, (data as { premium_tier?: number }).premium_tier ?? 0);
				for (const role of (data as { roles?: Role[] }).roles ?? []) this.#role(role);
				for (const channel of [...(guild.channels ?? []), ...(guild.threads ?? [])])
					this.#keep({ ...channel, guild_id: guild.id });
				this.#publish();
				return;
			}
			case "GUILD_UPDATE": {
				const guild = data as { id: string; name?: string };
				this.#guilds.set(guild.id, guild.name ?? "");
				for (const [id, channel] of this.#channels)
					if (channel.guildId === guild.id) this.#channels.set(id, { ...channel, guild: guild.name ?? "" });
				this.#publish();
				return;
			}
			case "GUILD_DELETE": {
				const guild = data as { id: string; unavailable?: boolean };
				if (guild.unavailable === true) return;
				this.#guilds.delete(guild.id);
				for (const [id, channel] of this.#channels) if (channel.guildId === guild.id) this.#channels.delete(id);
				this.#publish();
				return;
			}
			case "CHANNEL_CREATE":
			case "CHANNEL_UPDATE":
			case "THREAD_CREATE":
			case "THREAD_UPDATE":
				this.#keep(data as DiscordChannel);
				this.#publish();
				return;
			case "CHANNEL_DELETE":
			case "THREAD_DELETE":
				this.#channels.delete((data as { id: string }).id);
				this.#publish();
				return;
			case "THREAD_LIST_SYNC": {
				const sync = data as { guild_id: string; threads?: DiscordChannel[] };
				for (const thread of sync.threads ?? []) this.#keep({ ...thread, guild_id: sync.guild_id });
				return;
			}
			case "GUILD_ROLE_CREATE":
			case "GUILD_ROLE_UPDATE":
				this.#role((data as { role: Role }).role);
				return;
			case "MESSAGE_CREATE":
				this.#options.events.message(data as DiscordMessage);
				return;
		}
	}

	/** Keeps `role` when Discord made it for this bot. */
	#role(role: Role): void {
		if (this.#botId !== "" && role.tags?.bot_id === this.#botId) this.#botRoles.add(role.id);
	}

	/** Tells the bridge the channels it may bridge now. */
	#publish(): void {
		if (this.#stopped) return;
		const bridged = [...this.#channels.values()].filter((channel) => BRIDGED_TYPES.has(channel.type));
		bridged.sort((a, b) => a.guild.localeCompare(b.guild) || a.name.localeCompare(b.name));
		this.#options.events.channels(bridged);
	}
}
