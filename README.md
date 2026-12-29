# Motion canvas

A browser canvas for making motion films with Codex or Claude Code and the
[Cinetic Studio](https://github.com/Leonxlnx/cinetic) skill by Leon Lin.
Pause the film, click a spot, say what should change, and the agent renders a new version.

![Motion canvas with a film paused on a bowl of noodles and a comment pinned on the egg yolk](docs/screenshot.png)

## What you need

- [Node.js](https://nodejs.org) 18 or newer
- [Claude Code](https://code.claude.com/docs) or [Codex](https://github.com/openai/codex), installed and signed in
- Python 3.10+ and FFmpeg, which Cinetic uses to render
- The skill: `npx skills add Leonxlnx/cinetic --skill cinetic-studio`

## Start

On Windows, double-click `Start.cmd`. Anywhere else, run `node server.mjs`.
Your browser opens the canvas. Keep the terminal window open while you work.

## Use

1. **New film**, then describe it. Add your logo, photos and music with **Add files**.
2. The agent replies with ideas and a storyboard. Choose one and ask for a test.
3. Pause, click the spot that feels wrong, and pin a comment. Pin as many as you like, then **Send**.
   Unsent comments are kept with each version, even if you reload.
4. The new version appears by itself. **Hold to compare** shows the version before it.
   Choose any other version in the menu beside the button.

Ctrl + mouse wheel zooms. Space plays. Arrow keys step one frame.

## What the agent may do

- **Claude Code** may edit files in the film's folder and run `python`, `node` and `ffmpeg`
  without asking. Those programs can reach the rest of your computer and the internet, so only open
  folders you trust. Its own web search and page reading are off unless you tick the box.
- **Codex** runs in its own sandbox and can write only in the film's folder. Internet access is off
  unless you tick the box.
- The page listens only on your own computer (`127.0.0.1`).
- Both agents use your own accounts and their usage limits.

Films are saved in `projects/`, which Git ignores.

## Tests

Run `node --test test/server.test.mjs`. The tests use a temporary folder and a stand-in agent,
so they do not touch your films or your Claude usage.

## License

[MIT](LICENSE). The Cinetic Studio skill is a separate project and is not covered by this license.
