# TeXnook

**The closest thing to Overleaf, built from what's already on your computer.**

Your files, your LaTeX, your GitHub, and your own Claude Code or Codex. Open any LaTeX folder and you get the source on the left, the PDF on the right, and an agent beside them. There is no account to create and nothing to upload.

![Source, PDF and agent side by side](docs/overview.png)

## Start in a minute

You need [Node](https://nodejs.org) 20+ (18 also works, with a warning) and LaTeX ([TeX Live](https://tug.org/texlive/) or [MacTeX](https://tug.org/mactex/)).

```bash
git clone https://github.com/raprakashvi/texnook.git
cd texnook
npm run setup
texnook example
```

That opens a sample paper. To open your own:

```bash
texnook ~/papers/my-paper
```

It can be a paper, a thesis, slides, a CV or a response to reviewers: any folder with a `.tex` file that compiles with pdfLaTeX. Next time, plain `texnook` reopens the last one. `texnook stop` closes it.

## What you'll know from Overleaf

- Source and PDF side by side, with a file list, an outline and tabs.
- **Cmd/Ctrl+S** compiles, or turn on Auto compile.
- Double-click the PDF to jump to the source. **Cmd/Ctrl+J** goes the other way.
- Click an error to reach its line.
- Your work saves by itself.
- **Sync** commits the files you tick, then pulls and pushes to GitHub.

## What it uses

| | |
|---|---|
| **Your files** | They stay in their own folder, so there is nothing to import or export. |
| **Your LaTeX** | The packages, classes and fonts you already have. There is no compile time limit. |
| **Your agent** | The `claude` or `codex` you already installed, with the same login. No API key needed. |
| **Your GitHub** | The repository your paper is already in. |

The agent and GitHub are optional.

## Autocomplete

Type `\cite{` and search your references by author, year, title or key. **Tab** accepts.

![Typing a citation shows matching references](docs/cite.png)

It also completes labels, figure paths, environments, LaTeX commands and the commands you defined yourself.

## Agentic abilities

<img src="docs/agent.png" alt="An edit from Claude shown word by word, with Accept and Reject buttons" width="380" align="right">

Select some text, press **Cmd/Ctrl+K**, and type a request:

- *Make this paragraph shorter.*
- *Why doesn't this compile?*
- *Does the abstract match the results?*

Edits go straight into your file and show up as word-by-word changes. **Accept** keeps one, **Reject** takes it back out.

Type **/** to use Claude Code's slash commands. To move a chat to a real terminal, click **Terminal** and paste the command it copies.

If you already run an agent in a terminal, keep doing that. Its edits appear on the page within about two seconds.

<br clear="right">

## Shortcuts

| Keys | What it does |
|---|---|
| Cmd/Ctrl+S | Compile |
| Cmd/Ctrl+B, Cmd/Ctrl+I | Bold, italic |
| Cmd/Ctrl+/ | Comment or uncomment |
| Tab | Accept a suggestion |
| Alt/Option+1 to 9 | Switch file tabs |
| Alt/Option and + or − | Larger or smaller editor text (Alt/Option+0 resets) |
| Cmd/Ctrl+K | Ask the agent |
| Cmd/Ctrl+J | Show this line in the PDF |

## FAQ

**Does my paper leave my computer?**
Only if you message an agent or click Sync. Claude Code and Codex send what they read to Anthropic or OpenAI, as they do in your terminal. Sync pushes to your GitHub repository. The app has no tracking, and its page is blocked from contacting any other site.

**What can an agent do to my files?**
It works only when you send a message, and you can stop it with **Esc**. Claude can read, search and edit files and search the web, but it can't run commands. Codex can run commands, following your own Codex approval settings.

**Can I work with co-authors on Overleaf?**
Yes, through GitHub. Link the Overleaf project to a repository; they push from Overleaf and you click Sync. If you both changed the same lines, Sync pushes nothing and names the files. There is no live co-editing.

**Can I use it on a remote server?**
Yes. Install it there and run `texnook` in a Cursor or VS Code terminal; your browser opens by itself. With plain SSH, connect using `ssh -L 4380:localhost:4380 you@server` and open the link it prints.

**Does it support XeLaTeX or LuaLaTeX?**
Not yet. It compiles with pdfLaTeX.

**My PDF is slow to load. What can I do?**
Turn on **Draft figures**. It compiles with small copies of your large figures and leaves the originals alone. It needs Ghostscript, ImageMagick and Poppler.

**What is the code in the link?**
A password the app makes for itself, so other people using the same computer can't open your paper. Your browser remembers it.

**Which systems does it run on?**
It is built and tested on Linux with Chrome. macOS should work but hasn't been tested. Windows isn't supported, though WSL may work.

**Is it connected to Overleaf?**
No. TeXnook is an independent project and shares no code with Overleaf.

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
