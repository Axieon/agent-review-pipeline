# Brief: <session name>, <repo>#<task> (<priority>): <one-line goal>

From the coordinator, <date time>. Report with <how: e.g. `orca orchestration send --to <coordinator> --subject … --body-file <file>`>,
one new file per message. Message only the coordinator and the reviewer. Never ask the owner directly.

Your worktree: `<path>`. Start branch `<feat|fix>/<task>-<slug>` from `origin/dev`.

## Read first
1. The task: `gh issue view <n> --repo <org>/<repo> --comments` (the owner's words).
2. `docs/process.md`: the rules every worker follows.

## The job
- <what to build, in plain words>
- <what is out of scope>

## Hard rules (decided now, not in review rounds)
- Who may see or change what: <…>
- What delete / erasure removes, what is kept and for how long: <…>
- What happens when two requests act at once (which lock, read after the lock): <…>
- Texts (UI, help, legal) state exactly these rules, in every language.

## Checks before the PR
- Tests: <commands>. New behaviour has tests.
- CodeRabbit CLI on the branch, findings fixed: `<your CLI command, e.g. cr review --base dev>`.
- Draft PR with `Refs #<task>` (no closing keywords). Ask the reviewer for a second look; name the commit and the CLI result.

## Report
- Each message names the PR, the commit (8 chars) and the CI result.
- Mail the coordinator only for a decision, a blocker or finished work.

## Never
- Merge, mark ready, ask CodeRabbit for a review, force-push, skip hooks.

Context: I'll tell you your context use. At about 55–60%, write `<state dir>/handover-<session>.md` and tell me.
