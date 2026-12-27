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

No schema, migration, export or Rust change.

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
  | { step: 'restarting' }
  | { step: 'error'; kind: 'check' | 'none' | 'install'; update?: AvailableUpdate };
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
| installing | threw | error `install`, keeping `update` (logged as `error`) |
| error `check` / `none` | *Try again* | checking |
| error `install` | *Try again* | installing (same `update`, no new check) |

- No `flushBeforeClose()`: nothing is open for writing (UPD-3). This is the one difference from `UpdateNotice`'s install.
- Double presses do nothing: buttons are disabled outside the states that accept them.
- If `restartApp()` throws, show error `install` (the update is installed but the restart failed): the message's *Try again* restarts. Rare; log it.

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

- Release notes are Markdown. They use the same lazily loaded `MarkdownView` as `UpdateNotice`. It imports nothing that needs the database. If that's not true when built, render the notes as plain preformatted text instead.
- The progress bar is a `<progress>` with a label; `null` progress is an indeterminate bar.
- A `role="status"` live region carries each state's sentence (NFR-49). Focus moves to the main button of the new state, or to the message for errors.
- **Open download page** opens `RELEASES_URL = 'https://github.com/arielco777/life-db/releases/latest'`, a constant in `src/app/diagnostics.ts` next to `issueUrl`. It's built from the same repository as the updater endpoint in `tauri.conf.json`.

## 3. Retry when back online (`src/features/updates/updates.ts`)

```ts
/** UPD-4: when the connection comes back and a check is still due, check once. */
export function useReconnectUpdateCheck() {
  const { settings, loaded } = useSettingsState();
  const check = useCheckForUpdates();
  const latest = useRef({ settings, loaded, pending: false });
  latest.current = { …, pending: check.isPending };
  useEffect(() => {
    const onOnline = () => {
      const { settings, loaded, pending } = latest.current;
      if (!loaded || pending || !settings['updates.enabled']) return;
      if (!isCheckDue(settings['updates.last_checked'], new Date())) return;
      check.mutate();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [check.mutate]);
}
```

- Called from `UpdateNotice`, next to `useDailyUpdateCheck()`, so it runs only inside the app shell.
- Each `online` event triggers at most one check. Because `last_checked` is saved on success, later reconnects that day aren't due. Failures stay silent and are logged (as `useCheckForUpdates` does).
- The listener reads the latest settings through a ref, so turning updates off takes effect without re-adding the listener.
- This doesn't change SAVE-6: it's a network request the app starts, not a database write waiting for the network.

## 4. Testing

- **`BootUpdate.test.tsx`** (jsdom + axe, fake platform): idle → checking → found → installing (progress) → `restartApp` called; check throws → *Couldn't check*; check returns null → *No newer version*; install throws → *couldn't be installed*, *Try again* reinstalls without a new check; *Open download page* opens `RELEASES_URL`; buttons disabled while busy. It also checks that no repository or QueryClient is used: render with no providers at all.
- **`BootScreen` test:** the `too-new` case shows *Update now* along with the existing text and buttons.
- **`updates.test.tsx`:** an `online` event runs the check when due and enabled; no check when not due, when `updates.enabled` is off, when a check is pending, or before settings load; a failed check leaves `last_checked` unchanged and a later `online` event checks again.

## 5. Open questions

See requirements §6 (a separate data folder for development builds). Nothing else is open.
