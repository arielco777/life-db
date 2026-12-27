---
name: next-version
description: Use when a Life DB release has been merged to main and published, for example when a background check reports that the vX.Y.Z GitHub release is out, or when the user asks to move on to the next roadmap version. Checks that the release finished, makes sure the roadmap and the spec's tasks record it, then starts the next roadmap item: its spec if it has none, otherwise its next unfinished phase.
---

# Next version

Runs after a release. It has three jobs, in order:

1. Check the release really finished.
2. Make sure the docs record it (the roadmap and the spec's tasks).
3. Start the next item on the roadmap.

It never merges, never pushes to `dev` or `main`, and never force-pushes. Every change goes through a PR into `dev` that the user reviews (the project's PR workflow).

## 0. Setup

- **`gh`:** if `gh` isn't on `PATH`, or `FLATPAK_ID` is set (Claude runs inside the VS Code Flatpak), use the host's:
  `flatpak-spawn --host --directory=<repo> /home/linuxbrew/.linuxbrew/bin/gh …`
  For `node`/`npm`/`npx`, prefix `export PATH=/home/linuxbrew/.linuxbrew/bin:$PATH`. Never log `gh` in inside the sandbox.
- **Work in a git worktree**, never in the main checkout: other agents usually have a branch checked out there.
  `git fetch origin && git worktree add -b <branch> ../Life-db-<slug> origin/dev`
  An existing worktree of yours whose branch is merged can be reused with `git switch -c <branch> origin/dev` (check `git status` is clean first). A worktree has no `node_modules`; to run tools, symlink `../Life-db/node_modules` and remove the link before committing.
- Commits are authored by the repository's git config. Never change it.

## 1. Check the release finished

The version comes from the arguments (`1.1.7` or `v1.1.7`). Without one, use the newest release: `gh release list --repo arielco777/life-db --limit 5`.

All of these must hold:

- `gh release view vX.Y.Z --json isDraft,isPrerelease,publishedAt,tagName`: published, not a draft, not a pre-release.
- The tag's commit is on `origin/main`: `git merge-base --is-ancestor vX.Y.Z origin/main` after `git fetch --tags origin`.
- The last *Release* workflow run on `main` succeeded: `gh run list --repo arielco777/life-db --workflow release.yml --branch main --limit 1`.

If any fails, **stop**. Report what is missing (still building, failed run, draft left behind) and start nothing new. `docs/RELEASING.md` explains how releases work and how to retry one.

## 2. Find which spec version it was

Each spec says its app version in `docs/v*/tasks.md` under *Release plan* ("ships as **app version 1.1.6**", bold in the Markdown source):

```bash
git grep -n -F "app version X.Y.Z**" origin/dev -- 'docs/*/tasks.md'
```

- **A match** gives the spec folder (`docs/v1.6`) and roadmap name (`V1.6`).
- **No match** means a fix release (for example 1.1.8 between specs). The roadmap doesn't list fixes: report that, and go to step 4 only if the user asked to carry on.

The mapping, for reference: the app stays on major version 1. From 1.2.4 on, a spec's name **is** its app version (V1.2.6 ships as 1.2.6, the next stage as V1.3.0 or whatever version it ships as). Never call a stage V3, V4 or V5: those names are retired. Specs released before 1.2.4 keep their old names: V1 → 1.0.0 and 1.1.0, V1.5 → 1.1.5, V2.0 → 1.2.0, V2.0.1 → 1.2.1, V2.1 → 1.2.2, V2.2 → 1.2.3.

## 3. Make sure the docs record it

Read these from `origin/dev`, not from a local branch that may be stale.

**Roadmap** (`life-db-developer-overview.md`, §19 *Roadmap*, inside the `text` block). The version's header line must carry the release mark:

```text
V1.6 · released 1.1.6 (2026-12-06)
```

The date is the release's `publishedAt`, as a local date. While at it, check every other published release from `gh release list` has its mark too, and add any that are missing. Never mark a version that isn't published.

**Spec tasks** (`docs/vX/tasks.md`, the *release* phase). Tick the *Version X and `RELEASE_NOTES.md`* task, since step 1 just proved it, with a short note in the style already used there: `*(Published YYYY-MM-DD as vX.Y.Z by the automatic release workflow on the merge of #NN.)*`. Leave **manual checks** (testing on Windows, macOS and Linux, clean installs) unticked unless the user says they were done. List them in the report instead, so they aren't forgotten.

**If anything changed:** on a branch `docs/released-<version>` (for example `docs/released-1.1.7`), commit with a short message, check formatting with `npx prettier --check` on the changed files, push, and open a PR into `dev`. Its body names the release and what was updated. Then go on: step 4 doesn't wait for this PR.

## 4. Find the next item

In the roadmap's `text` block, the next item is the first version **after** the released one that has no release mark. Read its block (title and bullet list) and its section of the overview, if it has one.

If no version is left, report that the roadmap is done and stop.

**Is someone already on it?** Other agents often work in parallel. Before touching anything, check:

- open PRs: `gh pr list --repo arielco777/life-db`;
- remote branches: `git branch -r --sort=-committerdate | head -20`;
- worktrees: `git worktree list`;
- `docs/vX/tasks.md` on `origin/dev`: ticked tasks mean work has started.

If there's an open PR, a recent branch or a worktree for the next item, or its tasks are partly ticked, **stop and ask the user**. Say what you found, and ask whether to leave it, take over a phase nobody has started, or move to the item after it.

## 5. Start it

### 5a. It has a spec (`docs/vX/` exists)

Pick the first phase with unticked tasks, and a slice of 1–4 tasks from it that makes sense on its own.

1. Branch `feat/phase-<n>-<slug>` (or `feat/<slug>`, as recent branches do) in a worktree from `origin/dev`.
2. Read the spec's requirements and design sections for those tasks, and the code they touch. Follow the conventions in `docs/v1/design.md` (layers, repositories, natural IDs, soft deletes, logical dates).
3. Implement, with the tests the tasks name.
4. Run everything the CI runs. Read `.github/workflows/ci.yml` for the current list. Today that is `npm run version:check`, `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test`, `npm run test:perf` and `npm run build`, plus for Rust changes `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace` (in `src-tauri/`).
5. Tick the tasks in `docs/vX/tasks.md` in the same PR.
6. Open a PR into `dev` listing the task IDs and requirement IDs it covers. Stack the next slice on it if the user wants to keep going.

### 5b. It has no spec

Write one, as was done for V1.5, V1.6 and V1.7. **Ask before you write.** Specs carry product decisions that are the user's to make.

1. **Read first:**
   - the item's roadmap block and overview section;
   - the newest spec folder, as a model for structure and tone;
   - the code areas it will touch.
2. **Propose.** If the item is large (V2 and later usually are), first suggest splitting it into smaller spec versions, each shippable on its own (for example Money → V1.3.0 *Accounts*, V1.3.1 *Budgets*, each named after its app version). Then give the user, in one message:
   - the scope in a few lines;
   - the decisions that are theirs, each with a recommendation first;
   - what you'd leave out.

   Wait for the answers. Expect a few rounds: the Duties spec took four.
3. **Name** the spec after the app version it will ship as (roadmap §19 *Naming*): the spec for 1.2.5 is V1.2.5, in `docs/v1.2.5/`. Then **write** `docs/vX/requirements.md`, `design.md` and `tasks.md`, following the newest spec:
   - **Requirements:** purpose; scope with *in scope* and *out of scope* tables; glossary; numbered requirements with a new prefix (`DUTY-1`, `NAV-1`…) and SHALL wording; *Changes to earlier requirements*; non-functional requirements numbered on from the highest existing `NFR-`.
   - **Design:** overview with the layer sketch; data model and migration (the schema version goes up by one), with export format changes (`docs/v1.5/design.md` §2.1); rules; UI with ASCII layouts; testing; open questions.
   - **Tasks:** release plan with the app version (step 2's mapping); phases numbered on from the last spec's, each with checkboxes, requirement IDs and a *Done when*; a release phase; a requirement coverage table.
   - Update the item's roadmap block if the scope changed, and point it at `docs/vX`.
4. Branch `docs/vX-<slug>-spec`, check formatting with prettier, then commit, push and open a PR into `dev`. **Stop there.** Code starts only after the user merges the spec. If a separate developer session will build it, message it so it can review the spec against the code first (`docs/WORKFLOW.md`).

## 6. Report

Keep it short:

- the release checked (version, date) and whether it passed;
- the docs PR, if one was opened, with what it changed and the manual checks still open;
- the next item, and what was started (spec questions asked, spec PR, or the phase and its PR), or why it stopped (someone is already on it, roadmap done, release not finished).
