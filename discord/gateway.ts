// One bot's connection to Discord's gateway (API v10, JSON): hello, identify, heartbeats, resume after a drop, a new
// session when Discord says the old one is gone, and a reconnect with a growing pause. Intents Discord doesn't allow
// yet (the Message Content intent off) are tried again from 5 s, doubling to a minute, so the bot connects once the
// person turns it on, the status saying it waits for them meanwhile; any other fault of ours (a bad token) ends it for
// good: a new token makes a new connection. What it reads goes to `dispatch` (the event's
// name and data, as Discord sends them); how it stands to `status`. Nothing of Pi Roam's: a socket and timers are
// handed in, so a test drives it with fakes.

/** The subset of the WHATWG `WebSocket` this uses (Node's global one, or a test's fake). */
export type GatewaySocket = {
	send(data: string): void;
	close(code?: number, reason?: string): void;
	addEventListener(type: "open", listener: () => void): void;
	addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
	addEventListener(type: "close", listener: (event: { readonly code: number; readonly reason: string }) => void): void;
	addEventListener(type: "error", listener: (event: unknown) => void): void;
};

/** Timers as the gateway uses them (the globals, or a test's). */
export type GatewayTimers = {
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
	setInterval(fn: () => void, ms: number): unknown;
	clearInterval(handle: unknown): void;
	random(): number;
};

/** How the connection stands: connecting (`detail`: why the last one dropped), ready as `user`, or failed for good. */
export type GatewayStatus =
	| { readonly kind: "connecting"; readonly detail: string }
	| { readonly kind: "ready"; readonly user: DiscordUser; readonly application: string | undefined }
	| { readonly kind: "failed"; readonly why: "token" | "intents" | "other"; readonly detail: string };

/** A Discord user as the gateway names one. */
export type DiscordUser = {
	readonly id: string;
	readonly username: string;
	readonly global_name?: string | null;
	readonly bot?: boolean;
};

/** What a gateway is made with. */
export type GatewayOptions = {
	readonly token: string;
	readonly intents: number;
	/** The gateway's address (`wss://gateway.discord.gg`), without query. */
	readonly url: string;
	readonly socket: (url: string) => GatewaySocket;
	readonly timers: GatewayTimers;
	readonly status: (status: GatewayStatus) => void;
	readonly dispatch: (type: string, data: unknown) => void;
};

/** The intents the bridge needs: servers and their channels, their messages, and the messages' text (privileged). */
export const INTENTS = (1 << 0) | (1 << 9) | (1 << 15);

/** Discord's gateway address. */
export const GATEWAY_URL = "wss://gateway.discord.gg";

/** The close codes after which reconnecting is pointless: our fault, Discord's words. */
const FATAL: Readonly<Record<number, "token" | "intents" | "other">> = {
	4004: "token",
	4010: "other",
	4011: "other",
	4012: "other",
	4013: "intents",
	4014: "intents",
};

/** The first pause before identifying again after Discord refused the intents (doubling to `BACKOFF_MAX_MS`). */
const INTENTS_RETRY_MS = 5_000;

/** Close codes after which the session can't be resumed: a new one is identified. */
const NO_RESUME = new Set([4007, 4009]);

/** The close code the gateway closes with to resume (anything but 1000 and 1001 keeps the session). */
const RESUME_CLOSE = 4000;

/** The longest pause between reconnects. */
const BACKOFF_MAX_MS = 60_000;

/** A gateway payload as Discord sends it. */
type Payload = { readonly op: number; readonly d: unknown; readonly s?: number | null; readonly t?: string | null };

/** One bot's gateway connection (see the file's head). */
export class Gateway {
	readonly #options: GatewayOptions;
	#socket: GatewaySocket | undefined;
	#heartbeat: unknown;
	#reconnect: unknown;
	#acked = true;
	#seq: number | null = null;
	#session: string | undefined;
	#resumeUrl: string | undefined;
	#attempts = 0;
	/** The tries since Discord last refused the intents (`INTENTS_RETRY_MS`, doubling). */
	#intentTries = 0;
	#stopped = false;

	constructor(options: GatewayOptions) {
		this.#options = options;
	}

