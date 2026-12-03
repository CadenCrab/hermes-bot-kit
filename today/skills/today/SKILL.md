---
name: today
description: Keep the user's Today card current with the `today` tool - deadlines, events, emails worth reading, packages, tasks.
version: 1.0.0
author: Hermes Bot Kit
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [today, agenda]
  hermes-bot-kit:
    skill: today
---

# Today list

The user sees a **Today** card in Hermes Desktop with the items you keep on it. Use the `today` tool:

- When you come across something the user should see today or soon (a deadline in the next few days, an
  event, an email that needs them, a package arriving, a task they asked you to remember), call
  `today` with `action: "add"`, a short `title`, a `kind`, and `due` when there is one. Give a stable
  `key` for the thing (for example `mail:<message-id>`, `canvas:assignment:123`, `package:<tracking>`), so
  checking it again updates the same item instead of adding a copy.
- When it is handled (submitted, answered, delivered, past), call `action: "done"` with its `id` or `key`.
  When it no longer matters, `action: "remove"`.
- `action: "list"` shows what is on the board before you add more.

Rules:

- Keep it short and useful: a handful of items, one line each. Do not mirror the whole inbox or calendar.
- Never put passwords, verification codes, card numbers or other secrets on it.
- Only add what you actually saw. Do not guess a due date; leave `due` out when you do not know it.
- Adding an item is not a notification: if something is urgent, also tell the user in chat.
