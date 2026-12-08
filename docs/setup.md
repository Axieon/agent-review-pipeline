# Setup guide

About an hour for the basics. You need: a GitHub repo with CI, CodeRabbit installed on it, the CodeRabbit CLI,
the GitHub CLI (`gh auth login`), Node 18+, and a coding agent that can run several sessions in separate git
worktrees (I use [Orca](https://orca.dev/) with Claude Code).

## 1. CodeRabbit
- Install the CodeRabbit GitHub app on the repo and add a `.coderabbit.yaml`; `examples/coderabbit.yaml` is a
  starting point for "many PRs from one account": no review on drafts or on every push, auto-approval once all threads
  are resolved.
- Install the CodeRabbit CLI and check it runs on a branch (`cr review --help`). Workers run it on every push that
  changes code. It has its own allowance, separate from PR reviews.

## 2. The coordinator
- Open one agent session at the project root and paste `starter-prompt.md` (fill in the brackets).
- Let it write `docs/process.md` from `docs/process-template.md` with you. Read it; it is the contract for every agent.

## 3. Workers and the reviewer
- For each task the coordinator writes a brief from `templates/brief.md` and starts a worker in a new worktree with
  "Read <brief path> first".
- Start one reviewer session (read-only) with the second-look rules from `templates/second-look.md`.
- Agents message each other with your tool's messaging (Orca: `orca orchestration send`) or through files.

## 4. The review queue
- Copy `examples/queue.json` to `.review-queue/queue.json` (keep `.review-queue/` out of git) and list your open PRs.
- `node scripts/review-queue.mjs status` shows each PR as READY or waiting, with the reasons.
- The reviewer writes its verdicts to `.review-queue/second-look/<repo>-<pr>.json` (`examples/second-look-record.json`).
- `node scripts/review-queue.mjs next --dry-run` shows what it would book. Without `--dry-run` it waits for the slot,
  posts `@coderabbitai review`, waits for the review, writes the findings to `.review-queue/findings/` and exits.
- To message the worker that owns the PR, pass a command template, for example:
  `--notify 'orca orchestration send --to {session} --subject "{subject}" --body-file {file}'`.
- The coordinator starts `next` again after each exit (exit 3 = nothing ready, 4 = one is already running).
- `--slot-minutes 60` is the default spacing between reviews. Lower it if your plan allows more reviews per hour.
- Run the tests with `node --test scripts/review-queue.test.mjs`.

## 5. The hourly round
Tell the coordinator to make a round every hour: agents (stuck, dead, near 60% context), messages, the queue,
merges that are clean, the board, a short status for you. Claude Code's `/loop` or a cron-style scheduler works.

## 6. Grow the rules
Every time something goes wrong, ask the coordinator for a rule that would have prevented it, with the date and the
reason, and add it to `docs/process.md`. That file is where the quality comes from.
