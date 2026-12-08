# Life DB V2.1 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V2.0.1's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V2.1 ships as **app version 1.2.2** through the updater. It has no data migration and no export format change.

| Phases | Contents |
| --- | --- |
| 36 | Connections engine: rules, factors, outcomes, comparison, strongest list |
| 37 | Connections tab: period default, strongest connections, Compare |
| 38 | Release |

---

## Phase 36 — Connections engine

- [x] 36.1 `connections.ts`: `ConnectionRules` and `DEFAULT_CONNECTION_RULES` (lags [0, 1], 14 days, 0.10, 5 results). [CORR-3, CORR-5]
- [x] 36.2 `factorDays` for every split: done, daily target, median (with the lopsided `null`), event names grouped, journal tags with unknown days. `outcomeDays` per type. Unit tests. [CORR-1, CORR-2]
- [x] 36.3 `compare` (score from `changeScore`, V2.0): lag pairing for any lag, averages and counts, score, status, direction, `closerToTarget`. Unit tests, including a lag of 3 and custom rules. [CORR-3, CORR-4, CORR-5, NFR-28]
- [x] 36.4 `strongestConnections`: no self-pairs, archived left out, one per pair, ties, top N. Unit tests. [CORR-7, NFR-28]
- [x] 36.5 `JournalRepository.tagDays(range)` with a Node-driver repository test. [CORR-1]

**✅ Done when:** every rule in design §2 has a passing unit test, results change only through `ConnectionRules`, and the functions return plain data with no UI types.

---

## Phase 37 — Connections tab

- [ ] 37.1 *Connections* tab after Overview, with the period picker; the last-90-days default when the URL has no period (not written to the URL); the cause note; the short-period message. [CORR-6, ANL-8]
- [ ] 37.2 Data loading: entries for the range plus one day, events overlapping it, `tagDays`, tags; memoised computation, chunked for long ranges, with a loading state. [CORR-6, NFR-27]
- [ ] 37.3 `connectionText.ts`: sentences per factor kind and lag (with the generic "n days later" form), units, "closer to / further from your target". Unit tests. [CORR-7, CORR-9]
- [ ] 37.4 *Strongest connections* list: up to 5 sentences, habit links, *Compare →* links, the empty state. [CORR-7]
- [ ] 37.5 *Compare*: When (grouped, archived marked), Look at (self excluded), Timing from the lag list; sentence, two text-labelled bars, verdict; choices in the URL. [CORR-8, CORR-9, NFR-29]
- [ ] 37.6 Component tests and axe. Perf test on the seeded dataset: 90 days under 500 ms, *All time* under 1.5 s, *Compare* under 100 ms. [NFR-7, NFR-27, NFR-29]

**✅ Done when:** with the seeded dataset, the Connections tab lists its strongest connections in plain sentences, a *Compare →* link opens the same comparison below, and any two things can be compared with a verdict.

---

## Phase 38 — V2.1 release

- [ ] 38.1 Version 1.2.2 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2]

**✅ Done when:** 1.2.2 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Factors and outcomes | CORR-1, CORR-2 | 36 |
| Lags and the rule | CORR-3, CORR-5 | 36, 37 |
| Comparison | CORR-4 | 36 |
| Connections tab | CORR-6..9 | 37 |
| Changed earlier requirements | ANL-8 | 37 |
| Non-functional | NFR-27..29 (plus earlier NFRs) | 36, 37 |
