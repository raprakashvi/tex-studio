# Ideas for what comes next

Nothing here is built. Sizes are relative: S, M, L.

## Comments
Built: comments on selected text, replies, resolve, Ask agent, shared through Sync. Still open:
- Comment directly on the PDF (today: double-click to reach the source, then comment).
- Show which comments are new since you last looked.

## Review
- **Reviewer response (M).** Paste the reviews, split them into numbered points, link each point to the edits that answer it, and generate `response.tex` with quotes and a Changes PDF.
- **Pre-submission check (S).** One button that asks the agent whether the numbers in the text match the tables, whether the abstract claims more than the results show, and which terms or symbols are used before they are defined.
- **Venue checklist (S).** Page limit, anonymity (author names, self-citations, acknowledgements, PDF metadata), fonts embedded.
- **Suggest-only mode (M).** The agent proposes edits that reach the file only when accepted.

## History
- **Milestones (S).** Name a moment ("submitted v1"), stored as a git tag, and pick it directly in Changes PDF.
- **One timeline (M).** Local versions and commits together, comparing any two.
- **Restore one paragraph (M)**, not only a whole file.

## Working with others
- **Incoming changes (S).** Check GitHub in the background and show "2 new commits" with who and which files.
- **Conflict resolver (M).** Today Sync stops and names the files. Show both versions side by side and choose per change.
- **Live co-editing (L).** Needs a server that every author can reach, which gives up "nothing leaves your computer". Not recommended unless co-authors ask.

## Related literature
- **Related and missing papers (M).** From the `.bib`, ask OpenAlex what these works cite in common and what you have not cited.
- **Citation map (L).** Draw those links. Nice to look at, less useful than the list above.
- Both send your reference list to an outside service, so they should be opt-in.

## Plots and tables
Built: line, scatter and bar charts from CSV with error bars and preview. Still open:
- Box plots, histograms and side-by-side panels.
- **Table from CSV (S).** A `booktabs` table from a file.
- **One-figure preview (M)** for hand-written TikZ.
- **Regenerate figures (M).** Remember which script made a figure, flag it when the data is newer, and run it on request. This runs code from the project, so it must always ask first.

## Use from other devices
- **Over Tailscale (M).** Opt-in, reachable only from your own devices, with a one-pane layout for phones.

## Smaller things
- Replace across files.
- Update `\input` and `\includegraphics` paths when a file is renamed.
- Draft figures on macOS without ImageMagick.
- Grammar checking with a local LanguageTool, if installed.
- A test run on GitHub Actions for Linux and macOS.

## Suggested order
1. Use from other devices
2. Reviewer response, which builds on comments and the Changes PDF
3. Incoming changes, once co-authors join
