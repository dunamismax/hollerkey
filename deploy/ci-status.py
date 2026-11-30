#!/usr/bin/env python3
"""Has GitHub's CI passed for a commit? (P0.4, ported from RiverMind Poker)

    python3 -I deploy/ci-status.py COMMIT

Prints one line saying what it found and exits 0 when CI passed COMMIT,
pushed to `main`, in the Test workflow (.github/workflows/test.yml): its
`changes` job, which reads the push's diff, and its `quick` job, which runs
what deploy/update.sh would otherwise run again on this host (check, lint,
Vitest with the database tests, the build). The browser jobs (`e2e (…)`), and
later `voice` and `ios`, test what a deploy does not repeat, so they do not
decide whether the host's suites run (P1.0).

A required job skipped by the `changes` job (a push that changed only text,
or only the app) counts as passed when the nearest earlier commit on main
with a Test run passed: the code is the same, so its verdict carries over.
Up to MAX_HOPS parents are followed.

Exits 1 when CI has not passed: a job failed or was cancelled, the run is
queued or still running, there is no run for the commit, or GitHub could not
be read (no network, an API error, a rate limit). update.sh then runs the
suites as before, so an answer of 1 is always the safe one.

The repository is public, so no token is needed, but GitHub allows an address
60 requests an hour without one: a check makes two, three more for each
parent a skipped job sends it to, and a wait one more every 90 seconds once
the run is known. GITHUB_TOKEN, when set, is sent and raises
that limit. HOLLERKEY_CI_API names another API root (to simulate GitHub being
away), HOLLERKEY_CI_JOBS other required jobs (space-separated), and
HOLLERKEY_CI_WAIT a number of seconds to wait for a run that is still going
before answering.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

REPOSITORY = "dunamismax/hollerkey"
WORKFLOW = ".github/workflows/test.yml"
REQUIRED = ("changes", "quick")
# The job that decides which others run; never itself skipped.
CHANGES = "changes"
POLL_SECONDS = 90
MAX_HOPS = 5


class Unreadable(Exception):
    """GitHub could not be read."""


def get(api: str, path: str) -> dict:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "hollerkey-deploy",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token := os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(f"{api}/repos/{REPOSITORY}/{path}", headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        limited = error.headers.get("X-RateLimit-Remaining") == "0"
        raise Unreadable(
            f"GitHub's API answered {error.code}" + (" (its rate limit is used up)" if limited else "")
        ) from error
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        reason = getattr(error, "reason", error)
        raise Unreadable(f"GitHub's API could not be reached ({reason})") from error
    except ValueError as error:
        raise Unreadable("GitHub's API answered with something other than JSON") from error


def find_run(api: str, commit: str) -> dict | None:
    """The newest Test run for `commit`'s push to main, or None."""
    runs = get(api, f"actions/runs?head_sha={commit}&branch=main&event=push&per_page=20")
    runs = [run for run in runs.get("workflow_runs", []) if run.get("path") == WORKFLOW]
    # A re-run keeps its id and counts attempts; two runs for one push are rare,
    # and the newest decides.
    return max(runs, key=lambda run: (run.get("created_at", ""), run.get("run_attempt", 0)), default=None)


def status(
    api: str, commit: str, required: tuple[str, ...], run: dict | None = None
) -> tuple[bool | str | None, str, dict | None]:
    """(True, why, run) passed; (False, …) failed for good; (None, …) not decided
    yet; ("skipped", …) passed or skipped, with at least one skipped."""
    run = run or find_run(api, commit)
    if run is None:
        return None, f"no {WORKFLOW} run on main for {commit[:12]} yet", None
    url = run.get("html_url", f"run {run.get('id')}")
    jobs = get(api, f"actions/runs/{run['id']}/jobs?filter=latest&per_page=100").get("jobs", [])
    by_name = {job.get("name"): job for job in jobs}
    waiting, skipped = [], []
    for name in required:
        job = by_name.get(name)
        if job is None:
            if run.get("status") == "completed":
                return False, f"{url} has no {name!r} job", run
            waiting.append(name)
        elif job.get("status") != "completed":
            waiting.append(name)
        elif job.get("conclusion") == "skipped" and name != CHANGES:
            skipped.append(name)
        elif job.get("conclusion") != "success":
            return False, f"{url}: job {name!r} ended {job.get('conclusion')}", run
    if waiting:
        return None, f"{url}: {', '.join(waiting)} still running", run
    if skipped:
        # Only the changes job skips the others, and only once it has passed.
        changes = by_name.get(CHANGES)
        if not changes or changes.get("conclusion") != "success":
            return False, f"{url}: {', '.join(skipped)} skipped without a passing {CHANGES!r} job", run
        return "skipped", f"{url}: {', '.join(skipped)} skipped", run
    return True, f"{url}: {', '.join(required)} passed", run


def inherited(api: str, commit: str, required: tuple[str, ...]) -> tuple[bool | None, str]:
    """The verdict of the nearest earlier commit with a Test run, for a run whose
    required jobs were skipped because nothing they test changed."""
    for _ in range(MAX_HOPS):
        parents = get(api, f"commits/{commit}").get("parents", [])
        if not parents:
            return False, f"{commit[:12]} has no parent to take a verdict from"
        commit = parents[0]["sha"]
        if find_run(api, commit) is None:
            continue
        passed, why, _ = status(api, commit, required)
        if passed == "skipped":
            continue
        return passed, f"{why} (for {commit[:12]})"
    return False, f"no passing Test run within {MAX_HOPS} parents"


def main(argv: list[str]) -> int:
    if len(argv) != 2 or not re.fullmatch(r"[0-9a-f]{40}", argv[1]):
        print("usage: ci-status.py FULL_COMMIT_SHA", file=sys.stderr)
        return 2
    commit = argv[1]
    api = os.environ.get("HOLLERKEY_CI_API", "https://api.github.com").rstrip("/")
    required = tuple(os.environ.get("HOLLERKEY_CI_JOBS", " ".join(REQUIRED)).split()) or REQUIRED
    try:
        wait = max(0, int(os.environ.get("HOLLERKEY_CI_WAIT", "0")))
    except ValueError:
        wait = 0
    deadline = time.monotonic() + wait
    run = None
    while True:
        try:
            # Once the run is known, only its jobs are asked for again.
            passed, why, run = status(api, commit, required, run)
        except Unreadable as error:
            print(f"CI not read: {error}")
            return 1
        if passed is not None or time.monotonic() + POLL_SECONDS > deadline:
            break
        time.sleep(POLL_SECONDS)
    if passed == "skipped":
        try:
            earlier, earlier_why = inherited(api, commit, required)
        except Unreadable as error:
            print(f"CI not read: {error}")
            return 1
        why = f"{why}, and the code they test passed earlier: {earlier_why}" if earlier else f"{why}, and {earlier_why}"
        passed = bool(earlier)
    print(f"CI passed: {why}" if passed else f"CI not passed: {why}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
