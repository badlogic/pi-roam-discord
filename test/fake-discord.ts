// A stand-in for Discord on localhost, for the end-to-end test: its gateway (hello, identify with the one token it
// takes, ready, one server with its channels, then whatever the test sends) and the REST calls the bridge makes (a
// channel's read, a message's post, "typing…"). The test waits on what was posted through `posted`, never a sleep.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type WebSocket, WebSocketServer } from "ws";
import { snowflakeAt } from "../discord/inbound.ts";

/** The application id the stand-in's READY names. */
export const FAKE_APPLICATION = "112233445566778899";

/** A message the bridge posted: its channel and text. */
export type Posted = {
	readonly channel: string;
	readonly content: string;
	readonly replyTo?: string;
	/** A file posted with it: its name and bytes. */
	readonly file?: { readonly name: string; readonly bytes: Uint8Array };
};

/** A channel as the stand-in knows it (the fields Discord sends). */
export type FakeChannel = {
	readonly id: string;
	readonly type: number;
	readonly name: string;
	readonly parent_id?: string;
};

/** What a stand-in is made with: the token it takes, its server's id and name, its channels. */
export type FakeOptions = {
	readonly token: string;
	readonly guild: { readonly id: string; readonly name: string };
	readonly channels: readonly FakeChannel[];
	/** Channels it answers by REST only (threads the gateway didn't announce). */
	readonly more?: readonly FakeChannel[];
	/** Whether the bot is in the server from the start (`join` adds it later); left out, it is. */
	readonly joined?: boolean;
	/**
	 * More tokens it takes: another application's bot (in no server), or the same one's after a reset (`joined`: in the
	 * server as the first token's bot is).
	 */
	readonly others?: readonly {
		readonly token: string;
		readonly application: string;
		readonly name: string;
		readonly joined?: true;
	}[];
};

/** Discord on localhost (see the file's head). */
export class FakeDiscord {
	readonly posted: Posted[] = [];
	/** Whether an identify is refused for the Message Content intent (close 4014), as before it is switched on. */
	refuseIntents = false;
	#joined: boolean;
	readonly typing: string[] = [];
	readonly #options: FakeOptions;
	readonly #http: Server;
	readonly #ws: WebSocketServer;
	readonly #sockets = new Set<WebSocket>();
	readonly #waiters = new Set<() => void>();
	#seq = 0;

	private constructor(options: FakeOptions) {
		this.#options = options;
		this.#joined = options.joined ?? true;
		this.#http = createServer((request, response) => void this.#rest(request, response));
		this.#ws = new WebSocketServer({ server: this.#http });
		this.#ws.on("connection", (socket) => this.#connected(socket));
	}

