# How work moves from a task to production (template)

Fill in the <angle brackets>, delete what you don't use. Every rule you add later gets a date and the reason.

## Roles
- **Owner** (human): asks for work, decides, checks on dev, says "release". Always decides: money, production secrets,
  DNS and security settings, destructive database changes, messages to customers.
- **Coordinator** (agent): board, briefs, worker sessions, review queue, merges into dev, releases, the hourly round.
- **Workers** (agents): one task per brief, each in its own git worktree and branch. Tests, CodeRabbit CLI, draft PRs,
  fix rounds. Never merge, never mark ready, never ask CodeRabbit.
- **Reviewer** (agent, read-only): a second look at every PR commit before CodeRabbit. Never pushes.

## Stages
1 Task (an issue) → 2 Brief → 3 Build → 4 Review (second look, queue, CodeRabbit) → 5 Merge into dev → 6 Owner check on dev → 7 Release.

## Reviews
- The CodeRabbit CLI runs on every push that changes code; its findings are fixed before the second look.
- Every commit that goes to CodeRabbit has a clean second look first.
- Only the queue runner asks for CodeRabbit reviews. Order: priority, then the queue file.
- A PR is ready when: CI green, no conflict, the PRs it builds on are merged and merged in, CodeRabbit hasn't
  reviewed this commit, the second look is clean, no hold.
- After a review: fix every valid finding in one push, reply in every thread, read the findings in the review body too.
- When every finding was fixed or answered and nothing was pushed since the last review: `@coderabbitai resolve`
  (top-level comment) instead of a new review.

## Limits
- At most <4> open PRs into dev. Release PRs don't count. Exception: a fix for something that breaks dev or CI for everyone.
- Split PRs over about 2,000 lines, or ones that mix a database change, screens and texts.
- New pages and flows get the owner's design check (screenshots: phone and desktop, light and dark) before review.

## Merge into dev
- CI green on a commit that contains the current dev; no open change request; every finding fixed or answered; mergeable;
  refers to its task. Then: deploy, smoke tests, error logs, and check steps for the owner on the task.

## Releases
- The owner checked on dev and said "release". Release gates: <list>. Post-release checks: <list>. Rollback: <runbook>.

## Sessions
- Workers hand over at about 55–60% context, between fix rounds, with a handover note. The coordinator reads the meter.
- Effort by risk: highest for auth, payments, deletion, locks, migrations; high for features; medium for docs and copy.
- Messages to the owner stand on their own: the problem, the fix, the question.

## Rules learned (add yours with date and reason)
- <date>: <rule>. Why: <what went wrong>.
