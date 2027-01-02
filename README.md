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

It can be a paper, a thesis, slides, a CV or a response to reviewers: any folder with a `.tex` file that compiles with pdfLaTeX, XeLaTeX or LuaLaTeX. Next time, plain `texnook` reopens the last one. `texnook stop` closes it.

## What you'll know from Overleaf

- Source and PDF side by side, with a file list, an outline and tabs.
- **Cmd/Ctrl+S** compiles, or turn on Auto compile.
- Double-click the PDF to jump to the source. **Cmd/Ctrl+J** goes the other way.
- Click an error to reach its line.
- Your work saves by itself, and **History** brings back earlier versions of a file.
- Search all files (**Cmd/Ctrl+Shift+F**) or inside the PDF.
- Drag in figures, or paste a screenshot to get a `figure` block. Rename or delete files from the **⋯** menu.
- **Sync** commits the files you tick, then pulls and pushes to GitHub.

## What it uses

| | |
|---|---|
| **Your files** | They stay in their own folder, so there is nothing to import or export. |
| **Your LaTeX** | The packages, classes and fonts you already have. There is no compile time limit. |
| **Your agent** | The `claude` or `codex` you already installed, with the same login. No API key needed. |
| **Your GitHub** | The repository your paper is already in. |

The agent and GitHub are optional.

## Tools

The **Tools** menu is at the top left. Selecting text, in the source or the PDF, shows what you can do with it.

| | |
|---|---|
| **Find papers** (Alt/Option+P) | Search by title, author or topic, or paste a DOI or arXiv ID. Tick the ones you want, then copy their BibTeX or add it to your `.bib`. |
| **Plot builder** | Line, scatter and bar charts from a CSV file or pasted data, with a preview. It writes `pgfplots` code to `figures/`, and you can reopen a plot to change it. |
| **Word count** | Per section, counted by `texcount`. |
| **Check references** | Compares each entry with the published record and corrects years, DOIs and pages in one click. Flags papers it cannot find, and missing or unused entries. |
| **Changes PDF** | Marks what changed since a commit, using `latexdiff`. |
| **Submission zip** | Only the files your paper uses, comments removed, `.bbl` included, then checked by compiling it alone. |
| **Deleted files** | Put back anything you deleted in TeXnook. |

## Comments

Select text and press **Comment** in the pop-up (or Alt/Option+M). Comments sit in the left bar. Reply, resolve, or click **Ask agent** to have it addressed. Comments are small files in `.texnook/comments`, so **Sync** shares them with co-authors. They are signed with your git name.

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

The agent gets the errors from your last compile, the log and the PDF. **Fix with agent** sits beside each error, and **Show the agent this PDF page** lets it see layout and figures.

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
| Cmd/Ctrl+Shift+F | Search all files |
| Alt/Option+M | Comment on the selection |
| Alt/Option+P | Find papers |

## FAQ

**Does my paper leave my computer?**
Only if you message an agent, click Sync, search for papers (your search words go to OpenAlex and Crossref) or check your references (which sends their titles and DOIs to the same services and doi.org). Claude Code and Codex send what they read to Anthropic or OpenAI, as they do in your terminal. Sync pushes to your GitHub repository. The app has no tracking, and its page is blocked from contacting any other site.

**What can an agent do to my files?**
It works only when you send a message, and you can stop it with **Esc**. Claude can read, search and edit files and search the web, but it can't run commands. Codex can run commands, following your own Codex approval settings.

**Where are history and deleted files kept?**
In `~/.local/share/texnook`, outside your project, so they are never committed. History is per file and starts when you first open it in TeXnook.

**Can I work with co-authors on Overleaf?**
Yes, through GitHub. Link the Overleaf project to a repository; they push from Overleaf and you click Sync. If you both changed the same lines, Sync pushes nothing and names the files. There is no live co-editing.

**Can I use it on a remote server?**
Yes. Install it there and run `texnook` in a Cursor or VS Code terminal; your browser opens by itself. With plain SSH, connect using `ssh -L 4380:localhost:4380 you@server` and open the link it prints.

**Does it support XeLaTeX or LuaLaTeX?**
Yes. It picks XeLaTeX or LuaLaTeX from the packages you load. To choose yourself, put `% !TEX program = xelatex` at the top of the main file.

**My PDF is slow to load. What can I do?**
Turn on **Draft figures**. It compiles with small copies of your large figures and leaves the originals alone. It needs Ghostscript, ImageMagick and Poppler.

**What is the code in the link?**
A password the app makes for itself, so other people using the same computer can't open your paper. Your browser remembers it.

**Which systems does it run on?**
Linux and macOS, with Chrome. Windows isn't supported, though WSL may work.

**Is it connected to Overleaf?**
No. TeXnook is an independent project and shares no code with Overleaf.

## For developers

`server.mjs` is the server, `web/` the page, `agent.mjs` runs the agents, `paper.mjs` does the Tools menu, `files.mjs` handles files and history, `comments.mjs`, `papers.mjs`, `plots.mjs` and `refs.mjs` do comments, paper search, plots and reference checks, and `review.mjs` handles accept and reject.

```bash
npm install && npm run build
npm test
node e2e/agent.mjs /tmp/ts-agent fake      # browser tests need Chrome
node e2e/editing.mjs /tmp/ts-editing
node e2e/launcher.mjs /tmp/ts-launcher
node e2e/tools.mjs /tmp/ts-tools             # needs LaTeX
node docs/screenshots.mjs /tmp/ts-shots    # remakes the pictures; uses your Claude account
```

`e2e/run.mjs` and `e2e/features.mjs` test a real paper. They edit it, so give them a copy.

## License

[MIT](LICENSE)
