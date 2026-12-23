// A Discord channel's id, which both kinds name channels by. Data only: every facet imports it.

import { type Brand, str } from "@earendil-works/pi-roam/v1";

/** A Discord channel's id (a snowflake, as Discord writes it): a text channel, a forum or a thread. */
export type ChannelId = Brand<string, "badlogic.discord.channel">;

/** A Discord channel's id as a schema (see `ChannelId`). */
export const ChannelId = str<ChannelId>({ min: 1, max: 32, pattern: "^[0-9]+$" });