	/** Connects (once; a stopped gateway stays stopped). */
	start(): void {
		if (this.#stopped || this.#socket !== undefined) return;
		this.#connect();
	}

	/** Disconnects for good. */
	stop(): void {
		this.#stopped = true;
		this.#options.timers.clearTimeout(this.#reconnect);
		this.#stopHeartbeat();
		const socket = this.#socket;
		this.#socket = undefined;
		socket?.close(1000, "stopped");
	}

	#connect(): void {
		const resuming = this.#session !== undefined && this.#resumeUrl !== undefined;
		const base = resuming ? this.#resumeUrl! : this.#options.url;
		const socket = this.#options.socket(`${base}/?v=10&encoding=json`);
		this.#socket = socket;
		this.#acked = true;
		socket.addEventListener("message", (event) => {
			if (this.#socket !== socket) return;
			this.#onPayload(socket, event.data);
		});
		socket.addEventListener("close", (event) => {
			if (this.#socket !== socket) return;
			this.#onClose(event.code, event.reason);
		});
		// An error is followed by its close, which decides.
		socket.addEventListener("error", () => {});
	}

	#onPayload(socket: GatewaySocket, data: unknown): void {
		let payload: Payload;
		try {
			// Trust boundary: Discord's JSON text, its shape checked where it is read.
			payload = JSON.parse(String(data)) as Payload;
		} catch {
			return;
		}
		if (typeof payload.s === "number") this.#seq = payload.s;
		switch (payload.op) {
			case 10: {
				const interval = (payload.d as { heartbeat_interval?: number } | null)?.heartbeat_interval ?? 41_250;
				this.#startHeartbeat(socket, interval);
				if (this.#session !== undefined)
					this.#send(socket, {
						op: 6,
						d: { token: this.#options.token, session_id: this.#session, seq: this.#seq },
					});
				else
					this.#send(socket, {
						op: 2,
						d: {
							token: this.#options.token,
							intents: this.#options.intents,
							properties: { os: "linux", browser: "pi-roam", device: "pi-roam" },
						},
					});
				return;
			}
			case 11:
				this.#acked = true;
				return;
			case 1:
				this.#send(socket, { op: 1, d: this.#seq });
				return;
			case 7:
				this.#drop(socket, "Discord asked to reconnect");
				return;
			case 9: {
				// Not resumable: a new session after a pause Discord asks for (1 to 5 s).
				if (payload.d !== true) {
					this.#session = undefined;
					this.#resumeUrl = undefined;
					this.#seq = null;
				}
				this.#stopHeartbeat();
				this.#socket = undefined;
				socket.close(RESUME_CLOSE, "invalid session");
				this.#schedule(1_000 + Math.floor(this.#options.timers.random() * 4_000), "invalid session");
				return;
			}
			case 0:
				this.#onDispatch(payload.t ?? "", payload.d);
				return;
		}
	}

	#onDispatch(type: string, data: unknown): void {
		if (type === "READY") {
			const ready = data as {
				session_id?: string;
				resume_gateway_url?: string;
				user?: DiscordUser;
				application?: { id?: string };
			};
			this.#session = ready.session_id;
			this.#resumeUrl = ready.resume_gateway_url;
			this.#attempts = 0;
			this.#intentTries = 0;
			if (ready.user !== undefined)
				this.#options.status({ kind: "ready", user: ready.user, application: ready.application?.id });
		} else if (type === "RESUMED") {
			this.#attempts = 0;
			this.#intentTries = 0;
		}
		this.#options.dispatch(type, data);
	}

	#onClose(code: number, reason: string): void {
		this.#stopHeartbeat();
		this.#socket = undefined;
		if (this.#stopped) return;
		const fatal = FATAL[code];
		if (fatal === "intents") {
			// The person turns the intent on in the Developer Portal: identify again now and then until Discord takes it,
			// the status saying what is missing meanwhile.
			this.#session = undefined;
			this.#resumeUrl = undefined;
			this.#seq = null;
			this.#options.status({ kind: "failed", why: fatal, detail: `${code} ${reason}`.trim() });
			const pause = Math.min(BACKOFF_MAX_MS, INTENTS_RETRY_MS * 2 ** this.#intentTries);
			this.#intentTries++;
			this.#schedule(pause, "", false);
			return;
		}
		if (fatal !== undefined) {
			this.#stopped = true;
			this.#options.status({ kind: "failed", why: fatal, detail: `${code} ${reason}`.trim() });
			return;
		}
		if (NO_RESUME.has(code)) {
			this.#session = undefined;
			this.#resumeUrl = undefined;
			this.#seq = null;
		}
		const pause = Math.min(BACKOFF_MAX_MS, 1_000 * 2 ** this.#attempts);
		this.#attempts++;
		this.#schedule(pause, `${code} ${reason}`.trim());
	}

	/** Closes `socket` to resume on a new one at once. */
	#drop(socket: GatewaySocket, why: string): void {
		this.#stopHeartbeat();
		this.#socket = undefined;
		socket.close(RESUME_CLOSE, why);
		this.#schedule(0, why);
	}

	/** Connects again after `ms`, saying it connects (`announce`) or leaving the status as it is. */
	#schedule(ms: number, why: string, announce = true): void {
		if (this.#stopped) return;
		if (announce) this.#options.status({ kind: "connecting", detail: why });
		this.#options.timers.clearTimeout(this.#reconnect);
		this.#reconnect = this.#options.timers.setTimeout(() => {
			this.#reconnect = undefined;
			if (!this.#stopped && this.#socket === undefined) this.#connect();
		}, ms);
	}

	#startHeartbeat(socket: GatewaySocket, interval: number): void {
		this.#stopHeartbeat();
		const beat = () => {
			// No acknowledgement since the last beat: the link is dead, resume on a new one.
			if (!this.#acked) return this.#drop(socket, "no heartbeat acknowledged");
			this.#acked = false;
			this.#send(socket, { op: 1, d: this.#seq });
		};
		// The first beat after a random part of the interval, as Discord asks, then every interval.
		this.#heartbeat = this.#options.timers.setTimeout(
			() => {
				beat();
				if (this.#socket === socket) this.#heartbeat = this.#options.timers.setInterval(beat, interval);
			},
			Math.floor(interval * this.#options.timers.random()),
		);
	}

	#stopHeartbeat(): void {
		this.#options.timers.clearTimeout(this.#heartbeat);
		this.#options.timers.clearInterval(this.#heartbeat);
		this.#heartbeat = undefined;
	}

	#send(socket: GatewaySocket, payload: { readonly op: number; readonly d: unknown }): void {
		try {
			socket.send(JSON.stringify(payload));
		} catch {
			// A socket closing under the send: its close decides.
		}
	}
}

/** The process's timers (the globals). */
export const GLOBAL_TIMERS: GatewayTimers = {
	setTimeout: (fn, ms) => setTimeout(fn, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout> | undefined),
	setInterval: (fn, ms) => setInterval(fn, ms),
	clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval> | undefined),
	random: () => Math.random(),
};
