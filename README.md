# Event Horizon

A star map of your Claude agents. Each one is a world orbiting a black hole: see who is working, fly to one, and prompt it.

## Run it

```
npm install
npm start
```

`npm run shortcut` puts an icon on the desktop. `npm run demo` opens it with fake agents, which never talk to Claude.

The first time, press **Sign in to Claude**. Agents count towards the same limits as Claude Code on your plan.

## How it works

- Each agent is its own Claude Code chat in its own folder. New folders go in `Documents/Event Horizon`.
- Agents ask before they change files or run commands, unless you switch that agent to "Edit files freely".
- Closing the window while agents are working keeps them running in the tray.
- Chats are saved in `%APPDATA%/Event Horizon` and carry on after a restart.

There is no build step. Change a file, press F5 for the page (or reopen the app for `src/main`), and see it. F12 opens developer tools.

`npm test` runs the engine tests. [docs/CONTRACT.md](docs/CONTRACT.md) explains how the parts fit together.
