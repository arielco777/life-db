# Life DB: notes for agents

Life DB is a local-first life notebook: habits, goals, journal, duties, life events, money.
It's a desktop app built with Tauri 2, React 19 and SQLite. All data stays on the device,
and there are no accounts or cloud.

Read [`docs/WORKFLOW.md`](docs/WORKFLOW.md) first. It covers who does what (user, spec
agent, developer agent), the spec → review → build → release flow, and when you may merge.
If you don't know which agent you are, ask the user.

## Where things are

| Path                                | What                                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `src/domain/`                       | Types, zod schemas, errors, repository interfaces, and `services/`: pure rules (dates, money, pace, budgets…) with tests. |
| `src/data/sqlite/`                  | Repositories over `SqlDriver`, `migrate.ts`, and `migrations/NNNN_*.sql` (loaded by glob, numbered in order).           |
| `src/features/<area>/`              | Pages, dialogs and TanStack Query hooks for each area (`hooks.ts`), with their component tests next to them.            |
| `src/app/`                          | Shell, routing, navigation, boot (`boot.ts`, `BootScreen.tsx`), query client, close guard.                              |
| `src/platform/`                     | `PlatformService`: everything that touches the OS (files, updater, opener, log). `tauriPlatform.ts` is the real one.    |
| `src/ui/`                           | Shared components (`Modal`, `ConfirmDialog`, `Tabs`, `Field`, `Toast`) and `app.css`.                                   |
| `src-tauri/`                        | Rust: `core/` (database file, encryption, lock, backups, export) and `src/commands.rs`. Capabilities in `capabilities/`. |
| `tests/`                            | Repository, migration, upgrade, perf and cross-feature tests. `render.tsx` and `fakePlatform.ts` are the test harness.   |
| `docs/vX.Y.Z/`                      | The spec for each version: `requirements.md`, `design.md`, `tasks.md`.                                                   |
| `docs/v1/design.md`                 | The base conventions: layers, repositories, natural IDs, soft deletes, logical dates.                                    |
| `life-db-developer-overview.md`     | Product vision. §19 is the roadmap, with release marks.                                                                 |
| `docs/RELEASING.md`                 | How releases publish, and what to do when a release run fails.                                                          |

Layers only point down: features → domain interfaces → data. UI never writes SQL, and
`domain/services` has no I/O.

## Before every PR (what CI runs)

```bash
npm run version:check && npm run typecheck && npm run lint && npx prettier --check . \
  && npm test && npm run test:perf && npm run build
# Rust changes, in src-tauri/:
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
```

`test:perf` runs `tests/*.perf.test.*` alone, with time limits (NFR-1). If you make a
screen slower, it fails, so don't raise a limit to make it pass. One run can be flaky on
CI: rerun the failed job once before you go looking for a cause.

## Environment (this machine)

- Claude runs inside the VS Code Flatpak. Use `export PATH=/home/linuxbrew/.linuxbrew/bin:$PATH`
  for node and npm. Run `gh` on the host:
  `flatpak-spawn --host --directory=<repo> /home/linuxbrew/.linuxbrew/bin/gh … --repo arielco777/life-db`.
  Never log in to `gh` inside the sandbox.
- Work in a git worktree (`git worktree add -b <branch> ../Life-db-<slug> origin/dev`), never
  in the main checkout, which other sessions use. A worktree has no `node_modules`:
  `ln -sfn ../Life-db/node_modules node_modules` to run tools, and `rm node_modules` before
  committing. When its last PR is merged, run `git worktree remove` and `git worktree prune`.
- Never read or handle `~/.tauri/life-db.key` or its password. Never force-push, rebase
  pushed branches, or change branch protection.

## Conventions that aren't obvious from the code

- **Versions:** the app stays on 1.x, and a spec is named by its app version (V1.3.2 ships 1.3.2).
  `node scripts/version.mjs set X.Y.Z` updates all five files. `RELEASE_NOTES.md` must
  start with `# Life DB X.Y.Z` (`node scripts/release-notes.mjs check vX.Y.Z`).
- **Migrations:** add `src/data/sqlite/migrations/NNNN_name.sql`. Never edit a shipped
  one: `tests/upgrade.test.ts` pins each shipped migration's hash (`SHIPPED_IN_*`), so add
  the new version's hash in its release PR along with an upgrade test from the previous
  version. A table rebuild needs `-- migrate: foreign-keys-off` on the first line (the runner
  turns foreign keys off, checks them inside the transaction, then turns them back on).
  Old-schema setups in upgrade tests use raw SQL, not today's repositories.
- **Export format:** a schema change that adds data bumps `EXPORT_FORMAT` (`src/domain/transfer.ts`),
  and older formats must still import.
- **Money** is whole cents (integers) everywhere. Don't use floats.
- **React Compiler lint:** don't write `ref.current` during render. Use `useEffectEvent`
  for "latest value" callbacks (as in `DayPage.tsx`), or assign the ref in an effect.
- **Component tests** need `// @vitest-environment jsdom` and `renderWithApp` from
  `tests/render.tsx`, which uses real repositories over in-memory SQLite. To fake today, use
  `vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) })`, faking
  only `Date`, or user-event hangs. Every screen also gets an axe check.
- **Roles in tests:** `ConfirmDialog` is `alertdialog`, and `Modal` is `dialog`.
- **Checkbox rows** are `<label className="check-row row" …>` with `className` as the first
  prop. `src/ui/pageFixes.test.tsx` looks for that pattern.
- **Errors shown to the user** come from `src/ui/errors.ts`. When you change one, update its
  test.
- **Opening URLs** only works for the addresses allowed in `src-tauri/capabilities/default.json`
  (`opener:allow-open-url`). Add new ones there.
- **Run the app only as the test copy:** `npm run tauri:test` (or `npm run tauri:test:build`).
  It has its own identifier (`com.lifedb.app.dev`), data folder and keyring entry
  (`life-db-test`), and no updater (DIST-7). A development build with the real identity
  refuses to start, so the user's data (`~/.local/share/com.lifedb.app`) and device key are
  never touched. *Settings → About → Fill with made-up data* fills an empty test copy.

## Keep this file current

If you lose time to something a new agent would hit too, add one line here in the same
PR. Keep the file short: details belong in the docs it links to.
