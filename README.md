# Discord

A Discord bot bridged into Pi: each channel you switch on gets a session of its own, whose main agent answers the
channel; each thread in such a channel gets a subagent of that session, which answers the thread.

## What it adds

- **Discord bot** (thing kind `badlogic.discord.bot`, configuration): one Discord bot. Its Settings face holds its
  token (kept in Pi's vault, never shown again), its switch, and the channels it sees, each with a switch and, once it
  has one, a link to its session. Its status line says whether it is connected (as which Discord user), needs a token,
  or why Discord refused it.
- No agent tools: the agents talk to Discord through their answers.

## Set it up

In Pi, in the place the channels' sessions should live (a project: its folder and session defaults are theirs),
**+ New → Discord bot** (you need to be an Admin there), then open its **Settings**. The top of the page always shows
the next step, with its button:

1. **Set up your Discord bot:** the Discord Developer Portal (New Application, then Bot: Reset Token, copy it, switch on
   Message Content Intent), and the field to paste the token and save it.
2. **One more switch in Discord** (when Message Content Intent is off): a button to the bot's page in Discord. The bot
   connects by itself once it is on (it tries again from 5 s, up to every minute).
3. **Add the bot to a Discord server:** the invite button (the bot's application id filled in, the permissions View
   Channels, Send Messages, Send Messages in Threads, Read Message History: `274877975552`). Pick a server where you have
   Manage Server and press Authorize; its channels show up in Pi within seconds.
4. **Switch on the channels the bot should answer in**, each with its server; then **All set**.

The status line under the bot's name says how it stands ("Connected as Pi Bot · in 1 server"), a failure with a link
to fix it in Discord.

## How it works

- **Which channels:** only those switched on in the bot's Settings (text, announcement and forum channels of the
  servers the bot is in). Nothing is bridged until you switch a channel on.
- **Where the sessions live:** in the workspace the bot was made in, made for the person who made the bot (Admin of
  them), named `#<channel>`. A channel's session is made at its first message after you switched it on; if you archive
  or remove it, the channel's next message starts a new one.
- **When it answers:** only when someone mentions the bot (its user, or the role Discord made for it). Other messages
  start nothing and are never sent one by one. The mention sends one input to the channel's session: everything written
  there since the bot was last mentioned (since the channel was switched on, the first time), oldest first, one
  `Name (<@id>): text` paragraph each (other bots marked `bot`), the bot's own messages and its mention left out,
  attachments as their addresses, at most the newest 200 under a header saying so. It is the Discord plugin's input
  (a plugin's input, speaking for no person), sent under the mentioner's name (`Ann (Discord)`). A mention while the
  agent works reaches it at its next step; mentions in one channel are taken one at a time.
- **Answers:** the final answer of each run of the main agent is posted to the channel (split into Discord's 2000
  characters, code blocks kept whole per message, pinging nobody), while "typing…" shows as it works. A run that only
  answered people writing in the session in Pi stays in Pi; a run a subagent's report or another agent started is
  posted too.
- **Threads:** the same, with the thread's history (from its start, the first time). At a thread's first mention the bridge asks the channel's main agent (as "Discord bridge") to start a
  subagent named `discord-<thread id>`, then sends it the thread's messages; its answers go to the thread. The main
  agent's own answer to that request ("ok") and the subagent's first one ("ready") stay in Pi. A Pi Roam plugin's
  server code can't start a subagent itself (the subagent tools are the agents' own), hence the request.

## Configuration

Discord's addresses are its own (`wss://gateway.discord.gg`, `https://discord.com/api/v10`) unless the server's
environment names others in `PI_DISCORD_GATEWAY_URL` and `PI_DISCORD_API_URL` (the tests' stand-in).

## Limits

- Answers are posted when a run ends, not streamed; files the agent makes are not uploaded.
- Direct messages, reactions, edits and deletions of Discord messages are not bridged.
- While a thread's subagent is being started, its messages wait in the server's memory: a restart then loses them.

## Develop

Until `@earendil-works/pi-roam` is on npm, `package.json` takes it, and its workspace packages as `overrides`, from a
local release (`npm run release:roam:local` in a Pi Roam checkout, writing-plugins.md step 10); point those paths at
yours, or at the published version once there is one.

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test            # unit tests and the end-to-end test on a stand-in Discord (test/fake-discord.ts)
npm run test:page
```
