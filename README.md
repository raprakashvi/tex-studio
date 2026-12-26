# TeXnook

**Write LaTeX in your browser, on your own computer, with the coding agent you already have.**

Source on the left, PDF on the right, Claude or Codex beside them. **You control everything:** your files, your LaTeX, your agent, and what gets sent anywhere.

![The editor, the PDF, and Claude's suggested edit side by side](docs/overview.png)

## Start in a minute

You need [Node](https://nodejs.org) 20+ (18 also works, with a warning) and LaTeX ([TeX Live](https://tug.org/texlive/) or [MacTeX](https://tug.org/mactex/)).

```bash
git clone https://github.com/raprakashvi/texnook.git
cd texnook
npm run setup
texnook example
```

That opens a sample paper. For your own:

```bash
texnook ~/papers/my-paper
```

After that, plain `texnook` reopens your last paper, and `texnook stop` closes it.

## Ask an agent, keep control

<img src="docs/agent.png" alt="Claude's edit shown word by word, with Accept and Reject buttons" width="380" align="right">

Select some text, press **Cmd/Ctrl+K**, and say what you want: *"make this concise"*, *"fix the grammar in this section"*, *"why doesn't this compile?"*

- Every edit is shown word by word. **Accept** or **Reject** each one.
- It runs the `claude` or `codex` program installed on your computer, with the login you already have.
- Type **/** for Claude's own commands, including ones you installed. **Terminal** copies a command that continues the same chat in a normal terminal.
- Agents running in your terminal work too. Their edits appear on the page within about two seconds.

The agent panel is optional. Everything else works without it.

<br clear="right">

## You are in control

- **Agents act only when you ask.** They never start on their own, and you can stop one at any time.
- **You decide on every edit.** Agent edits go into your file so you can see them in the PDF, and Reject takes them back out.
- **You choose what goes to GitHub.** Sync lists the changed files and commits only the ones you tick, then pushes your commits.
- **Your files stay ordinary files** in your own folder. Stop using the app whenever you like; there is nothing to export.

### What leaves your computer, and when

| | |
|---|---|
| **The app** | Runs on your computer and accepts connections only from it. Your files stay in their folder. There is no analytics or tracking, and the page is blocked from contacting any other site. |
| **Agents** | Only when you send a message. Claude Code and Codex send what they read to Anthropic or OpenAI, as they do in your terminal. |
| **Sync** | Only when you click it. It pushes to the GitHub repository your paper already uses. |

Don't use the agent panel or Sync, and nothing about your paper leaves your computer.

## What it does

- **Compiles with your own LaTeX** and keeps your place in the PDF. Build files stay out of your folder.
- **Jumps both ways:** double-click the PDF to find the source; press **Cmd/Ctrl+J** to find the source in the PDF.
- **Lists errors** you can click to reach the line. Minimize the list and it stays out of the way.
- **Keeps files open in tabs.**
- **Suggests as you type:** citations by key, author, year or title, plus labels, figures, environments and commands.

  ![Typing a citation shows matching references](docs/cite.png)

- **Saves by itself,** and asks before overwriting if a file changed elsewhere.
- **Syncs with GitHub** in one click. If there is a conflict it pushes nothing and tells you which files.
- **Draft figures:** compiles with small copies of large figures, for a PDF that loads faster.

| Keys | |
|---|---|
| Cmd/Ctrl+S | Compile |
| Cmd/Ctrl+B, Cmd/Ctrl+I | Bold, italic |
| Cmd/Ctrl+/ | Comment or uncomment |
| Tab | Accept a suggestion |
| Alt/Option+1 to 9 | Switch file tabs |
| Cmd/Ctrl+K | Ask the agent |
| Cmd/Ctrl+J | Show this line in the PDF |

## Questions

**My paper is on a remote server.** Install it there and run `texnook` in a Cursor or VS Code terminal; your browser opens by itself. With plain SSH, connect using `ssh -L 4380:localhost:4380 you@server` and open the link it prints.

**What is the code in the link?** A password the app makes for itself, so other people using the same computer can't open your paper. Your browser remembers it.

**What can the agents do?** They edit files directly, and Reject undoes an edit. Claude can read, search and edit files and search the web, but cannot run commands. Codex can run commands, following your own Codex approval settings.

**I use Overleaf with co-authors.** Link the Overleaf project to GitHub. They push from Overleaf, you click Sync. There is no live co-editing.

**Which systems?** Built and tested on Linux with Chrome. It should work on macOS but has not been tested there. Windows is not supported, except possibly through WSL.

**Draft figures is missing.** It needs Ghostscript, ImageMagick and Poppler.

## For developers

`server.mjs` is the server, `web/` the page, `agent.mjs` runs the agents, and `review.mjs` handles accept and reject.

```bash
npm install && npm run build
npm test
node e2e/agent.mjs /tmp/ts-agent fake      # browser tests need Chrome
node e2e/editing.mjs /tmp/ts-editing
node e2e/launcher.mjs /tmp/ts-launcher
node docs/screenshots.mjs /tmp/ts-shots    # remakes the pictures; uses your Claude account
```

`e2e/run.mjs` and `e2e/features.mjs` test a real paper. They edit it, so give them a copy.

## License

[MIT](LICENSE)
