# Benchmarks

Compares `nestjs-spicedb` with other ways to answer "may this user view this document?" in a NestJS app, and tests whether `nestjs-spicedb-sync` keeps SpiceDB right when things break.

Every contender runs in the same app, behind the same `@Can()` routes. Only [the engine](src/contenders) behind the policy changes:

| Name                                  |                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------- |
| `none`                                | Lets everyone in, to show what the route itself costs                       |
| `sql`                                 | One hand-written recursive query                                            |
| `casl`                                | [CASL](https://casl.js.org), with rules and documents loaded per request    |
| `casbin`                              | [Casbin](https://casbin.apache.org), with everything in the app's memory    |
| `cerbos`                              | [Cerbos](https://cerbos.dev), with relationships loaded and sent by the app |
| `openfga`, `openfga-cached`           | [OpenFGA](https://openfga.dev), as it comes and with its caches on          |
| `permify`, `permify-cached`           | [Permify](https://permify.co), as it comes and with a bigger cache          |
| `spicedb-raw`, `spicedb-raw-bulk`     | SpiceDB's own client, with a single check and with a bulk request for one   |
| `nestjs-spicedb`, `-fresh` and `-opa` | Our package, with its defaults, with `fullyConsistent`, and with OPA on top |

See [the results](RESULTS.md).

## Run it

You need Docker with at least 4 CPU cores and 16 GB of memory, and Node 22.13 or later. With 16 cores or more, each part gets several, and the test with 4 app instances means something.

```bash
pnpm install && pnpm build
cd benchmarks
pnpm bench requests   # time per check, by depth, pages of 50, highest rate
pnpm bench scale      # 1, 2 and 4 app instances, then more and more data
pnpm bench changes    # how long a user still gets in after losing access, with 4 app instances
pnpm bench sync       # what a save costs, and what is lost in a failure
```

Add `--quick` for a trial of a few minutes. An interrupted run continues where it stopped. It refuses to if the code or the machine has changed since, so that one report never mixes two setups: move `.data/results` away to start again. `--only=sql,nestjs-spicedb` picks contenders, and `scale --sizes=10000000` picks data sizes.

The report and the raw results are in `.data/results`. While it runs, [Grafana](http://localhost:3300) shows what every part is doing. Only this computer can open it, unless you start the benchmark with `GRAFANA_HOST=0.0.0.0`, which lets everyone on your network view it without a password. `pnpm bench open` opens it again later, and `pnpm bench down` removes everything, including the metrics.

## How it is measured

- **Same answers first.** Each contender must answer 10,500 checks and 300 pages correctly before it is timed, and k6 checks every answer after that. The right answers are worked out [without any contender](src/dataset.ts).
- **Same resources.** The app, the engine and Postgres each have [their own CPU cores](src/layout.ts). Only one engine runs at a time.
- **Fixed rate.** k6 sends requests on schedule, also when answers are slow.
- **Repeats.** Contenders take turns in a different order each round, and each starts cold and gets the same warm-up. The report shows the median, with the lowest and highest.

### When permissions change

`pnpm bench changes` shares documents with users and takes them away again, about once a second, while 4 app instances serve requests. The users keep trying on every instance. An answer counts as outdated if its request was sent after the app confirmed the change.

[Each contender](src/contenders/changing.ts) saves the share in the app's database, and then:

| Name                                        |                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------- |
| `sql`                                       | Nothing: checks read the same table                                                 |
| `casbin-reload`                             | Tells every instance to load everything again, with Casbin's own Redis watcher      |
| `casbin-messages`                           | Sends the change itself through Redis, with code that you write and maintain        |
| `openfga`, `permify` and the `-cached` ones | Writes to the engine before it confirms. A crash in between leaves the engine wrong |
| `nestjs-spicedb`, `nestjs-spicedb-fresh`    | Confirms at once. `nestjs-spicedb-sync` then sends the change, also after a crash   |

## What it can't show

Everything runs on one machine, so there is almost no network delay. A contender that needs two round trips per check, such as Cerbos with a database, would lose more in a real network. There is one engine and one Postgres, so this says nothing about clusters.

Is a contender set up badly? Please open an issue or a pull request.
