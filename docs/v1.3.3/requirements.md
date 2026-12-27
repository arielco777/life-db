# Life DB V1.3.3 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (DIST-2, DIST-3, DIST-5, NFR-2)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.3.3 is a small fix release about **updates**. Life DB is local, so nothing can force an old copy to update. The app has to offer updates itself, wherever the user gets stuck.

Two gaps showed up in practice. 1.2.2 and 1.0.0 were opened on data already at schema 8:

1. **The "Please update Life DB" screen has no way to update.** When the data is newer than the app (boot result `too-new`), the app stops on a screen that says to install the latest version but offers nothing to do it with. The user had to download the app again by hand.
2. **A failed automatic check isn't retried.** The daily check (DIST-2) runs once per launch. If the computer is offline then, nothing tries again until the next launch or *Check now* in Settings.

V1.3.3 adds an **Update now** button to that screen, and retries a due check when the connection comes back.

Only copies of Life DB from 1.3.3 on get the button: older copies keep showing the old screen.

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Update from the "Please update" screen | UPD-1..3 |
| Retry the daily check when back online | UPD-4 |
| Updated earlier requirements | DIST-2, DIST-4 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Forcing or installing updates without asking | Not planned. Updates install only when the user says so (DIST-2) |
| An update button on the other boot error screens (migration failed, can't open the database) | Not planned. Those are not fixed by a newer version, as a rule |
| Fixing copies older than 1.3.3 | Not possible. They don't have the button |
| A separate data folder for development builds | Open question (§6), not decided |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **"Please update" screen** | The screen shown when the data was saved by a newer Life DB than the one opening it (boot result `too-new`). The database is never opened |
| **Due check** | An automatic update check whose day has come (DIST-2): never checked, or the last successful check was a day or more ago |

## 4. Functional requirements

### 4.1 Update from the "Please update" screen

**UPD-1 Update now.** The "Please update" screen SHALL have an **Update now** button under its text. Pressing it checks for an update (DIST-2), with "Checking for updates…" while it runs. When an update is found, the screen shows:
- "**Life DB 1.3.3 is available.**" and its release notes;
- **Install and restart**, which downloads and installs it with a progress bar, then restarts the app. The restarted app opens the data as usual.

The screen keeps its existing text, and gains *Report an issue* and *Open log file*, as the other boot error screens have.

**UPD-2 When it doesn't work.** Each of these SHALL show a message on the screen, with **Try again**, and leave the data unchanged:
- **The check failed** (offline, or the update server can't be reached): *"Couldn't check for updates. Check your internet connection and try again."*
- **No update was found**, which happens when the data came from a version that isn't released yet (a development build): *"No newer version is available yet. Your data was saved by a version of Life DB that hasn't been released."*
- **The install failed:** *"The update couldn't be installed. Your data is unchanged. Try again, or download Life DB from its website."*
- **The restart failed** after a successful install: *"Life DB 1.3.3 was installed. Close and reopen Life DB to finish."* *Try again* restarts without installing again.

Every message also offers **Open download page**, which opens the latest release in the browser (the app's browser permission is widened from the issues page to the releases pages too, DIST-4), for installs the updater can't update (such as `.deb` and `.rpm` packages).

**UPD-3 Nothing touches the data.** The update flow on this screen SHALL NOT open, read or write the database, or use any setting. It is started only by the user pressing *Update now*. That is the only network request it makes (DIST-5).

### 4.2 Retry when back online

**UPD-4 Retry on reconnect.** While the app is running, when the connection comes back (the window's `online` event) and an automatic check is due and turned on (`updates.enabled`), the app SHALL run the check once for that reconnect. Like the daily check, it's silent when it fails, and saves `updates.last_checked` only when it succeeds. So there is still at most one successful automatic check a day. A reconnect while a check is already running starts nothing.

## 5. Changes to earlier requirements

- **DIST-4 About & support:** the app may open the project's releases pages as well as its issues page (UPD-2).
- **DIST-2 Updates:** the automatic check runs on start when due, and again when the connection comes back if it's still due (UPD-4). The "Please update" screen can also check and install (UPD-1).

## 6. Open questions

- **A separate data folder for development builds.** `npm run tauri dev` uses the same app identifier (`com.lifedb.app`), and so the same data folder, as the installed app. That is how the user's data reached schema 8 before any installed version could read it. Giving development builds their own identifier (for example `com.lifedb.app.dev`) would keep them apart. It would also mean dev builds start with empty data unless it's copied over. **Recommendation:** do it in a later fix release, with a short note in `docs/RELEASING.md` on copying data into the dev folder. Not decided: the user chooses.

## 7. Non-functional requirements

All earlier NFRs still apply.

- **NFR-48 Boot screen update is self-contained.** The update flow on the "Please update" screen SHALL use the platform service only (`checkForUpdate`, `install`, `restartApp`, `openInBrowser`, `log`). It has no QueryClient, settings or repositories, because the app shell never started. It is tested with a fake platform for each outcome in UPD-1 and UPD-2.
- **NFR-49 Accessible boot update.** Status changes (checking, found, installing, each error) are announced through a live region. Buttons have text labels. Focus moves to the new message or button after each step. The screen passes axe.
