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

1. In the [Discord Developer Portal](https://discord.com/developers/applications): **New Application**, then **Bot**:
   **Reset Token** and copy it; under **Privileged Gateway Intents** switch on **Message Content Intent**.
2. Invite the bot to your server: **OAuth2 → URL Generator**, scope `bot`, permissions View Channels, Send Messages,
   Send Messages in Threads, Read Message History; or open
   `https://discord.com/oauth2/authorize?client_id=<application id>&scope=bot&permissions=274877975552`.
3. In Pi, in the place the channels' sessions should live (a project: its folder and session defaults are theirs),
   **+ New → Discord bot**. You need to be an Admin there.
4. Open the bot's **Settings**, paste the token into **Bot token** and press **Save token**. The status line turns to
   "Connected as …" and the bot's channels show under **Channels**.
5. Switch on the channels to bridge.

## How it works

- **Which channels:** only those switched on in the bot's Settings (text, announcement and forum channels of the
  servers the bot is in). Nothing is bridged until you switch a channel on.
- **Where the sessions live:** in the workspace the bot was made in, made for the person who made the bot (Admin of
  them), named `#<channel>`. A channel's session is made at its first message after you switched it on; if you archive
  or remove it, the channel's next message starts a new one.
- **Channel messages** reach the session's main agent as the Discord plugin's input (a plugin's input, speaking for no
  person), sent under the writer's name (`Ann (Discord)`), its text starting with their name (`Ann: …`); mentions are
  written as names, attachments as their addresses. Bots' messages (the bridge's own too) are ignored. A message
  written while the agent works reaches it at its next step.
- **Answers:** the final answer of each run of the main agent is posted to the channel (split into Discord's 2000
  characters, code blocks kept whole per message, pinging nobody), while "typing…" shows as it works. A run that only
  answered people writing in the session in Pi stays in Pi; a run a subagent's report or another agent started is
  posted too.
- **Threads:** at a thread's first message the bridge asks the channel's main agent (as "Discord bridge") to start a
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
