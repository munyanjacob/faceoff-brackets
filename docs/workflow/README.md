# How work is organized

This project is built by AI agents in four roles. One session orchestrates;
it launches the other three as subagents, each with its own written brief and
no memory of the others' work. GitHub issues are the only channel between
them, so every hand-off is written down.

| Role | Responsibility | Must not |
|---|---|---|
| [Orchestrator](roles/orchestrator.md) | Picks the issue, launches the other roles, closes the issue on a PASS | Groom, implement, or test |
| [Product manager](roles/pm.md) | Turns the issue into checkable acceptance criteria | Write code |
| [Software engineer](roles/software-engineer.md) | Implements one groomed issue, with tests | Change the criteria or close the issue |
| [QA engineer](roles/qa-engineer.md) | Checks the result against the criteria, posts PASS or FAIL | Fix anything |

## Lifecycle

```mermaid
flowchart LR
    B[Open issue] --> PM[PM grooms]
    PM --> E[Engineer implements]
    E --> QA{QA verifies}
    QA -- FAIL + comment --> E
    QA -- PASS --> C[Orchestrator closes]
    C --> B
```

1. Pick the next open issue from the backlog
2. PM grooms it, using the [task template](task-template.md)
3. Engineer implements it
4. QA verifies it
5. On FAIL, back to step 3 with the QA comment as input
6. On PASS, close the issue
7. Repeat until the backlog is empty

## Rules

- Tasks are GitHub issues, one at a time
- Read the acceptance criteria before starting and before closing
- Commit regularly
- Do not skip grooming
- The engineer does not close the issue
- QA does not fix the code, only outputs PASS or FAIL
- The orchestrator closes the issue only after QA outputs PASS

## Labels

Every issue and pull request gets exactly one type label when it is created:

| Label | Use it for |
|---|---|
| `bug` | Something works wrongly (a bugfix) |
| `enhancement` | A new feature, or a change to how one works |
| `code-quality` | Cleaner code, with no change for users |
| `documentation` | Only documents change |
| `maintenance` | Dependencies, build, CI, hosting or tests, with no change for users |

Add `optional` as well if the work is not really required. That means the app
works properly without it: polish, or a rare case that does no harm. Work is
never `optional` if skipping it risks lost data, wrong votes, someone's
privacy, security, or an outage.

- Whoever files an issue sets its labels. The PM checks them when grooming,
  and says in the issue why it is optional.
- A pull request gets the same type as its issue, and `optional` only if every
  issue it closes is optional. If the types differ, use the one that matters
  most to users.
- Required issues come first. Ask the project owner before building an
  optional one.

For example: `gh issue create --label bug --label optional` or
`gh pr create --label enhancement`. Other labels, such as `accessibility`, can
be added too. `integration` and `post-mvp` are from earlier phases and are not
used for new work.

## Why it is set up this way

- **The agent that writes the code never approves it.** QA starts from the
  issue and the running code, not from the engineer's account of them.
- **Acceptance criteria are fixed before implementation.** The engineer can
  object in a comment but cannot quietly edit them to match the result.
- **Out-of-scope work becomes a linked issue**, so it is neither smuggled into
  the current change nor lost.

[Case studies](case-studies.md) shows what this caught, and where it wasn't used.
