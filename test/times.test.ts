// A read's or search's bounds as an agent writes them: a message's id, a time with or without a zone (then UTC), how
// long ago; anything else is none. And an id's time.

import assert from "node:assert/strict";
import { it } from "node:test";
import { snowflakeAt } from "../discord/inbound.ts";
import { boundOf, timeOf } from "../discord/times.ts";

const NOW = Date.parse("2026-12-20T12:00:00Z");
/** The time bound `value` stands for. */
const at = (value: string) => {
	const bound = boundOf(value, NOW);
	return bound?.kind === "time" ? timeOf(bound.id) : bound;
};

it("reads times, UTC without a zone", () => {
	assert.equal(at("2026-12-19"), "2026-12-19T00:00:00.000Z");
	assert.equal(at("2026-12-19T09:30"), "2026-12-19T09:30:00.000Z");
	assert.equal(at("2026-12-19T09:30:00+01:00"), "2026-12-19T08:30:00.000Z");
	assert.equal(at("2026-12-19T09:30:15.5Z"), "2026-12-19T09:30:15.500Z");
	// Before Discord: its first moment.
	assert.equal(at("2001-01-01"), "2015-01-01T00:00:00.000Z");
});

it("reads how long ago", () => {
	assert.equal(at("90m"), "2026-12-20T10:30:00.000Z");
	assert.equal(at("1d"), "2026-12-19T12:00:00.000Z");
	assert.equal(at("2w"), "2026-12-06T12:00:00.000Z");
});

it("takes a message's id as it is", () => {
	const id = snowflakeAt(NOW);
	assert.deepEqual(boundOf(id, NOW), { kind: "message", id });
	assert.equal(timeOf(id), "2026-12-20T12:00:00.000Z");
});

it("reads nothing else", () => {
	for (const value of ["yesterday", "", "12", "2026-13-40", "1y", "Dec 19", "2026-12-19T"])
		assert.equal(boundOf(value, NOW), undefined, value);
});
