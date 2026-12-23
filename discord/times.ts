// Where a read of Discord starts or ends, as an agent writes it: a message's id, a time with its zone (a date or one
// without a zone is UTC), or how long ago (`90m`, `12h`, `2d`, `1w`). Discord's ids grow with time, so every bound is an
// id. Plain code: no host's API.

import { snowflakeAt } from "./inbound.ts";

/** How a bound is written, as a tool's description and a refusal say it. */
export const BOUND_FORMS =
	'a time ("2026-12-20T09:00:00+01:00"; a date, or a time without a zone, is UTC), how long ago ("90m", "12h", "2d", ' +
	'"1w") or a message\'s id';

/** The milliseconds of each unit of "how long ago". */
const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 } as const;

/** Discord's first millisecond: no id is of an earlier time. */
const DISCORD_EPOCH = 1_420_070_400_000;

/**
 * The id `value` stands for at `now`: a message's own (`message`), or the first one of a time's millisecond (`time`);
 * `undefined` for anything else.
 */
export function boundOf(
	value: string,
	now: number,
): { readonly kind: "message" | "time"; readonly id: string } | undefined {
	const text = value.trim();
	if (/^[0-9]{17,20}$/.test(text)) return { kind: "message", id: text };
	const ms = msOf(text, now);
	return ms === undefined ? undefined : { kind: "time", id: snowflakeAt(Math.max(ms, DISCORD_EPOCH)) };
}

/** The time `text` names at `now`; `undefined` for none. */
function msOf(text: string, now: number): number | undefined {
	const ago = /^([0-9]{1,5}) ?([mhdw])$/.exec(text);
	// Cast: the pattern's second group is one of the units.
	if (ago !== null) return now - Number(ago[1]) * UNITS[ago[2] as keyof typeof UNITS];
	const iso =
		/^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:?[0-9]{2})?)?$/i.exec(text);
	if (iso === null) return undefined;
	const ms = Date.parse(iso[1] !== undefined && iso[4] === undefined ? `${text}Z` : text);
	return Number.isNaN(ms) ? undefined : ms;
}

/** When the message (or channel) with id `id` was made, as an ISO time in UTC. */
export function timeOf(id: string): string {
	return new Date(Number(BigInt(id) >> 22n) + DISCORD_EPOCH).toISOString();
}
