## [0.2.0]

### Added

- The Discord connector, a second kind of thing: with a bot's token, the agents at and below its place list servers,
  channels and threads, search a server, read channels, threads and forum posts, and post as the bot once a person
  confirmed the exact text (Post, Edit, Decline). It works without a Discord bot thing and beside one with the same
  token: it makes requests only when an agent (or its Settings) asks. Its Settings walk through making the bot, show its
  servers and the invite link, to open or to copy for a server's admin, and replace the token.
- An answer of exactly `NO_REPLY` (or an empty one) posts nothing and stops "typing…"; the agents are told to give it
  when there is nothing worth posting (a scheduled check with nothing new).
- The bot answers in a new thread on the message that mentioned it when the question is long and involved, the answer
  long or technical, or somebody asks for a thread; short exchanges stay in the channel. Follow-ups in the thread go to
  its own subagent. The bot's invite link asks for Create Public Threads too: a bot already in a server needs it there
  (README, "Set up the Discord bot"), else it answers in the channel and says why. The connector's link stays as it was.
- Discord bot tools: the agents' `send_file` comes from a set, as Pi Roam's own tools do. A place switches it off or takes
  it out (Settings → Things → Agent tools). A new bot brings its place a set of its own, so it works in a closed place
  too.

### Changed

- Needs Pi Roam 1.11 or newer.
- The tool's name stays. A bot already there in a closed place (Inherit things off) sends no files
  until somebody makes Discord bot tools in that place or lets Global's in; it answers as before.
- An agent disables, moves or deletes a bot or a connector only as Admin. People notice nothing.
- The bridged agents are told of `send_file` only while they have it.
- A bot keeps the sessions of each Discord server in a project of its own, made below the bot's place when the server's
  first channel is switched on, with an Agent to agent thing of its own: agents of one server's channels can message
  each other, never those of another server or of the rest of Pi. Sessions made before stay where they are.

### Fixed

- Discord bot tools no longer write a line into the Pi's log for each session on Pi Roam 1.11 and 1.12.
- A thread started on a message that didn't mention the bot: its subagent now gets that message with the first mention.

## [0.1.0]

### Added

- The Discord bot kind: a token kept in Pi's vault, a switch, and the channels it bridges.
- Each channel switched on gets a session of its own in the bot's workspace; its main agent's answers are posted back.
- Each thread of such a channel gets a subagent of that session (started by the main agent at the bridge's request).