	/** A stand-in listening on a free port. */
	static async start(options: FakeOptions): Promise<FakeDiscord> {
		const fake = new FakeDiscord(options);
		await new Promise<void>((resolve) => fake.#http.listen(0, "127.0.0.1", resolve));
		return fake;
	}

	/** Its gateway's address. */
	get gateway(): string {
		return `ws://127.0.0.1:${(this.#http.address() as AddressInfo).port}/gateway`;
	}

	/** Its API's address. */
	get api(): string {
		return `http://127.0.0.1:${(this.#http.address() as AddressInfo).port}/api/v10`;
	}

	/** How many gateway connections are open now. */
	get connections(): number {
		return this.#sockets.size;
	}

	/** Sends a dispatch to every open connection. */
	dispatch(type: string, data: unknown): void {
		for (const socket of this.#sockets) socket.send(JSON.stringify({ op: 0, s: ++this.#seq, t: type, d: data }));
	}

	/** The bot added to the server (its invite authorized): the gateway announces the server. */
	join(): void {
		this.#joined = true;
		this.dispatch("GUILD_CREATE", this.#guildCreate());
	}

	#guildCreate(): unknown {
		const { guild, channels } = this.#options;
		return { id: guild.id, name: guild.name, channels, threads: [] };
	}

	/** A message by `author` in `channel`, as Discord sends it. */
	message(
		channel: string,
		author: string,
		content: string,
		mention?: "mention",
		files: readonly { readonly name: string; readonly bytes: Uint8Array }[] = [],
	): string {
		const bot = { id: FAKE_APPLICATION, username: "pibot", global_name: "Pi Bot", bot: true };
		const message = {
			id: this.#nextId(),
			channel_id: channel,
			guild_id: this.#options.guild.id,
			type: 0,
			content: mention === undefined ? content : `<@${FAKE_APPLICATION}> ${content}`,
			author: {
				id: `1${author.length}${author.charCodeAt(0)}`,
				username: author.toLowerCase(),
				global_name: author,
			},
			mentions: mention === undefined ? [] : [bot],
			attachments: files.map((file) => {
				this.#files.set(file.name, file.bytes);
				return { filename: file.name, url: `${this.files}/${file.name}`, size: file.bytes.length };
			}),
		};
		this.#keep(message);
		this.dispatch("MESSAGE_CREATE", message);
		return message.id;
	}

	/** Where its attachments are served. */
	get files(): string {
		return `http://127.0.0.1:${(this.#http.address() as AddressInfo).port}/files`;
	}

	readonly #files = new Map<string, Uint8Array>();

	/** Each channel's messages as written, oldest first (what its history answers). */
	readonly #history = new Map<string, { readonly id: string; readonly channel_id: string }[]>();
	#lastId = 0n;

	/** A new message's id: a snowflake of now, later than every one before. */
	#nextId(): string {
		const now = BigInt(snowflakeAt(Date.now()));
		this.#lastId = now > this.#lastId ? now : this.#lastId + 1n;
		return String(this.#lastId);
	}

	#keep(message: { readonly id: string; readonly channel_id: string }): void {
		this.#history.set(message.channel_id, [...(this.#history.get(message.channel_id) ?? []), message]);
	}

	/** Resolves once `done` holds for what was posted (checked at each post). */
	until(done: (posted: readonly Posted[]) => boolean): Promise<void> {
		if (done(this.posted)) return Promise.resolve();
		return new Promise((resolve) => {
			const check = () => {
				if (!done(this.posted)) return;
				this.#waiters.delete(check);
				resolve();
			};
			this.#waiters.add(check);
		});
	}

	/** Resolves once a gateway connection identified (`READY` sent). */
	untilConnected(): Promise<void> {
		return this.#readied ?? new Promise((resolve) => this.#readyWaiters.push(resolve));
	}

	#readied: Promise<void> | undefined;
	readonly #readyWaiters: (() => void)[] = [];

	async close(): Promise<void> {
		for (const socket of this.#sockets) socket.terminate();
		await new Promise<void>((resolve) => this.#ws.close(() => resolve()));
		await new Promise<void>((resolve) => this.#http.close(() => resolve()));
	}

	#connected(socket: WebSocket): void {
		socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30_000 } }));
		socket.on("message", (raw) => {
			const payload = JSON.parse(String(raw)) as { op: number; d: { token?: string } };
			if (payload.op === 1) return socket.send(JSON.stringify({ op: 11 }));
			if (payload.op !== 2 && payload.op !== 6) return;
			const other = this.#options.others?.find((each) => each.token === payload.d.token);
			if (payload.d.token !== this.#options.token && other === undefined)
				return socket.close(4004, "Authentication failed.");
			if (this.refuseIntents) return socket.close(4014, "Disallowed intent(s).");
			this.#sockets.add(socket);
			socket.on("close", () => this.#sockets.delete(socket));
			const send = (type: string, data: unknown) =>
				socket.send(JSON.stringify({ op: 0, s: ++this.#seq, t: type, d: data }));
			send("READY", {
				session_id: "fake-session",
				resume_gateway_url: this.gateway,
				user: {
					id: other?.application ?? FAKE_APPLICATION,
					username: "pibot",
					global_name: other?.name ?? "Pi Bot",
					bot: true,
				},
				application: { id: other?.application ?? FAKE_APPLICATION, flags: 0 },
			});
			if (this.#joined && (other === undefined || other.joined === true)) send("GUILD_CREATE", this.#guildCreate());
			this.#readied = Promise.resolve();
			for (const resolve of this.#readyWaiters.splice(0)) resolve();
		});
	}

	async #rest(request: IncomingMessage, response: ServerResponse): Promise<void> {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk as Buffer);
		const raw = Buffer.concat(chunks);
		const type = request.headers["content-type"] ?? "";
		// A file's post is multipart: its message in `payload_json`, its file in `files[0]`.
		const form = type.startsWith("multipart/")
			? await new Response(raw, { headers: { "content-type": type } }).formData()
			: undefined;
		const filePart = form?.get("files[0]");
		const file =
			filePart instanceof Blob
				? { name: (filePart as File).name, bytes: new Uint8Array(await filePart.arrayBuffer()) }
				: undefined;
		const body =
			form !== undefined
				? JSON.parse(String(form.get("payload_json")))
				: chunks.length === 0
					? undefined
					: JSON.parse(raw.toString("utf8"));
		const json = (status: number, value: unknown) => {
			response.writeHead(status, { "content-type": "application/json" });
			response.end(JSON.stringify(value));
		};
		// Attachments are the CDN's: no token.
		const url = new URL(request.url ?? "/", "http://fake");
		if (url.pathname.startsWith("/files/")) {
			const bytes = this.#files.get(decodeURIComponent(url.pathname.slice("/files/".length)));
			if (bytes === undefined) return json(404, { message: "Unknown file" });
			response.writeHead(200, { "content-length": String(bytes.length) });
			response.end(bytes);
			return;
		}
		const tokens = [this.#options.token, ...(this.#options.others ?? []).map((each) => each.token)];
		if (!tokens.some((token) => request.headers.authorization === `Bot ${token}`))
			return json(401, { message: "401: Unauthorized" });
		const match = /^\/api\/v10\/channels\/([0-9]+)(\/messages|\/typing)?$/.exec(url.pathname);
		if (match === null) return json(404, { message: "Unknown route" });
		const [, channel, what] = match;
		if (what === undefined && request.method === "GET") {
			const known = [...this.#options.channels, ...(this.#options.more ?? [])].find((each) => each.id === channel);
			if (known === undefined) return json(404, { message: "Unknown Channel" });
			return json(200, { ...known, guild_id: this.#options.guild.id });
		}
		if (what === "/typing") {
			this.typing.push(channel!);
			response.writeHead(204).end();
			return;
		}
		if (what === "/messages" && request.method === "GET") {
			const before = BigInt(url.searchParams.get("before") ?? String(this.#lastId + 1n));
			const limit = Number(url.searchParams.get("limit") ?? "50");
			const older = (this.#history.get(channel!) ?? []).filter((each) => BigInt(each.id) < before);
			return json(200, older.reverse().slice(0, limit));
		}
		if (what === "/messages" && request.method === "POST") {
			const { content, message_reference } = body as { content: string; message_reference?: { message_id: string } };
			this.posted.push({
				channel: channel!,
				content,
				...(message_reference === undefined ? {} : { replyTo: message_reference.message_id }),
				...(file === undefined ? {} : { file }),
			});
			// The bot's answer is a message of the channel too.
			const id = this.#nextId();
			this.#keep({
				id,
				channel_id: channel!,
				type: 0,
				content,
				author: { id: FAKE_APPLICATION, username: "pibot", global_name: "Pi Bot", bot: true },
			} as { id: string; channel_id: string });
			json(200, { id });
			for (const check of [...this.#waiters]) check();
			return;
		}
		json(405, { message: "405: Method Not Allowed" });
	}
}
