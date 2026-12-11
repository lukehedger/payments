---
name: tickets
description: Read and write Payments's tickets in <tracker>. Use when asked to create, read, update or close a ticket or issue, when a task names a ticket, or when a pull request must reference its ticket.
---

# Tickets

Payments tracks work in <tracker>. Write every ticket to the writing skill.

## Commands

| Action | Command          |
| ------ | ---------------- |
| Create | <create command> |
| Read   | <read command>   |
| Update | <update command> |
| Close  | <close command>  |

Write a ticket body to a file and pass the file to the command. Never put the body in a heredoc inside `$( )`.

## Template

Every ticket holds these sections:

<ticket template>

## Done

<definition of done>

## References

<ticket reference>
