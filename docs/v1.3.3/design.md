# Life DB V1.3.3 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)

## 1. Overview

```text
boot result 'too-new'  ─▶  BootScreen  ─▶  <BootUpdate platform={tauriPlatform} />   (UPD-1..3)
                                             checkForUpdate → notes → install → restartApp
                                             no QueryClient, no settings, no database

App shell  ─▶  UpdateNotice  ─▶  useDailyUpdateCheck()   on start when due (as today)
                                 + useReconnectUpdateCheck()   'online' event when still due (UPD-4)
```

No schema, migration, export or Rust code change. **One capability change**: `src-tauri/capabilities/default.json` (§2.4).

## 2. The "Please update" screen (`src/app/BootUpdate.tsx`)

### 2.1 Platform

`BootScreen`'s `Platform` type (a `Pick` of `PlatformService`) gains `checkForUpdate`, `restartApp` and `log`. `BootScreen` already gets `tauriPlatform` without a provider, so `BootUpdate` takes it as a prop and calls it directly (NFR-48).

### 2.2 States

```ts
type BootUpdateState =
  | { step: 'idle' }
  | { step: 'checking' }
  | { step: 'found'; update: AvailableUpdate }
  | { step: 'installing'; update: AvailableUpdate; progress: number | null }
  | { step: 'restarting'; update: AvailableUpdate }              // "Restarting into Life DB X…"
  | { step: 'error'; kind: 'check' | 'none' }
  | { step: 'error'; kind: 'install' | 'restart'; update: AvailableUpdate };
```

| From | Event | To |
| --- | --- | --- |
| idle | *Update now* | checking |
| checking | update returned | found |
| checking | `null` returned | error `none` |
| checking | threw | error `check` (logged with `platform.log('warn', …)`) |
| found | *Install and restart* | installing |
| installing | progress | installing (progress updated) |
| installing | install resolved | restarting → `restartApp()` |
| restarting | `restartApp()` threw | error `restart`, keeping `update` (logged as `error`) |
| installing | threw | error `install`, keeping `update` (logged as `error`) |
| error `check` / `none` | *Try again* | checking |
| error `install` | *Try again* | installing (same `update`, no new check) |
| error `restart` | *Try again* | restarting → `restartApp()` again |

- No `flushBeforeClose()`: nothing is open for writing (UPD-3). This is the one difference from `UpdateNotice`'s install.
- Double presses do nothing: buttons are disabled outside the states that accept them.
- If `restartApp()` throws, the update is installed but the app didn't restart: error `restart`, *"Life DB 1.3.3 was installed. Close and reopen Life DB to finish."*, whose *Try again* calls `restartApp()` again (no reinstall). Rare; logged as `error`.

### 2.3 Layout

```text
Please update Life DB
Your data was saved by a newer version of Life DB (data version 8; this app reads up to 5).
Install the latest version to open it. Your data has not been changed.

[ Update now ]

── after the check ──
Life DB 1.3.3 is available.
  <release notes>
[ Install and restart ]

── installing ──
Installing Life DB 1.3.3…  [██████░░░░] 60%

── error ──
Couldn't check for updates. Check your internet connection and try again.
[ Try again ]  [ Open download page ]

[ Report an issue ]  [ Open log file ]
```

- Release notes are Markdown, shown with the same lazily loaded `MarkdownView` as `UpdateNotice`. It imports only `react-markdown` and `remark-gfm`, with no database or providers, so it works on this screen.
- The progress bar is a `<progress>` with a label; `null` progress is an indeterminate bar.
- A `role="status"` live region carries each state's sentence (NFR-49). Focus moves to the main button of the new state, or to the message for errors.
- **Open download page** opens `RELEASES_URL = 'https://github.com/arielco777/life-db/releases/latest'`, a constant in `src/app/diagnostics.ts` next to `issueUrl`. It's built from the same repository as the updater endpoint in `tauri.conf.json`.
- The `too-new` case **gains the `<Actions>` row** (*Report an issue*, *Open log file*), which it doesn't have today, with the error text `Startup: data version N, app reads up to M`. No folder button: the data is fine.

### 2.4 Capability (`src-tauri/capabilities/default.json`)

The opener allow list permits only `https://github.com/arielco777/life-db/issues/*` today, so opening `RELEASES_URL` would be refused at runtime. Add `https://github.com/arielco777/life-db/releases/*` to the `opener:allow-open-url` list. In the capability's `description`, change "opens only the project's GitHub issues page in the browser (DIST-4)" to "opens only the project's GitHub issues and releases pages in the browser (DIST-4, UPD-2)".

`tests/network.test.ts` (NFR-2's guard on the URLs the app may open) allows the releases pages too.

## 3. Retry when back online (`src/features/updates/updates.ts`)

```ts
/** UPD-4: when the connection comes back and a check is still due, check once. */
export function useReconnectUpdateCheck() {
  const { settings, loaded } = useSettingsState();
  const check = useCheckForUpdates();
  // Any update check in flight, the daily one included: they're separate useMutation
  // instances, so check.isPending alone can't see the daily check.
  const checking = useIsMutating({ mutationKey: updateKeys.check }) > 0;
  const onOnline = useEffectEvent(() => {
    if (!loaded || checking || !settings['updates.enabled']) return;
    if (!isCheckDue(settings['updates.last_checked'], new Date())) return;
    check.mutate();
  });
  useEffect(() => {
    const h = () => onOnline();
    window.addEventListener('online', h);
    return () => window.removeEventListener('online', h);
  }, []);
}
```

- Called from `UpdateNotice`, next to `useDailyUpdateCheck()`, so it runs only inside the app shell.
- Each `online` event triggers at most one check. Because `last_checked` is saved on success, later reconnects that day aren't due. Failures stay silent and are logged (as `useCheckForUpdates` does).
- `useEffectEvent` (React 19.2, as in `DayPage.tsx` and `EntryMenu.tsx`) reads the latest settings and pending state without re-adding the listener, and without writing a ref during render (React Compiler lint). Turning updates off takes effect at once.
- `useCheckForUpdates` gets `mutationKey: updateKeys.check` (`['update', 'check']`), so the guard sees every update check, and covers the daily check and an `online` event both firing at start.
- This doesn't change SAVE-6: it's a network request the app starts, not a database write waiting for the network.

## 4. Testing

- **`BootUpdate.test.tsx`** (jsdom + axe, fake platform): idle → checking → found → installing (progress) → `restartApp` called; check throws → *Couldn't check*; check returns null → *No newer version*; install throws → *couldn't be installed*, *Try again* reinstalls without a new check; `restartApp` throws → *was installed. Close and reopen*, *Try again* calls `restartApp` again without reinstalling; *Open download page* opens `RELEASES_URL`; buttons disabled while busy. It also checks that no repository or QueryClient is used: render with no providers at all.
- **`too-new` screen** (in `BootUpdate.test.tsx`): its text, *Update now*, and now the *Report an issue* / *Open log file* row. The shared `tests/fakePlatform.ts` already has `checkForUpdate`, `restartApp` and `log`, so `boot.test.tsx` needs no change.
- **`updates.test.tsx`:** `window.dispatchEvent(new Event('online'))` (works under jsdom) runs the check when due and enabled; no check when not due, when `updates.enabled` is off, when a check is pending (the daily one included); a failed check leaves `last_checked` unchanged and a later `online` event checks again. The "settings not loaded yet" guard has no test: it's hard to stage with real repositories.

## 5. Open questions

See requirements §6 (a separate data folder for development builds). Nothing else is open.
