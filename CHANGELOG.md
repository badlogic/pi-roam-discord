## [Unreleased]

### Added

- The Discord connector, a second kind of thing: with a bot's token, the agents at and below its place list servers,
  channels and threads, search a server, read channels, threads and forum posts, and post as the bot once a person
  confirmed the exact text (Post, Edit, Decline). It works without a Discord bot thing and beside one with the same
  token: it makes requests only when an agent (or its Settings) asks. Its Settings walk through making the bot, show its
  servers and the invite link, to open or to copy for a server's admin, and replace the token.
- An answer of exactly `NO_REPLY` (or an empty one) posts nothing and stops "typing…"; the agents are told to give it
  when there is nothing worth posting (a scheduled check with nothing new).

## [0.1.0]

### Added

- The Discord bot kind: a token kept in Pi's vault, a switch, and the channels it bridges.
- Each channel switched on gets a session of its own in the bot's workspace; its main agent's answers are posted back.
- Each thread of such a channel gets a subagent of that session (started by the main agent at the bridge's request).
