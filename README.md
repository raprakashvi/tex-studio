# tex-studio

A local LaTeX editor in the browser: files and outline, source, and PDF side by side.
It edits the files on disk directly, so git and coding agents work on the same copy.

## Run

    npm install && npm run build                              # first time, or after changing web/
    ln -s "$PWD/bin/tex-studio.mjs" ~/.local/bin/tex-studio   # first time

    tex-studio /path/to/paper      # later, plain `tex-studio` reopens the last paper
    tex-studio stop

It runs in the background and prints a sign-in link. From a Cursor or VS Code terminal it also opens your browser,
even when the server is remote. From a plain SSH session, forward the port: `ssh -L 4380:localhost:4380 user@server`.
The link contains a private code for this app (not an AI key). The server only listens on localhost.

## Agents

The Agent panel runs the installed `claude` or `codex` program with its existing login. It sends your message, the open
file and any selected text. Each edit is listed to accept or reject; edits are on disk right away, and Reject undoes them.

- Claude can read, search and edit files, and search the web. It has no shell.
- Codex follows your own Codex approval settings.
- A rejected new file is moved to `~/.cache/tex-studio/<project>/removed`.

## Use

- Edits save by themselves. **Ctrl/Cmd+S** or **Ctrl/Cmd+Enter** compiles; "Auto compile" does it 2 s after you stop typing.
- **Double-click the PDF** to jump to the source. **Ctrl/Cmd+J** shows the cursor's position in the PDF.
- Changes made on disk by an agent or `git pull` load within about 2 s. If you also have unsaved edits, it asks which to keep.
- **Suggestions** appear while typing `\cite{` (search by key, author, title or year), `\ref{`/`\cref{`, `\begin{`, `\includegraphics{`, `\input{` and commands.
- **Sync** commits the ticked files, then pulls and pushes. If GitHub has conflicting edits it backs out, pushes nothing and says which files.
- **Draft figures** compiles with small copies of large figures (kept in the cache), so the PDF loads faster. Turn it off for the real PDF.
- "Main file" picks which document to compile. Compiling runs from the project root and also looks next to the main file.
- Build files go to `~/.cache/tex-studio`, never into the project.

Needs Node 18+, `latexmk` and `synctex`. Draft figures also need Ghostscript, ImageMagick and `pdfinfo`.

## Test

    npm test
    node e2e/run.mjs <copy-of-project> <main.tex> <work-dir>   # edits the project, so use a copy
    node e2e/agent.mjs <new-work-dir> fake      # or claude / codex, which use your account
    node e2e/launcher.mjs <new-work-dir>
    node e2e/features.mjs <copy-of-project> <main.tex> <work-dir>
