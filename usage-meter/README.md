# Usage meter

How much of each AI subscription is left, always in the Hermes Desktop status
bar, for example `● ChatGPT 62% · Claude 88%`. Click it (or **⌘K / Ctrl+K →
Usage: show subscription limits**) for the details: every limit window with a
bar, how much is left, and when it resets.

<p align="center"><img src="screenshots/details.png" alt="The Usage meter details: ChatGPT and Claude limit windows with bars and reset times, NEAR AI listed as not reported, and the status bar reading ChatGPT 18% · Claude 59%" width="520"></p>
<p align="center"><em>Demo data, rendered outside Hermes Desktop; colours follow your Hermes theme.</em></p>

**With Grokbot Override on**, Hermes's status bar is hidden. The override
shows the same numbers in each bot's profile panel instead, in a **Usage**
card under Model. That card reads the bot's own machine, and you can click it
for reset times.

## Where the numbers come from

Hermes itself. The plugin asks the gateway for `model.options`, the same call
the model picker makes, and reads the `usage` block Hermes attaches to each
signed-in provider (`hermes_cli/inventory.py` `_apply_usage`). It never talks
to a provider, never sees a token, and never estimates a number Hermes does
not have.

| Provider | What shows |
|---|---|
| ChatGPT / Codex login (`openai-codex`) | 5-hour and weekly windows |
| Claude Pro / Max login (`anthropic`, OAuth) | session, weekly, and per-model weekly (Opus/Sonnet) windows |
| OpenRouter | its credit limits |
| Several accounts of one provider (a credential pool) | one row per account, with limited / not known yet / signed out |
| API keys, pay-as-you-go, custom endpoints (e.g. NEAR AI) | listed as **Not reported**: they have no usage API Hermes reads |

Hermes reads the cache and refreshes it in the background at most every
2 minutes, and drops a reading older than 15 minutes rather than showing a
stale one. The meter asks again every 3 minutes, 15 seconds after a turn
finishes, and when you open the details or press **Refresh**. This is a
**periodic check, not live monitoring**.

## Colours and alerts

- The dot is the worst of your plans: purple is fine, amber means 20% or less
  is left, and red means 10% or less, or the whole plan is used up.
- The status bar shows the tightest **whole-plan** window per provider. A
  window that caps only one model family (Claude's Opus weekly) is listed in
  the details but never shown as the whole plan being out.
- When a window first drops to 10% or less, Hermes Desktop shows one in-app
  notice, for example `Claude: Session 7% left, resets in 1h.` It fires once
  per window per reset, and not again until that window resets.

## Install

It is part of `install.sh` from this fork: `bash install.sh` from a clone
installs it with the other desktop plugins into
`~/.hermes/desktop-plugins/usage-meter/`. Then **⌘K → Reload desktop
plugins**. `KIT_SKIP_USAGE=1` leaves it out. A release whose
`MANIFEST.sha256` does not list it (every upstream release so far) installs
without it.

By hand: copy `usage-meter/plugin.js` to
`<Hermes home>/desktop-plugins/usage-meter/plugin.js` and reload plugins.
The folder name must stay `usage-meter`, because it is the plugin id.

Switch it off in **Capabilities → Plugins → Usage meter**.

## Limits

- It shows the gateway the desktop is connected to. A bot on another machine
  with its own logins is not included.
- The numbers are whatever the provider last told Hermes. If a provider
  changes its usage API, that row says **Not reported** until Hermes catches
  up. It never shows a guess.
- The auto-updater does not remember `KIT_SKIP_USAGE`.
