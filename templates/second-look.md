# Second look: <repo>#<pr> at <sha8> (<first look | re-look of commits a..b>)

Reviewer: <session>, <date time>. Effort: <level, by the task's risk>.
CLI: <"N fixed" | "0" | "text-only, skipped"> (a code commit without a CLI result is blocking).

## Verdict: CLEAN | FINDINGS

## Findings (each blocking unless marked nit)
1. `<file>:<line>`: <what is wrong>. Why it matters: <…>. Suggested fix: <…>.

## Checked
- Every sentence in UI/help/legal texts that states a behaviour: the code line that makes it true, or the PR it waits for.
- Every case the deciding code returns is named in the text.
- Checks that guard a write are read inside the write's transaction, after the lock.
- Tests cover the new behaviour and the failure paths.

Record: append `{ "head": "<full sha>", "verdict": "clean|findings", "at": "<iso>", "note": "<this file>" }` to
`.review-queue/second-look/<repo>-<pr>.json`, then message the PR's worker.
