## [Unreleased]

### Added

- An answer of exactly `NO_REPLY` (or an empty one) posts nothing and stops "typing…"; the agents are told to give it
  when there is nothing worth posting (a scheduled check with nothing new).

## [0.1.0]

### Added

- The Discord bot kind: a token kept in Pi's vault, a switch, and the channels it bridges.
- Each channel switched on gets a session of its own in the bot's workspace; its main agent's answers are posted back.
- Each thread of such a channel gets a subagent of that session (started by the main agent at the bridge's request).
