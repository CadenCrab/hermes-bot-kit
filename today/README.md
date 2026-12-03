# today

An **agent plugin** that gives a bot a short **Today** list, shown as the
**Today** card at the top of the bot's profile panel in Grokbot Override:
deadlines, events, emails worth reading, packages arriving, tasks.

<p align="center"><img src="../grokbot-override/screenshots/today-card.png" alt="The Today card: a deadline due today, an email to answer, a package arriving tomorrow, a task, and a done item with Undo; next to it the Usage card during a switch until reset" width="900"></p>
<p align="center"><em>Demo data, rendered from the override's preview harness.</em></p>

- The bot adds items with its `today` tool (`add`, `update`, `done`, `remove`,
  `list`). A `key` per thing (a message id, an assignment id, a tracking
  number) makes a second check update the same item instead of adding a copy.
- On the card you tick an item done (it stays for a day with **Undo**), dismiss
  it with **×**, or click its title to open its link. Overdue items are red,
  items due within a day amber.
- The plugin reads nothing by itself: no mail, calendar or tracking access, no
  accounts, no network. The bot fills it from whatever it already checks with
  its own tools (for example in a scheduled job: "every morning, check my
  mail and school portal and update my Today list").
- Data stays in the profile's plugin data dir
  (`<profile home>/plugin-data/today/today.json`). Done and dismissed items are
  forgotten after a week; at most 200 items.

## Install (per profile)

Requires Hermes **0.23.0** or newer and the Grokbot Override from this kit for
the card.

```bash
cp -R today "<profile-home>/plugins/today"     # <profile-home>: ~/.hermes or ~/.hermes/profiles/<name>
hermes --profile <name> plugins enable today
```

Then restart that bot's backend (or the app) so it loads, and turn on the
**today** toolset for the bot if your profile lists toolsets explicitly. The
card appears in the bot's profile panel once the bot's Hermes serves the
plugin; for a bot without it, the card stays hidden.

`/today` in Hermes Desktop, the TUI or the CLI lists the board. Messaging
platforms (Slack, iMessage, …) get no listing, since items can hold email
subjects.

## Uninstall

Move `plugins/today` out of the profile home and take `today` out of
`plugins.enabled` in its `config.yaml`. The list itself is in
`plugin-data/today/`.

## Tests

```bash
python3 -m unittest discover -s today/tests -p 'test_*.py'
```
