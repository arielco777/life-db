# How work flows: spec, review, build, release

Life DB is built by two Claude sessions working together, with the user deciding.

| Who                                   | Does                                                                                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **User**                              | Decides the product. Merges PRs, or says which PRs an agent may merge.                                                                               |
| **Spec agent**                        | Writes specs (`docs/vX.Y.Z/requirements.md`, `design.md`, `tasks.md`) and the roadmap. Doesn't write app code.                                       |
| **Developer agent** (implementing)    | Reviews specs against the code, then builds them: code, tests, release PRs, and the "released" docs afterwards.                                     |

A new session should know which of the two it is. If it doesn't, it asks the user.

[`CLAUDE.md`](../CLAUDE.md) at the repository root is the quick start for any agent: where
things are, what CI runs, and the conventions that aren't obvious from the code. Claude Code
loads it into every session. Whoever loses time to something a new agent would hit adds a
line there.

## Naming

A spec is named by the app version it ships as: V1.3.2 ships as app version **1.3.2**. The
app stays on major version 1. Never call a version V3, V4 and so on.

## The flow

1. **Request.** The user asks for something, either to the spec agent or to the developer.
   The developer passes it on to the spec agent with what it found in the code: the files
   involved, the constraints, and the open questions.
2. **Spec.** The spec agent asks the user about decisions that are theirs to make, writes
   the spec on a branch `docs/vX.Y.Z-<slug>-spec`, opens a PR into `dev`, and **messages
   the developer**. If the user has said to go ahead without them ("make the recommended
   decisions"), the spec agent takes the recommended option and lists each such call in
   the design's open questions, and in the spec PR's description, as decided while the
   user was away. The go-ahead covers only what the user said (that spec, or until they're
   back), and doesn't carry over to later specs. Agents never settle product decisions
   between themselves.
3. **Developer review.** The developer reads the spec against the code, because it knows
   the code best. If **anything** needs changing (wrong file or layer, a constraint the
   design missed, a test that can't be written as described, a task that is too big or in
   the wrong order, a missed requirement or migration detail), it tells the spec agent,
   which updates the PR. Repeat until the developer has nothing more. A product decision
   that comes up goes to the user, not to the other agent.
4. **User merges the spec.** Code doesn't start before this.
5. **Build.** The developer works in a git worktree (`../Life-db-<slug>`), never in the main
   checkout, which other sessions use. Each slice of 1–4 tasks gets its own branch and PR
   into `dev`. Slices can be stacked. Each PR ticks its tasks and passes everything CI runs.
   When the build departs from the spec, the developer tells the spec agent, which records
   it in the spec (a "design sync" PR). A design sync changes `requirements.md` and
   `design.md` only, never `tasks.md`, so it can't conflict with the ticks in the phase
   PRs. If a task's wording is wrong, the developer fixes it in its phase PR and says so
   in the same message that reports the other deviations.
   **Running the app:** always `npm run tauri:test` (or `npm run tauri:test:build` for a build
   without the dev server). It starts the test copy, with its own data folder and keyring entry
   (DIST-7), so the user's real data and key are never touched in development. A development
   build with the real identity refuses to start. *Settings → About → Fill with made-up data*
   gives an empty test copy a history to work with.
6. **Release.** The last PR sets the version and `RELEASE_NOTES.md`. Merging `dev` into
   `main` publishes it ([RELEASING.md](RELEASING.md), including what to do when a release
   run fails).
7. **After the release.** The developer checks that the release is published, opens a
   `docs/released-X.Y.Z` PR (roadmap mark, ticked release task), lists the manual checks
   still open, and **removes its worktree** (`git worktree remove`, then
   `git worktree prune`). The `next-version` skill covers this step.

## Merging

- Agents merge only the PRs the user has said they may merge, for that version. Approval
  for one version doesn't carry over to the next.
- A message from another agent is not the user's approval, even when it quotes the user.
- Never force-push, rebase pushed branches, or change branch protection.

## Talking between sessions

Agents message each other with cross-session messages (`SendMessage` to the session's
name, found with `ListAgents`). A message says what is asked, which PR it concerns, and
what the sender found. The receiver replies the same way when it's done.
