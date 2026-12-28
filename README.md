# AI Mission Control

A star map of your Claude agents. Each one is a world orbiting a black hole: see who is working, fly to one, and prompt it.

## Run it

```
npm install
npm start
```

`npm run shortcut` puts an icon on the desktop. `npm run demo` opens it with fake agents, which never talk to Claude.

The first time, press **Sign in to Claude**. Agents count towards the same limits as Claude Code on your plan.

## How it works

- Each agent is its own Claude Code chat in its own folder. New folders go in `Documents/AI Mission Control`.
- **New agent** only asks for settings, then opens an empty chat. Leave the name blank and your first message names the agent and its new folder.
- Agents ask before they change files or run commands, unless you switch that agent to "Edit files freely".
- Pick the Claude model and effort per chat, when you launch it or later under the message box.
- Closing the window while agents are working keeps them running in the tray.
- Chats are saved in `%APPDATA%/AI Mission Control` and carry on after a restart.
- **Delete chat** moves the chat, Claude's memory of it and the folder the app made to the Recycle Bin. A folder you chose yourself is never deleted.

## Dictation

Press the microphone (or Ctrl+D in a message box), speak, and press it again. Esc throws it away. Nothing is sent until you send it.

The first time it downloads a speech model once, about 410 MB (`whisper-small.en` from Hugging Face). After that it runs on your PC and your voice stays there. English only.

## Music

It loops in the background. Mute it or turn it down in the bottom left. It goes quiet while you dictate.

The note button switches to a song from your PC (MP3, M4A, AAC, FLAC, WAV, OGG or Opus). The song stays where it is on disk.

The built-in piece, “Event Horizon”, is written in code: change `tools/music-score.js` and run `npx electron tools/music.mjs`.

There is no build step. Change a file, press F5 for the page (or reopen the app for `src/main`), and see it. F12 opens developer tools.

`npm test` runs the engine tests. [docs/CONTRACT.md](docs/CONTRACT.md) explains how the parts fit together.
