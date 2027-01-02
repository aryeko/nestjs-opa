# Results

Measured on 30 and 31 December 2026 with version 0.1.1 of the packages. [The README](README.md) explains the contenders and how to run this yourself.

## In short

`nestjs-spicedb-sync` keeps permissions right when things fail. Among permission servers, `nestjs-spicedb` is the fastest for a page of checks and about level for one check, and it handles the fewest requests per second. With its defaults, a user who loses access can still get in for about 5 seconds, and with `fullyConsistent` for milliseconds.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/sync-dark.svg">
  <img src="charts/sync-light.svg" alt="Wrong permissions left after 6 runs of each failure. SpiceDB down: 4,830 when written after the commit, 0 with nestjs-spicedb-sync. App killed: 20 and 0.">
</picture>

**Where it does well**

- **No lost changes.** In 12 runs with SpiceDB down or an app killed, SpiceDB ended up matching the database every time. Writing to SpiceDB after the commit left 4,850 wrong permissions in the same tests.
- **No measurable overhead.** One check takes 3.06 ms at p95, against 3.05 ms with SpiceDB's own client.
- **Pages.** Checking 50 documents takes 9.07 ms at p95, against 20.7 ms with OpenFGA and 23.6 ms with Permify.
- **More data.** p95 is the same at 10,000 and at 1,000,000 relationships.

**Where others do better**

