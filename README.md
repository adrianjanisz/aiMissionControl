# AI Mission Control

A star map of your Claude agents. Each one is a world orbiting a black hole: see who is working, fly to one, and prompt it.

![The map: planets around a black hole, one for each Claude agent, with labels that say what it is doing](docs/map.jpg)

Click a planet to open its chat:

![An open chat next to its planet, with the conversation, two helpers at work and the message box](docs/chat.jpg)

The pictures show the demo, with made-up agents.

## Run it

It is made for Windows, and has only been tested on Windows 10. You need [Node.js](https://nodejs.org) 22.12 or newer, and a Claude plan that includes Claude Code. The demo needs no plan.

```
git clone https://github.com/adrianjanisz/aiMissionControl.git
cd aiMissionControl
npm install
npm start
```

`npm run shortcut` puts an icon on the desktop. `npm run demo` opens it with fake agents, which never talk to Claude.

The first time, press **Sign in to Claude**. Agents count towards the same limits as Claude Code on your plan.

## How it works

- Chats that work in the same folder share a place in space: the oldest in the middle, the others circling it.
- A quiet chat says when it was last used, by you or by Claude, here or in the Claude app.
- A moon is a helper at work for that agent, or a command it left running: that one draws a dashed line. Point at a moon to see what it is doing, click it to see more.
- Each agent is its own Claude Code chat in its own folder. New folders go in `Documents/AI Mission Control`.
- **New agent** only asks for settings, then opens an empty chat. Leave the name blank and your first message names the agent and its new folder.
- Permissions are the same as in the Claude app. **Auto** runs what it judges lower-risk and rarely asks, **Manual** asks before edits and most commands, **Accept edits** changes files without asking, and **Plan** makes a plan first. Some older models do not have Auto.
- When a plan is ready you read it, then start it or say what should change. It goes on with the permissions the chat had before Plan, or with **Auto** if it began there. You can pick others right there.
- Pick the Claude model and effort per chat, when you launch it or later under the message box. Effort starts at medium.
- Steps that edit a file say how many lines came and went. Open them to see which.
- **Ctrl+K** finds a chat: type a few letters of its name or folder, then Enter goes there. The magnifier in the title bar does the same. Hidden chats are at the end of the list, and choosing one brings it back.
- **Ctrl+F** searches the open chat: what you wrote, what Claude wrote, and the steps it took with their output. Enter goes to the next place, Shift+Enter to the one before.
- Closing the window while agents are working keeps them running in the tray. That includes helpers and commands Claude left running in the background: the chat stays open until they are done, and then Claude tells you how it went.
- While an agent works you see for how long, and how long it has been at the same thing. When there is no connection or Claude is busy, it says so and keeps trying for a few minutes.
- The ring next to the model shows how full Claude's memory of the chat is. When it is full, Claude shortens the older part to a summary. Send `/compact` to do that at a moment of your choosing.
- **Stop** ends what Claude is doing right now. What runs in the background goes on.
- Helpers and background commands are listed above the message box. Click one to see what it has done so far, or stop just that one.
- While you do something else, a notification tells you when an agent has finished or needs you. Click it to open that chat. Several come one after the other.
- If the window ever crashes it comes back by itself, with the same chat open. The agents keep working.
- The map rests while you use other apps, such as a game: it moves less smoothly then, and leaves more of the graphics card to them. It is smooth again as soon as you come back. The moon at the bottom left turns that off.
- The window opens where you left it, on the same monitor and at the same size.
- Right-click a text field for Cut, Copy, Paste and spelling suggestions, or a link to copy its address.
- Point at a reply and press **Copy** below it to copy all of it, the way Claude wrote it.
- Ctrl+plus and Ctrl+minus make the text and controls larger or smaller, and so does Ctrl with the mouse wheel over a chat. Ctrl+0 goes back to 100%.
- Chats are saved in `%APPDATA%/AI Mission Control` and carry on after a restart. So does a message you have not sent yet.
- **Hide from map** only takes a chat off the map. Bring it back under "hidden" in the title bar.
- **Delete chat** moves the chat, Claude's memory of it and the folder the app made to the Recycle Bin. A folder you chose yourself is never deleted.

## Go back to an earlier message

Point at one of your own messages and press the arrow next to it (Tab gets there too). Claude forgets that message and everything after it, and the message goes back into the message box, so you can change it and send it again.

- It first shows which files would go back to how they were, and asks. Untick the box to leave the files alone.
- Only files Claude edited itself can be undone. What commands or helpers changed stays, and so do files from before this version of the app.
- Your own changes in those files are undone too, so the app keeps a copy of them first. **Put the files back** in the chat brings everything back. The copies stay in `%APPDATA%/AI Mission Control/undone` for 30 days, or until you delete the chat.
- There is no arrow while Claude is at work, on messages from before Claude shortened the chat, and on ones it read in the middle of a step.
- For a chat that is also in the Claude app, the app still shows everything until you send your next message here. If the chat is open there, or was in the last half hour, the two go separate ways: the Claude app keeps the old chat, and **Open in Claude** brings the new one over as well. The same goes for going back to its very first message.

## Pictures and files

Paste a screenshot into the message box (Ctrl+V), drop files or folders on the chat, or press the paper clip. Everything works: PDF, Word, text, code, archives. Up to 20 pictures and 20 other files in one message.

- Pictures are PNG, JPEG, GIF or WebP. Large ones are made smaller first, to what Claude can see.
- Other files stay where they are, and Claude reads them there. It does not ask first, because you handed them over. It still asks before it changes them.
- Click the name of a file in the conversation to open it. Code opens in VS Code when you have it, else in Notepad. Programs and scripts are never run: you see them in their folder, or as text. Right-click a name to copy its path.

The chat shows the pictures you sent and the ones Claude looked at. Click one to see it large, and use the arrow keys for the next.

## Together with the Claude app

Your Claude Code chats are on the map too, whether they started in the Claude app, a terminal or VS Code. They are the same chats, not copies: go on in either place and the other one has it.

- The map catches up every time you open it: chats you used or made elsewhere are there, and ones you archived or deleted in the Claude app are gone. Only chats you hid yourself stay hidden.
- **Open in Claude** shows a chat from here in the Claude app. Chats made here only appear there once you do.
- While the Claude app is working on a chat you can follow it here, but not send to it. Two programs writing at once would lose messages. The Claude app cannot tell when a chat is working here, so do not send to it there until it is done. If you do, what still ran in the background here is stopped.
- Chats from the Claude app keep the permissions, model and effort they have there. What you change here, the name too, may not change there.
- Claude shortens long chats to make room. Scroll up to read what was said before that, back to the first message.
- Deleting one of these chats deletes its messages for both. The Claude app may still list it.
- Side chats stay in the chat you opened them from, so they are not on the map.
- Chats from the Chat tab of the Claude app live on claude.ai and are not included.

## Commands

Type `/` in an empty message box, or press the button with the slash, to see Claude's commands and your own skills. Keep typing to find one. Enter or Tab puts it in the box, and Enter again sends it. Commands that only work in a terminal are not in the list.

`/clear` makes Claude forget the chat, but you can still read it here. If the chat is also in the Claude app, the two go separate ways from there.

## Claude limits

The title bar always shows how much of your Claude plan you have used: the 5-hour limit and the weekly one. Everything you do with Claude counts, also outside this app. Point at it for all your limits and when they reset. It stands out from 75%, and more from 90%.

## Dictation

Press the microphone (or Ctrl+D in a message box), speak, and press it again. Esc throws it away. Nothing is sent until you send it.

The first time it downloads a speech model once, about 410 MB (`whisper-small.en` from Hugging Face). After that it runs on your PC and your voice stays there. English only.

## Music and sounds

It loops in the background. Mute it or turn it down in the bottom left. It goes quiet while you dictate, and while the window is closed to the tray.

The note button switches to a song from your PC (MP3, M4A, AAC, FLAC, WAV, OGG or Opus). The song stays where it is on disk.

The built-in piece, “Event Horizon”, is written in code: change `tools/music-score.js` and run `npx electron tools/music.mjs`.

A soft sound tells you when an agent has finished, a clearer one when it needs you, and a low one when it stopped with an error. You also hear them while the window is minimised or in the tray. The bell next to the music turns them off and on. They have their own volume, which the music does not change. Their notes are in `src/renderer/ui/sounds-score.js`.

There is no build step. Change a file, press F5 for the page (or reopen the app for `src/main`), and see it. F12 opens developer tools.

`npm test` runs the engine tests. [docs/CONTRACT.md](docs/CONTRACT.md) explains how the parts fit together.

This is a personal project, not made or endorsed by Anthropic.
