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

## Why it is set up this way

- **The agent that writes the code never approves it.** QA starts from the
  issue and the running code, not from the engineer's account of them.
- **Acceptance criteria are fixed before implementation.** The engineer can
  object in a comment but cannot quietly edit them to match the result.
- **Out-of-scope work becomes a linked issue**, so it is neither smuggled into
  the current change nor lost.

[Case studies](case-studies.md) shows what this caught, and where it wasn't used.