- **Losing access.** With our defaults, a user still got in for up to 5.3 seconds. With `fullyConsistent` it was 13 ms at most. Permify, OpenFGA without its cache, and SQL showed no delay. OpenFGA with its cache took up to 7.6 seconds.
- **One check.** OpenFGA is slightly faster, at 2.88 ms. Permify has a better median, at 0.95 ms against 1.42 ms, and a worse p95.
- **Checks without a permission server.** SQL, Cerbos and Casbin are faster, for one check and for a page. They [work differently](#three-ways-to-check).
- **Requests per second.** One SpiceDB server stopped at 2,000 to 3,000 here, and more app instances didn't change that. OpenFGA reached 3,000, 6,000 with its caches on, and Permify 16,000. SQL, Cerbos and Casbin went higher too.
- **With OPA.** `nestjs-spicedb-opa` asks OPA once per document, so a page of 50 takes 21.7 ms.
- **New grants.** With `fullyConsistent` reads, a new grant takes 1.55 ms to work with the sync package, against 1.24 ms when written after the commit.

## Three ways to check

The contenders don't all solve the same problem, so compare them within their group first.

| Group                       | Contenders                | Where the relationships are                   | What to know                                                                                                                           |
| --------------------------- | ------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Permission servers          | SpiceDB, OpenFGA, Permify | In a server that any number of apps can share | The app must send every change to the server, which is what `nestjs-spicedb-sync` does. Answers from a cache can be a few seconds old. |
| The app's own database      | SQL, Cerbos, CASL         | In the app's own tables, read for each check  | Always up to date, with nothing to keep in sync. Other apps need access to the same tables.                                            |
| A copy in each app's memory | Casbin                    | In the memory of every app instance           | A check needs no network at all. Each instance must learn about every change, and hold everything.                                     |

**Casbin's speed is a best case.** In the speed tests it loads every relationship once, when the app starts, and never again. A real app has to tell every instance about each change. [With Casbin's own Redis watcher](#when-permissions-change), which reloads everything, a user still got in for up to 6.5 seconds after losing access, and other requests took seconds. With hand-written messages for each change, there was no delay.

**No permissions changed during the speed tests.** That also flatters the caches in the permission servers, including SpiceDB's, which is on by default. [A separate test](#when-permissions-change) shows what happens when they do.

## Setup

One Apple M5 Max with 18 cores, running Docker Desktop with all 18 cores and 25 GB of memory. The load generator had 3 cores, each app instance 1, the engine 4 and Postgres 4. SpiceDB (for reads), OpenFGA and Permify could each open 20 connections to Postgres. With SQL, CASL and Cerbos, the app reads from Postgres itself, and each app instance could open 20. With 4 instances that makes 80, which may help them in the scale test.

The times were measured at 200 checks per second, and 20 per second for pages. The highest rate was found by raising the rate every 5 seconds. Such short steps make results near the limit vary.

SpiceDB 1.58.0, OpenFGA 1.23.1, Permify 1.7.6, Cerbos 0.58.0, OPA 1.22.4, Postgres 17 and Node 24. Requests and scale ran on commit `a11ba34`, and sync on `b17c23a`, both in [#23](https://github.com/aryeko/nestjs-spicedb/pull/23). The test with changing permissions ran on `bc418cd`, in [#26](https://github.com/aryeko/nestjs-spicedb/pull/26).

A macOS process used about 60 to 70% of one core during all runs, so it affected every contender alike. [What this can't show](README.md#what-it-cant-show) applies too: one machine, almost no network delay and no clusters.

The tables show the median, with the lowest and highest round in brackets. 🥇, 🥈 and 🥉 mark the best three medians of each group, in each column for speed and rate. Equal numbers share a place. Casbin is alone in its group, and `none` lets everyone in, so they get no medals. Where the ranges overlap, the order could change in another run.

## Requests, 1,000,000 relationships

5 rounds.

### One check, ms per request

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/check-dark.svg">
  <img src="charts/check-light.svg" alt="p95 for one check, in ms: Casbin 0.81, SQL 1.14, Cerbos 2.30, OpenFGA 2.88, SpiceDB client 3.05, nestjs-spicedb 3.06, OpenFGA cached 3.15, Permify with a bigger cache 3.16, Permify 3.65, nestjs-spicedb with OPA 3.86, CASL 4.66.">
</picture>

| Contender                       | p50                    | p95                    | p99                    | Highest rate with p99 under 50 ms | Errors |
| ------------------------------- | ---------------------- | ---------------------- | ---------------------- | --------------------------------- | ------ |
| none                            | 0.26 (0.23 to 0.27)    | 0.64 (0.60 to 0.67)    | 1.25 (1.14 to 1.41)    | 8000                              | 0      |
| **Permission servers**          |                        |                        |                        |                                   |        |
| openfga                         | 1.28 (1.27 to 1.29)    | 2.88 (2.84 to 2.91) 🥇 | 4.13 (4.02 to 4.35) 🥇 | 3000                              | 0      |
| spicedb-raw                     | 1.40 (1.39 to 1.41)    | 3.05 (3.04 to 3.10) 🥈 | 4.73 (4.69 to 4.92)    | 3000                              | 0      |
| nestjs-spicedb                  | 1.42 (1.39 to 1.43)    | 3.06 (3.01 to 3.12) 🥉 | 4.72 (4.63 to 4.97) 🥉 | 3000                              | 0      |
| spicedb-raw-bulk                | 1.42 (1.41 to 1.44)    | 3.09 (3.05 to 3.16)    | 5.03 (4.82 to 5.04)    | 3000                              | 0      |
| nestjs-spicedb-fresh            | 1.53 (1.51 to 1.55)    | 3.14 (3.12 to 3.22)    | 4.93 (4.76 to 5.22)    | 2000                              | 0      |
| openfga-cached                  | 1.21 (1.21 to 1.23) 🥉 | 3.15 (3.08 to 3.23)    | 4.50 (4.40 to 4.98) 🥈 | 6000 🥇                           | 0      |
| permify-cached                  | 0.91 (0.91 to 0.92) 🥇 | 3.16 (2.95 to 3.21)    | 6.82 (6.72 to 6.97)    | 5000 🥈                           | 0      |
| permify                         | 0.95 (0.93 to 1.00) 🥈 | 3.65 (3.48 to 3.73)    | 7.13 (6.88 to 7.31)    | 5000 🥈                           | 0      |
| nestjs-spicedb-opa              | 1.70 (1.68 to 1.72)    | 3.86 (3.85 to 4.01)    | 8.54 (8.00 to 8.63)    | 1000                              | 0      |
| **The app’s own database**      |                        |                        |                        |                                   |        |
| sql                             | 0.46 (0.38 to 0.48) 🥇 | 1.14 (1.11 to 1.22) 🥇 | 2.13 (2.05 to 2.56) 🥇 | 8000 🥇                           | 0      |
| cerbos                          | 0.80 (0.77 to 0.85) 🥈 | 2.30 (2.15 to 2.39) 🥈 | 4.43 (4.11 to 4.52) 🥈 | 6000 🥈                           | 0      |
| casl                            | 4.00 (3.98 to 4.03) 🥉 | 4.66 (4.54 to 4.88) 🥉 | 5.56 (5.30 to 5.76) 🥉 | 500 🥉                            | 0      |
| **A copy in each app’s memory** |                        |                        |                        |                                   |        |
| casbin                          | 0.30 (0.27 to 0.37)    | 0.81 (0.73 to 0.90)    | 1.72 (1.30 to 2.55)    | 8000                              | 0      |

8000 is the highest rate this test asks for, so contenders that reached it may go higher.

### By depth, and a page of 50, p95 in ms

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/page-dark.svg">
  <img src="charts/page-light.svg" alt="p95 for a page of 50 checks, in ms: SQL 3.67, Casbin 4.03, Cerbos 8.04, nestjs-spicedb 9.07, CASL 9.55, SpiceDB client 10.3, OpenFGA 20.7, nestjs-spicedb with OPA 21.7, Permify 23.6 with either cache, OpenFGA cached 27.8.">
</picture>

| Contender                       | 1 folder               | 3 folders              | 10 folders             | Page of 50             |
| ------------------------------- | ---------------------- | ---------------------- | ---------------------- | ---------------------- |
| none                            | 0.60 (0.57 to 0.77)    | 0.59 (0.56 to 1.09)    | 0.58 (0.53 to 0.82)    | 1.14 (1.04 to 1.81)    |
| **Permission servers**          |                        |                        |                        |                        |
| openfga                         | 1.96 (1.73 to 2.13) 🥈 | 2.12 (2.00 to 2.20) 🥇 | 2.88 (2.78 to 2.91) 🥈 | 20.7 (20.2 to 21.1)    |
| spicedb-raw                     | 1.96 (1.86 to 2.17) 🥈 | 2.21 (2.13 to 2.25)    | 3.04 (2.96 to 3.17)    | 10.3 (8.84 to 10.4) 🥉 |
| nestjs-spicedb                  | 1.95 (1.89 to 2.07) 🥇 | 2.15 (2.02 to 2.20) 🥉 | 3.05 (3.01 to 3.16)    | 9.07 (8.73 to 10.5) 🥇 |
| spicedb-raw-bulk                | 1.96 (1.91 to 1.99) 🥈 | 2.17 (2.08 to 2.23)    | 3.10 (3.08 to 3.19)    | 10.3 (10.1 to 10.5) 🥉 |
| nestjs-spicedb-fresh            | 2.02 (2.01 to 2.14)    | 2.24 (2.21 to 2.34)    | 3.24 (3.12 to 3.37)    | 9.28 (8.91 to 9.84) 🥈 |
| openfga-cached                  | 2.03 (1.87 to 2.13)    | 2.23 (2.12 to 2.25)    | 3.11 (3.06 to 3.15)    | 27.8 (24.7 to 28.8)    |
| permify-cached                  | 2.33 (1.86 to 2.36)    | 2.12 (2.06 to 2.22) 🥇 | 2.60 (2.53 to 2.84) 🥇 | 23.6 (23.1 to 24.2)    |
| permify                         | 4.48 (4.35 to 5.05)    | 4.27 (4.17 to 4.36)    | 3.00 (2.87 to 3.10) 🥉 | 23.6 (23.4 to 27.1)    |
| nestjs-spicedb-opa              | 2.53 (2.40 to 2.63)    | 2.82 (2.67 to 2.89)    | 4.22 (4.08 to 4.36)    | 21.7 (21.5 to 22.4)    |
| **The app’s own database**      |                        |                        |                        |                        |
| sql                             | 1.00 (0.96 to 1.13) 🥇 | 1.03 (0.99 to 1.20) 🥇 | 1.03 (0.99 to 1.26) 🥇 | 3.67 (3.36 to 3.88) 🥇 |
| cerbos                          | 2.28 (2.09 to 2.42) 🥈 | 2.22 (1.92 to 2.41) 🥈 | 2.33 (2.07 to 2.35) 🥈 | 8.04 (7.28 to 8.81) 🥈 |
| casl                            | 4.55 (4.48 to 4.94) 🥉 | 4.59 (4.50 to 4.66) 🥉 | 4.63 (4.56 to 4.91) 🥉 | 9.55 (9.19 to 10.2) 🥉 |
| **A copy in each app’s memory** |                        |                        |                        |                        |
| casbin                          | 0.72 (0.71 to 0.81)    | 0.75 (0.66 to 0.77)    | 0.73 (0.65 to 0.74)    | 4.03 (3.84 to 5.17)    |

### Memory after the run, MiB

| Contender                       | App | Engine              |
| ------------------------------- | --- | ------------------- |
| none                            | 104 |                     |
| **Permission servers**          |     |                     |
| openfga                         | 382 | openfga 267         |
| spicedb-raw                     | 385 | spicedb 584         |
| nestjs-spicedb                  | 395 | spicedb 630         |
| spicedb-raw-bulk                | 371 | spicedb 647         |
| nestjs-spicedb-fresh            | 390 | spicedb 551         |
| openfga-cached                  | 387 | openfga-cached 368  |
| permify-cached                  | 255 | permify-cached 263  |
| permify                         | 255 | permify 95          |
| nestjs-spicedb-opa              | 553 | spicedb 534, opa 49 |
| **The app’s own database**      |     |                     |
| sql                             | 109 |                     |
| cerbos                          | 365 | cerbos 56           |
| casl                            | 203 |                     |
| **A copy in each app’s memory** |     |                     |
| casbin                          | 789 |                     |

## Scale

3 rounds.

### p95 per check in ms, by number of relationships

| Contender                       | 10,000                 | 100,000                | 1,000,000              |
| ------------------------------- | ---------------------- | ---------------------- | ---------------------- |
| **Permission servers**          |                        |                        |                        |
| nestjs-spicedb                  | 3.08 (3.03 to 3.08) 🥉 | 3.07 (3.04 to 3.07) 🥉 | 3.04 (3.02 to 3.06) 🥈 |
| openfga                         | 2.77 (2.75 to 2.81) 🥈 | 2.94 (2.84 to 2.96) 🥇 | 2.91 (2.84 to 3.02) 🥇 |
| openfga-cached                  | 2.45 (2.42 to 2.55) 🥇 | 3.04 (3.03 to 3.08) 🥈 | 3.14 (3.03 to 3.15) 🥉 |
| permify                         | 3.47 (3.45 to 3.71)    | 3.53 (3.49 to 3.95)    | 4.08 (3.96 to 4.15)    |
| **The app’s own database**      |                        |                        |                        |
| casl                            | 1.29 (1.25 to 1.30) 🥈 | 1.92 (1.86 to 1.99) 🥈 | 4.76 (4.60 to 4.85) 🥉 |
| cerbos                          | 2.42 (2.30 to 2.44) 🥉 | 2.41 (2.31 to 2.43) 🥉 | 2.17 (2.16 to 2.34) 🥈 |
| sql                             | 1.13 (1.09 to 1.13) 🥇 | 1.11 (1.06 to 1.13) 🥇 | 1.10 (1.08 to 1.19) 🥇 |
| **A copy in each app’s memory** |                        |                        |                        |
| casbin                          | 0.74 (0.72 to 0.76)    | 0.77 (0.76 to 0.77)    | 0.74 (0.70 to 0.79)    |

### App memory in MiB, by number of relationships

| Contender                       | 10,000 | 100,000 | 1,000,000 |
| ------------------------------- | ------ | ------- | --------- |
| **Permission servers**          |        |         |           |
| nestjs-spicedb                  | 309    | 304     | 282       |
| openfga                         | 319    | 268     | 281       |
| openfga-cached                  | 316    | 279     | 320       |
| permify                         | 238    | 175     | 173       |
| **The app’s own database**      |        |         |           |
| casl                            | 136    | 138     | 106       |
| cerbos                          | 337    | 347     | 334       |
| sql                             | 83     | 84      | 84        |
| **A copy in each app’s memory** |        |         |           |
| casbin                          | 142    | 172     | 798       |

### Highest rate with p99 under 50 ms, by app instances

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/rate-dark.svg">
  <img src="charts/rate-light.svg" alt="Highest requests per second with 4 app instances: Casbin, SQL and Permify 16,000, Cerbos 12,000, OpenFGA cached 6,000, OpenFGA 3,000, nestjs-spicedb 2,000, CASL 500.">
</picture>

| Contender                       | 1       | 2        | 4        |
| ------------------------------- | ------- | -------- | -------- |
| **Permission servers**          |         |          |          |
| nestjs-spicedb                  | 2000    | 2000     | 2000     |
| openfga                         | 3000 🥉 | 3000 🥉  | 3000 🥉  |
| openfga-cached                  | 6000 🥈 | 6000 🥈  | 6000 🥈  |
| permify                         | 8000 🥇 | 12000 🥇 | 16000 🥇 |
| **The app’s own database**      |         |          |          |
| casl                            | 500 🥉  | 500 🥉   | 500 🥉   |
| cerbos                          | 6000 🥈 | 8000 🥈  | 12000 🥈 |
| sql                             | 8000 🥇 | 16000 🥇 | 16000 🥇 |
| **A copy in each app’s memory** |         |          |          |
| casbin                          | 8000    | 16000    | 16000    |

The highest rate asked for is 8000 with 1 instance and 16000 with more. `nestjs-spicedb` and `permify` with 1 instance sit right at the limit, so they differ from the request test, which found 3000 and 5000. Pushed past its limit, SpiceDB used up to about 3 of its 4 cores, and what holds it back is not known yet.

## When permissions change

3 rounds, with 1,000,000 relationships and 4 app instances. Documents were shared with users and taken away again, about once a second, while the users kept trying on every instance. [The README](README.md#when-permissions-change) explains what each contender does with a change.

An answer is outdated if its request was sent after the app confirmed the change. The times are for the slowest instance. Every change took effect in the end, and the other requests got no wrong answers. There are no medals here, because most contenders share the first place.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/changes-dark.svg">
  <img src="charts/changes-light.svg" alt="Longest time a user still got in after losing access, in ms: OpenFGA 0, Permify 0 with either cache, nestjs-spicedb with fullyConsistent 13, nestjs-spicedb 5,328, OpenFGA cached 7,644, SQL 0, Casbin with a message per change 0, Casbin with a full reload 6,493.">
</picture>

### How long a user still gets in after losing access, ms

| Contender                       | Revokes | Followed by an outdated answer | p50    | p95    | Longest |
| ------------------------------- | ------- | ------------------------------ | ------ | ------ | ------- |
| **Permission servers**          |         |                                |        |        |         |
| openfga                         | 240     | 0%                             | 0.00   | 0.00   | 0.00    |
| permify                         | 241     | 0%                             | 0.00   | 0.00   | 0.00    |
| permify-cached                  | 242     | 0%                             | 0.00   | 0.00   | 0.00    |
| nestjs-spicedb-fresh            | 241     | 48%                            | 0.00   | 4.66   | 13.0    |
| nestjs-spicedb                  | 223     | 100%                           | 2893.1 | 5019.4 | 5328.3  |
| openfga-cached                  | 180     | 100%                           | 5148.9 | 7514.7 | 7644.4  |
| **The app’s own database**      |         |                                |        |        |         |
| sql                             | 241     | 0%                             | 0.00   | 0.00   | 0.00    |
| **A copy in each app’s memory** |         |                                |        |        |         |
| casbin-messages                 | 242     | 0%                             | 0.00   | 0.00   | 0.00    |
| casbin-reload                   | 178     | 100%                           | 4199.7 | 5909.8 | 6493.3  |

### How long a user is still kept out after getting access, ms

| Contender                       | Grants | Followed by an outdated answer | p50    | p95    | Longest |
| ------------------------------- | ------ | ------------------------------ | ------ | ------ | ------- |
| **Permission servers**          |        |                                |        |        |         |
| openfga                         | 240    | 0%                             | 0.00   | 0.00   | 0.00    |
| permify                         | 241    | 0%                             | 0.00   | 0.00   | 0.00    |
| permify-cached                  | 242    | 0%                             | 0.00   | 0.00   | 0.00    |
| nestjs-spicedb-fresh            | 241    | 48%                            | 0.00   | 5.05   | 51.3    |
| nestjs-spicedb                  | 223    | 100%                           | 3050.6 | 5214.0 | 5434.0  |
| openfga-cached                  | 180    | 100%                           | 4517.7 | 9438.4 | 9955.6  |
| **The app’s own database**      |        |                                |        |        |         |
| sql                             | 241    | 0%                             | 0.00   | 0.00   | 0.00    |
| **A copy in each app’s memory** |        |                                |        |        |         |
| casbin-messages                 | 242    | 0%                             | 0.00   | 0.00   | 0.00    |
| casbin-reload                   | 178    | 100%                           | 4061.2 | 5778.7 | 6453.0  |

### Time per change, and p95 of other requests, ms

| Contender                       | Change p50 | Change p95 | Requests before     | Requests during           |
| ------------------------------- | ---------- | ---------- | ------------------- | ------------------------- |
| **Permission servers**          |            |            |                     |                           |
| permify                         | 2.11       | 7.31       | 3.42 (3.27 to 3.46) | 4.87 (4.78 to 5.23)       |
| permify-cached                  | 2.12       | 8.28       | 3.63 (3.06 to 3.66) | 4.89 (4.84 to 5.29)       |
| openfga                         | 2.55       | 8.46       | 4.63 (4.19 to 4.77) | 4.03 (4.03 to 4.36)       |
| openfga-cached                  | 2.59       | 10.7       | 4.43 (4.24 to 4.61) | 4.20 (4.16 to 4.26)       |
| nestjs-spicedb-fresh            | 2.92       | 8.13       | 4.63 (4.53 to 5.06) | 4.36 (4.11 to 4.37)       |
| nestjs-spicedb                  | 2.97       | 7.03       | 4.57 (4.32 to 5.16) | 4.18 (4.13 to 4.41)       |
| **The app’s own database**      |            |            |                     |                           |
| sql                             | 1.39       | 3.15       | 3.06 (3.03 to 3.11) | 2.63 (2.54 to 2.66)       |
| **A copy in each app’s memory** |            |            |                     |                           |
| casbin-messages                 | 1.96       | 9.17       | 2.69 (2.63 to 2.77) | 2.25 (2.23 to 2.31)       |
| casbin-reload                   | 1960.3     | 5056.0     | 2.71 (2.44 to 2.79) | 3939.5 (3775.5 to 4241.7) |

- **`nestjs-spicedb`** reads a snapshot that SpiceDB keeps for a few seconds, which is its default and [can be turned off](../packages/nestjs-spicedb/README.md#freshness).
- **`nestjs-spicedb-fresh`** has it turned off with `fullyConsistent`. What remains is the moment between the commit, when the app confirms, and the sync that follows.
- **OpenFGA and Permify** get the change before the app confirms. Permify then showed no delay with either size of its cache, which is always on. OpenFGA's cache is off by default, and keeps old answers for seconds when it is on. If the app dies between the commit and that write, the change is lost. This test made nothing fail.
- **`casbin-reload`** loads all relationships again after each change. That blocks the app, so other requests took 3,940 ms at p95 instead of 2.71 ms.
- **`casbin-messages`** sends only the change, with code that isn't part of Casbin. An instance that misses a message stays wrong, which this test didn't try.

## Sync

`outbox` is `nestjs-spicedb-sync`. `after-commit` writes to SpiceDB once the transaction has committed, with 3 retries. `none` only saves to the database.

### Time per save, and until a new grant works, ms

5 rounds.

| Test    | Mode         | p50                 | p95                 | p99                 |
| ------- | ------------ | ------------------- | ------------------- | ------------------- |
| save    | after-commit | 0.92 (0.90 to 1.00) | 1.37 (1.31 to 1.43) | 1.88 (1.77 to 2.44) |
| save    | none         | 0.24 (0.23 to 0.25) | 0.39 (0.35 to 0.44) | 0.62 (0.52 to 0.74) |
| save    | outbox       | 0.58 (0.58 to 0.59) | 0.86 (0.82 to 0.91) | 1.38 (1.22 to 1.80) |
| visible | after-commit | 1.24 (1.22 to 1.25) | 1.66 (1.60 to 1.71) | 2.50 (2.17 to 3.04) |
| visible | outbox       | 1.55 (1.53 to 1.55) | 2.03 (1.97 to 2.37) | 3.36 (3.04 to 4.00) |

### After a failure, all rounds together

3 rounds. SpiceDB was down for 30 seconds, or an app was killed and restarted 5 times, while the apps kept saving.

| Failure      | Apps | Mode         | Rows  | Grants missing | Revoked but still working | Longest time to match, s |
| ------------ | ---- | ------------ | ----- | -------------- | ------------------------- | ------------------------ |
| app killed   | 1    | after-commit | 17328 | 10             | 6                         | never                    |
| app killed   | 1    | outbox       | 18679 | 0              | 0                         | 0.2                      |
| app killed   | 3    | after-commit | 59877 | 4              | 0                         | never                    |
| app killed   | 3    | outbox       | 62902 | 0              | 0                         | 0.4                      |
| none         | 1    | after-commit | 18814 | 0              | 0                         | 0.2                      |
| none         | 1    | outbox       | 20173 | 0              | 0                         | 0.3                      |
| none         | 3    | after-commit | 61832 | 0              | 0                         | 0.4                      |
| none         | 3    | outbox       | 65549 | 0              | 0                         | 0.4                      |
| spicedb down | 1    | after-commit | 6041  | 716            | 484                       | never                    |
| spicedb down | 1    | outbox       | 18212 | 0              | 0                         | 1.8                      |
| spicedb down | 3    | after-commit | 19888 | 2314           | 1316                      | never                    |
| spicedb down | 3    | outbox       | 60317 | 0              | 0                         | 6.0                      |

The time to match counts from the start of the comparison, a second or two after the apps stopped saving. "Never" means that it still didn't match after 60 seconds.
