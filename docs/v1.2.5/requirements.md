# Life DB V1.2.5 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (ENT, JRN) · [V1.5 requirements](../v1.5/requirements.md) (LOCK) · [V1.6 requirements](../v1.6/requirements.md) (DUTY)
> Source: [state machine audit, 2026-12-25](../audits/2026-12-25-state-machines.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.2.5 fixes the top three findings of the [state machine audit](../audits/2026-12-25-state-machines.md). All three were reproduced in tests on 1.2.4:

| Audit # | Problem | Proof |
| --- | --- | --- |
| 1 | **Lock now loses unsaved journal text.** Locking closes the database without saving first, unlike closing the window or installing an update | P5, P6 |
| 2 | **A habit cell can show the opposite of what's saved.** Writes to the same cell can commit out of order; a failed write restores a snapshot that wipes later writes; a successful write never re-adds a missing row | P1, P2, P3 |
| 3 | **A duty can stay checked in the database while it shows unchecked.** Same causes, with no reconciliation at all | P4 |

It also fixes audit finding 15, found while writing this spec: **every write pauses while the system is offline** (P7). The queued writes of SAVE-2 depend on writes always running, so the two can't be separated.

V1.2.5 has no data change, no migration and no export change. The other audit findings stay in the audit file for later.

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Lock now saves first | SAVE-1 |
| Writes apply in the order made | SAVE-2 |
| The screen matches the database after each write | SAVE-3, SAVE-4 |
| Regression tests from the audit's proofs | SAVE-5 |
| Writes don't wait for a network | SAVE-6 |
| Updated earlier requirements | JRN-4, LOCK-7, ENT-1, ENT-2, DUTY-7 (see §4) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Audit findings 4–14 (goal and settings write order, goal field invariants, journal create retry, import plan staleness, double boot in development) | Later, to be decided. Listed in the audit |
| Ordering writes on the Rust side (a FIFO queue in front of the connection) | Not needed: the UI sends each record's writes one at a time (SAVE-2) |
| Offline handling of the update check | Unchanged. It's the only network request (NFR-2) and already handles failure |

## 3. Functional requirements

**SAVE-1 Lock now saves first.** Lock now (LOCK-7), from the navigation or `Ctrl/Cmd+Shift+L`, SHALL save pending work before the database closes:
- every journal draft with unsaved changes (JRN-4), including one still waiting for its typing pause;
- every habit entry and duty check write that has been made but not yet written (SAVE-2).

It waits at most **3 seconds**, the same limit as closing the window.
- **All saved:** the app locks as before.
- **A save failed, or the 3 seconds ran out:** the app **does not lock**. It shows: *"Some changes couldn't be saved, so the app didn't lock. Check the journal entry, then lock again."* The editor keeps its text and shows its error state. Pressing Lock now again tries again.
- While it waits, the Lock control shows that it is locking and can't be pressed twice.

**SAVE-2 Writes to a record apply in the order they were made.** Habit entry writes (set and clear) SHALL be written to the database one at a time, in the order the user made them, wherever they were made (daily view, month grid, habit page). The same holds for duty checks (check and uncheck).
- The screen still updates **at once** for each action (NFR-1's 50 ms is unchanged). Only the database write waits for the one before it.
- So the last action always wins: check then uncheck ends unchecked; 5 then 6 ends 6.

**SAVE-3 After a write succeeds, the screen shows the saved record.** When a habit entry write succeeds, every loaded view of that (habit, date) SHALL show the value the database returned:
- a set adds the entry if the view doesn't have it, or replaces it if it does;
- a clear removes it.

A duty check write that succeeds SHALL leave every loaded view of that (duty, date) checked or unchecked as written.

**SAVE-4 After a write fails, the screen shows the database.** When a habit entry or duty check write fails:
- a toast explains why, as today;
- every loaded view that covers the record SHALL reload it from the database, instead of restoring a picture taken before the write. Writes made after the failed one are therefore kept on screen;
- writes still waiting after it go on in order (SAVE-2).

**SAVE-5 The audit's proofs become regression tests.** Proofs P1–P7 SHALL be kept in the test suite, rewritten to assert the fixed behaviour:

| Proof | After V1.2.5 |
| --- | --- |
| P1 set(1), then clear | the database and the screen both show not logged |
| P2 set(5), then set(6) | both show 6 |
| P3 A fails after B | both show B (6) |
| P4 check, then uncheck | both show unchecked |
| P5 Lock now during the typing pause | the text is saved, then the app locks |
| P6 Lock now while a save fails | the app doesn't lock; the message shows; the text stays in the editor |
| P7 offline | the write reaches the database |

They keep the audit's method: real repositories and hooks over an in-memory database, with chosen calls held and released in another order, the way the Rust connection lock allows.

**SAVE-6 Writes don't wait for a network.** No database read or write SHALL pause because the system reports it is offline. Life DB is local (NFR-2): its queries and mutations never need a network.

## 4. Changes to earlier requirements

- **JRN-4 Autosave:** *…and nothing typed is lost on close **or on Lock now** (SAVE-1).*
- **LOCK-7 Lock now:** *The app first saves pending changes (SAVE-1), then closes the database, clears the key from memory and shows the lock screen. If something can't be saved within 3 seconds, it stays unlocked and says why.*
- **ENT-1 / ENT-2:** logging, changing and clearing a value are written in the order made, and the screen always ends showing what was saved (SAVE-2..4). V1 design §6.1's rollback to a snapshot is replaced by a reload of the record (SAVE-4).
- **DUTY-7 Checking:** the same as ENT-1 and ENT-2 for duty checks.

## 5. Non-functional requirements

All earlier NFRs still apply.

- **NFR-34 Ordered writes stay instant.** With SAVE-2's ordering, NFR-1's budget (a save shown in under 50 ms) and NFR-33's (the same with many linked goals) SHALL still hold. Ten quick toggles of one cell SHALL all reach the database, in order, and end in the state of the last toggle.
