// The gateway connection on a fake socket and hand-run timers: hello then identify with the intents, heartbeats with
// the last sequence, ready names the user, a drop resumes the session at Discord's resume address, a missed heartbeat
// acknowledgement drops a dead link, an invalid session identifies anew, a refused token or intents end it for good,
// and a stop closes it and connects no more.

import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";
import { Gateway, type GatewaySocket, type GatewayStatus, type GatewayTimers, INTENTS } from "../discord/gateway.ts";

/** A socket the test plays Discord on. */
class FakeSocket implements GatewaySocket {
	readonly url: string;
	readonly sent: { op: number; d: unknown }[] = [];
	closed: number | undefined;
	readonly #listeners = new Map<string, ((event: never) => void)[]>();

	constructor(url: string) {
		this.url = url;
	}

	send(data: string): void {
		this.sent.push(JSON.parse(data));
	}

	close(code?: number): void {
		this.closed = code ?? 1000;
	}

	addEventListener(type: string, listener: (event: never) => void): void {
		this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
	}

	/** Discord sends `payload`. */
	receive(payload: unknown): void {
		for (const listener of this.#listeners.get("message") ?? []) listener({ data: JSON.stringify(payload) } as never);
	}

	/** Discord closes with `code`. */
	drop(code: number, reason = ""): void {
		for (const listener of this.#listeners.get("close") ?? []) listener({ code, reason } as never);
	}
}

/** Timers the test runs by hand: each pending one by kind. */
class Timers implements GatewayTimers {
	readonly timeouts = new Map<number, { fn: () => void; ms: number }>();
	readonly intervals = new Map<number, { fn: () => void; ms: number }>();
	#next = 1;

	setTimeout(fn: () => void, ms: number): unknown {
		const id = this.#next++;
		this.timeouts.set(id, { fn, ms });
		return id;
	}

	clearTimeout(handle: unknown): void {
		this.timeouts.delete(handle as number);
		this.intervals.delete(handle as number);
	}

	setInterval(fn: () => void, ms: number): unknown {
		const id = this.#next++;
		this.intervals.set(id, { fn, ms });
		return id;
	}

	clearInterval(handle: unknown): void {
		this.clearTimeout(handle);
	}

	random(): number {
		return 0.5;
	}

	/** Runs every pending timeout once (those they set stay pending). */
	runTimeouts(): void {
		const due = [...this.timeouts];
		for (const [id, { fn }] of due) {
			this.timeouts.delete(id);
			fn();
		}
	}

	/** Runs every interval once. */
	runIntervals(): void {
		for (const { fn } of [...this.intervals.values()]) fn();
	}
}

let sockets: FakeSocket[];
let timers: Timers;
let statuses: GatewayStatus[];
let events: { type: string; data: unknown }[];
let gateway: Gateway;

beforeEach(() => {
	sockets = [];
	timers = new Timers();
	statuses = [];
	events = [];
	gateway = new Gateway({
		token: "t0k3n",
		intents: INTENTS,
		url: "wss://gateway.test",
		socket: (url) => {
			const socket = new FakeSocket(url);
			sockets.push(socket);
			return socket;
		},
		timers,
		status: (status) => statuses.push(status),
		dispatch: (type, data) => events.push({ type, data }),
	});
	gateway.start();
});

/** The socket now. */
const socket = () => sockets.at(-1)!;

/** Hello and ready on the socket now, as Discord sends them. */
function ready(): void {
	socket().receive({ op: 10, d: { heartbeat_interval: 40_000 } });
	socket().receive({
		op: 0,
		s: 1,
		t: "READY",
		d: {
			session_id: "s1",
			resume_gateway_url: "wss://resume.test",
			user: { id: "9", username: "pibot" },
			application: { id: "9", flags: 0 },
		},
	});
}

it("identifies with its token and intents after hello, and says ready as its user and application", () => {
	assert.equal(socket().url, "wss://gateway.test/?v=10&encoding=json");
	ready();
	assert.deepEqual(socket().sent[0], {
		op: 2,
		d: { token: "t0k3n", intents: INTENTS, properties: { os: "linux", browser: "pi-roam", device: "pi-roam" } },
	});
	assert.deepEqual(statuses.at(-1), { kind: "ready", user: { id: "9", username: "pibot" }, application: "9" });
	assert.equal(events[0]?.type, "READY");
});

it("hands every dispatch on and beats with the last sequence", () => {
	ready();
	socket().receive({ op: 0, s: 7, t: "MESSAGE_CREATE", d: { id: "m1" } });
	assert.deepEqual(events.at(-1), { type: "MESSAGE_CREATE", data: { id: "m1" } });
	timers.runTimeouts();
	assert.deepEqual(socket().sent.at(-1), { op: 1, d: 7 });
});

it("resumes its session at the resume address after a drop", () => {
	ready();
	socket().drop(1006);
	assert.equal(statuses.at(-1)?.kind, "connecting");
	timers.runTimeouts();
	assert.equal(sockets.length, 2);
	assert.equal(socket().url, "wss://resume.test/?v=10&encoding=json");
	socket().receive({ op: 10, d: { heartbeat_interval: 40_000 } });
	assert.deepEqual(socket().sent[0], { op: 6, d: { token: "t0k3n", session_id: "s1", seq: 1 } });
});

it("drops a link whose heartbeat went unacknowledged, and resumes", () => {
	ready();
	timers.runTimeouts(); // the first beat
	const first = socket();
	timers.runIntervals(); // the next, with no acknowledgement between
	assert.equal(first.closed, 4000);
	timers.runTimeouts();
	assert.notEqual(socket(), first);
});

it("keeps a link whose heartbeats are acknowledged", () => {
	ready();
	timers.runTimeouts();
	socket().receive({ op: 11 });
	timers.runIntervals();
	assert.equal(socket().closed, undefined);
	assert.equal(sockets.length, 1);
});

it("identifies anew after an invalid session it can't resume", () => {
	ready();
	socket().receive({ op: 9, d: false });
	timers.runTimeouts();
	socket().receive({ op: 10, d: { heartbeat_interval: 40_000 } });
	assert.equal(socket().url, "wss://gateway.test/?v=10&encoding=json");
	assert.equal(socket().sent[0]?.op, 2);
});

it("fails for good on a refused token or intents, and connects no more", () => {
	socket().drop(4004, "Authentication failed.");
	assert.deepEqual(statuses.at(-1), { kind: "failed", why: "token", detail: "4004 Authentication failed." });
	timers.runTimeouts();
	assert.equal(sockets.length, 1);
});

it("waits for the intents: says so, and identifies anew from 5 s on, doubling, until Discord takes them", () => {
	socket().drop(4014, "Disallowed intent(s).");
	assert.deepEqual(statuses.at(-1), { kind: "failed", why: "intents", detail: "4014 Disallowed intent(s)." });
	assert.deepEqual(
		[...timers.timeouts.values()].map(({ ms }) => ms),
		[5_000],
	);
	timers.runTimeouts();
	assert.equal(sockets.length, 2);
	// The status still says what is missing: no "connecting" between tries.
	assert.equal(statuses.at(-1)?.kind, "failed");
	socket().drop(4014, "Disallowed intent(s).");
	assert.deepEqual(
		[...timers.timeouts.values()].map(({ ms }) => ms),
		[10_000],
	);
	timers.runTimeouts();
	// Turned on: Discord takes the identify, and the bot is ready.
	ready();
	assert.equal(socket().sent[0]?.op, 2);
	assert.equal(statuses.at(-1)?.kind, "ready");
});

it("closes on stop and connects no more", () => {
	ready();
	gateway.stop();
	assert.equal(sockets[0]!.closed, 1000);
	timers.runTimeouts();
	timers.runIntervals();
	assert.equal(sockets.length, 1);
});
