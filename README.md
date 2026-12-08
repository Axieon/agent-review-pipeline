# agent-review-pipeline

![A pipeline from build to release: CodeRabbit CLI, a second look, a review queue and a CodeRabbit review before merge](docs/img/pipeline.png)

A small, generic kit for running AI coding agents like a team: a **coordinator** agent, **workers** in their own git
worktrees, a read-only **second-look reviewer**, and **CodeRabbit** PR reviews booked one at a time by a queue.

It comes from a solo founder's setup for a B2B SaaS, built with [Orca](https://orca.dev/) and
[CodeRabbit](https://www.coderabbit.ai). In 12 days that setup ran 248 CodeRabbit PR reviews on 143 PRs. 54% of
them needed only one review, and about 12 PRs were merged a day.

## Quick start

1. Install [CodeRabbit](https://www.coderabbit.ai) on your repo (see `examples/coderabbit.yaml`) and the CodeRabbit CLI.
2. Open a fresh agent session at your project root and paste [`starter-prompt.md`](starter-prompt.md).
3. Follow [`docs/setup.md`](docs/setup.md) for workers, the reviewer and the queue.
4. Try the queue without touching anything:
   ```bash
   mkdir -p .review-queue && cp examples/queue.json .review-queue/queue.json   # then edit owner, repos, PRs
   node scripts/review-queue.mjs status
   node scripts/review-queue.mjs next --dry-run
   ```

## What's inside

| Path | What it is |
|---|---|
| `starter-prompt.md` | Paste into a fresh coordinator agent to set up the workflow in your repo |
| `docs/setup.md` | The setup, step by step |
| `docs/process-template.md` | The rules every agent follows: roles, stages, gates, limits |
| `templates/brief.md` | A worker's brief: the task, the hard rules, the checks, the report |
| `templates/handover.md` | The note a worker writes at ~55–60% context for its fresh replacement |
| `templates/second-look.md` | The reviewer's note and verdict per commit |
| `scripts/review-queue.mjs` | Books CodeRabbit reviews one at a time, only for ready PRs (Node 18+, `gh`, no dependencies) |
| `scripts/review-queue.test.mjs` | Unit tests for the readiness rules (`node --test scripts/review-queue.test.mjs`) |
| `examples/` | A queue file, a second-look record, a `.coderabbit.yaml` |
| `docs/img/` | The diagram above and a 1280×640 social preview image |

## The review queue in one minute

CodeRabbit's PR-review allowance belongs to one account. If all your agents open PRs under your account, they
share it, and a request sent before a slot is free is lost. So nobody asks by hand. The script does it:

- `status` lists every PR as **READY** or **waiting** with the reasons: CI, conflict, the PRs it waits for, "already
  reviewed this commit", no clean second look, a hold.
- `next` picks the first ready PR (priority, then your order), waits for the slot, posts `@coderabbitai review`, waits
  for the review, saves the findings for the worker (and runs your `--notify` command), then exits.

It never merges, never approves and never posts anything else.

## Rules that paid off

- The CodeRabbit CLI on every code push: many findings are fixed before they cost a PR review.
- A second look before every CodeRabbit review: the reviewer checks your own rules (texts match the code, every case
  is named, checks happen after the lock).
- At most 4 open PRs: with more, every merge into dev means a dev merge, a CI run and a new second look on all the others.
- Hard rules (who sees what, what delete removes, concurrent requests) are decided in the brief, not in review rounds.
- Workers hand over at 55–60% context, with a written note.
- Every rule has a date and a reason.

## License

MIT
