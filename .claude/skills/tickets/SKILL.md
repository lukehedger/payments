---
name: tickets
description: Read and write Payments's tickets in GitHub Issues. Use when asked to create, read, update or close a ticket or issue, when a task names a ticket, or when a commit must reference its ticket.
---

# Tickets

Payments tracks work in GitHub Issues in `lukehedger/payments`, through the GitHub CLI, `gh`. Write every ticket to the writing skill.

## Commands

| Action | Command                                                                                                     |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| Create | `gh issue create --repo lukehedger/payments --title "<title>" --label <type label> --body-file <body file>` |
| Read   | `gh issue view <number> --repo lukehedger/payments --comments`                                              |
| Update | `gh issue edit <number> --repo lukehedger/payments --body-file <body file>`                                 |
| Close  | `gh issue close <number> --repo lukehedger/payments --reason completed --comment "Done in <commit sha>."` |

Give every new issue exactly one type label:

- `enhancement` - new behaviour.
- `bug` - a defect.
- `documentation` - a change to documentation only.

Issues go on no project board. To add a note without rewriting the body, run `gh issue comment <number> --repo lukehedger/payments --body-file <body file>`.

Write a ticket body to a file and pass the file to the command. Never put the body in a heredoc inside `$( )`.

## Template

Every ticket holds these sections:

```markdown
## Context

The problem and why it matters, in the language of DOMAIN.md.

## Acceptance criteria

- [ ] One observable outcome that a test can prove.

## Out of scope

What the ticket deliberately leaves out.

## Links

Related issues, commits and the DOMAIN.md or ARCHITECTURE.md sections the ticket touches.
```

## Done

A ticket is done when all of these hold:

- Every acceptance criterion is met.
- Its commits are on `main` with `bun verify` passing. A change to `core/` also passes `bun mutation`.
- DOMAIN.md and ARCHITECTURE.md reflect any change to the model or the rules.
- The change runs in production and has raised no alarm.

## References

Payments uses no pull requests. The commit that finishes a ticket ends its body with `Closes #<number>`. GitHub closes the issue when that commit reaches `main`. Every other commit for the ticket ends its body with `Refs #<number>`.

Close a ticket by hand only when no commit closed it, such as a ticket that needs no code.
