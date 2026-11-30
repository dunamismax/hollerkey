# Upstream: RiverMind Poker

HollerKey's voice, crypto, server, deploy, test and CI foundation came from the owner's RiverMind Poker (`/Users/sawyer/github/rivermind-poker`), which keeps changing. This file records how far HollerKey has reviewed it, and what became of each relevant commit, so a fix or a hard-won pitfall there is not missed here.

**Last reviewed:** `6f96ec8` (2026-11-30, "Add P6A.18: the owner deletes tables, and unused tables close after six hours").

## How to check

During **Orient** (AGENTS.md section 2), from the repository root:

```sh
scripts/upstream-check.sh
```

It reads the RiverMind checkout beside this one (`RIVERMIND_DIR` names another) and lists every commit after **Last reviewed** that touches a path HollerKey inherited (the voice and crypto stack, the server skeleton, deploy, the test harness, CI, the app's API and build scripts, `AGENTS.md` and `CONTRIBUTING.md`), with the paths it touched, then the remaining commits by subject alone. It changes nothing in either repository and never fetches; run `git -C ../rivermind-poker fetch` first if that checkout may be behind.

For each listed commit, add a line below, newest review first: its short hash, subject, and one of

- **ported**: HollerKey has it now, with the HollerKey commit or step (`P1.4`) that carries it;
- **skipped**: it does not apply here, and why in a few words (poker only, a RiverMind host detail);
- **deferred**: it applies, but to a step not built yet; name the step, and add a line to that step in `BUILD.md` when it matters there.

A commit outside the inherited paths needs a line only when it carries something HollerKey should mirror, such as a process step in RiverMind's `BUILD.md`. Then move **Last reviewed** to the newest commit you triaged and commit this file with the work it caused, or alone. When nothing is listed, move **Last reviewed** forward anyway and skip the ledger line.

## Ledger

### Reviewed 2026-11-30 (run 5): `b59167f`..`6f96ec8`

Nothing listed: the three commits (`5316f11`, `ad686a9`, `6f96ec8`) record RiverMind's P6A.17 and add its P6A.18 (closing a poker table), and touch no inherited path.

### Reviewed 2026-11-30 (run 4): `88f1a44`..`b59167f`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `8a55d19` | Split CI into a quick job and jobs a push calls for (P6A.17) | **ported** already as HollerKey `P1.0` (`b463eb8`, from the plan in `cd34c3e`): the quick job a deploy relies on, browser and voice jobs beside it, `scripts/ci-changes.sh` on the diff, and `ci-status.py` taking a skipped job's result from the nearest earlier run. RiverMind's script is Python (`.github/ci-changes.py`); HollerKey's stays shell. |
| `b59167f` | Test ci-changes.py's diff in a repository of its own (P6A.17) | **skipped**: it tests how RiverMind's Python script reads git itself. HollerKey's `ci-changes.sh` reads a file list on standard input, which the workflow makes with `git diff`, and `ci-changes.test.sh` checks the rules on fixed lists. |

### Reviewed 2026-11-30 (run 3): `08b9236`..`88f1a44`

Nothing listed: the three commits (`7cac231`, `5b8298e`, `88f1a44`) record RiverMind's P6A.16, its UI tests and its TestFlight build 6, and touch no inherited path.

### Reviewed 2026-11-30 (run 2): `34ba6be`..`08b9236`

Starting point: `34ba6be` ("Ask GitHub less often while a deploy waits for CI", P6A.14). HollerKey's `deploy/ci-status.py` was ported at `P0.4` after it, so it already asks once for the run and then every 90 seconds for its jobs, and sends `GITHUB_TOKEN` when set. Database tests on one clone per Vitest worker (P6A.15, `b223a5b`) were ported at `P0.3`.

| Commit | Subject | Outcome |
| --- | --- | --- |
| `6f9ac49` | Add P6A.16: time to read a showdown, and bots that pause naturally | **skipped**: poker pacing. |
| `cd34c3e` | Add P6A.17: CI fast enough for a deploy to rely on | **ported** as `P1.0` (the owner asked for it on 2026-11-30): a quick CI job a deploy relies on, browser jobs beside it, path filters, skipped jobs passing `ci-status.py`. |
| `b1ecdcc` | Record P6A.14 and P6A.15 and their deploys | **ported** already: both steps' changes are in HollerKey's `P0.3` and `P0.4` (see above). |
| `a8bad96` | Claim P6A.16 | **skipped**: tracker only. |
| `65d0fd5` | Pace the tables naturally and show a runout a street at a time (P6A.16) | **skipped**: poker pacing and runouts; its `AGENTS.md` lines are about tables and bots. |
| `59b3397` | App build 6: the runout a street at a time (P6A.16) | **skipped**: a poker app build. |
| `ba38350` | Leave the app's UI tests and TestFlight builds to the coordinator | **ported** as HollerKey `e91d191` (AGENTS.md section 4). |
| `08b9236` | Leave deploys between build runs to the coordinator (D-21) | **ported** as HollerKey `b39517a` and `ce2d56c` (AGENTS.md sections 3, 4 and 10, D-15). |
