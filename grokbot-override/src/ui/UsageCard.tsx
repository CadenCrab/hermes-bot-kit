// The profile panel's Usage card (under Model): how much of each signed-in
// subscription is left on this bot's machine. Collapsed, one row per plan
// with its tightest limit; a click opens every limit window with a bar, what
// is left and when it resets. Data: core/subscriptionUsage.js over the same
// model.options catalogue the Model row reads (ProfileConfig useModelOptions).

import * as React from 'react'

import { rowKey } from '../core/roster.js'
import { accountStateText, resetsIn, rowDetail, rowSummary, subscriptionRows, usageTone } from '../core/subscriptionUsage.js'
import { IconChevronDown } from './icons'
import { IconRefresh } from './iconsRoster'
import { currentUsageRow, modelText, resetAt, shouldOfferSwitch, switchCandidates } from '../core/modelSwitch.js'
import { keepCurrent, switchBack, switches, switchFor, switchUntilReset } from './modelSwitch'
import { refreshModelOptions, useModelOptions } from './ProfileConfig'
import { roster2 } from './rosterStores'
import { useStore } from './store'

const POLL_MS = 3 * 60 * 1000
const FOLLOW_UP_MS = 5000

function Bar({ remaining, tone }: { remaining: number; tone: string }) {
  return (
    <span className={`gbo-usage-bar is-${tone}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining} aria-label={`${remaining}% left`}>
      <span style={{ width: `${Math.max(0, Math.min(100, remaining))}%` }} />
    </span>
  )
}

function WindowLine({ w, dim, now }: { w: any; dim?: boolean; now: number }) {
  const when = resetsIn(w.resetMs, now)
  return (
    <div className="gbo-usage-window">
      <div className="gbo-usage-window-top">
        <span className="gbo-usage-window-label">
          {w.label}
          {w.scope === 'model' ? <span className="gbo-usage-note"> · one model family</span> : null}
        </span>
        <span className="gbo-usage-window-left">{w.remaining <= 0 ? 'Used up' : `${w.remaining}% left`}</span>
      </div>
      <Bar remaining={w.remaining} tone={dim ? 'muted' : usageTone(w.remaining)} />
      <div className="gbo-usage-reset">{when ? (when === 'now' ? 'Resets now' : `Resets in ${when}`) : 'Reset time not reported'}</div>
    </div>
  )
}

function Details({ row, now }: { row: any; now: number }) {
  if (row.kind === 'windows') {
    return (
      <>
        {row.windows.map((w: any) => (
          <WindowLine key={w.label} w={w} now={now} />
        ))}
      </>
    )
  }
  if (row.kind === 'accounts') {
    return (
      <>
        {row.accounts.map((a: any) => (
          <div key={a.id} className="gbo-usage-account">
            <div className="gbo-usage-account-top">
              <span>{a.label}</span>
              <span className="gbo-usage-note">{accountStateText(a, now)}</span>
            </div>
            {a.windows.map((w: any) => (
              <WindowLine key={w.label} w={w} dim={a.state !== 'ready'} now={now} />
            ))}
          </div>
        ))}
      </>
    )
  }
  return null
}

/** "Switch until reset": the offer when the bot's own plan is low or used
 *  up, and the note while a switch is on (core/modelSwitch.js). */
export function SwitchOffer({ bot, data, model, now }: { bot: any; data: any; model: any; now: number }) {
  useStore(switches)
  const record = switchFor(bot)
  const [pick, setPick] = React.useState('')
  const [confirming, setConfirming] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const current = model?.provider || ''
  const row = currentUsageRow(data, current)
  const run = (fn: () => Promise<any>) => {
    setBusy(true)
    setError('')
    Promise.resolve()
      .then(fn)
      .catch((e: any) => setError(String(e?.message || e)))
      .finally(() => setBusy(false))
  }

  if (record) {
    const when = record.untilMs ? resetsIn(record.untilMs, now) : null
    return (
      <div className="gbo-usage-switch is-on">
        <div className="gbo-usage-switch-text">
          {record.error ? (
            <>Could not switch back to {modelText(record.from)}: {record.error}</>
          ) : (
            <>
              On {modelText(record.to)} until the plan resets{when && when !== 'now' ? ` (in ${when})` : ''}, then back to {modelText(record.from)}. The switch back happens while Hermes Desktop is open, or the next time it opens.
            </>
          )}
        </div>
        {error ? <div className="gbo-usage-switch-error">{error}</div> : null}
        <div className="gbo-usage-switch-actions">
          <button type="button" className="gbo-btn is-primary" disabled={busy} onClick={() => run(() => switchBack(bot))}>
            {record.error ? 'Try again' : 'Switch back now'}
          </button>
          <button type="button" className="gbo-btn" disabled={busy} onClick={() => keepCurrent(bot)}>
            Keep {record.to.model || 'this model'}
          </button>
        </div>
      </div>
    )
  }

  if (!model?.loaded || !shouldOfferSwitch(row)) return null
  const options = switchCandidates(data, current)
  if (!options.length) return null
  const choices = options.flatMap((c: any) => c.models.map((m: string) => ({ id: `${c.provider}\u0000${m}`, provider: c.provider, model: m, label: `${c.name} · ${m}`, note: c.note })))
  const chosen = choices.find((c: any) => c.id === pick) || choices[0]
  const until = resetAt(row)
  const when = until ? resetsIn(until, now) : null
  const lead = row!.limited ? `${row!.short} is used up for this bot` : `${row!.short} is running low (${row!.tightest.remaining}% left)`
  return (
    <div className="gbo-usage-switch">
      <div className="gbo-usage-switch-text">
        {lead}. Use another model until it resets{when && when !== 'now' ? ` in ${when}` : ''}?
      </div>
      <label className="gbo-usage-switch-pick">
        <select aria-label="Model to use meanwhile" value={chosen.id} disabled={busy} onChange={e => { setPick(e.target.value); setConfirming(false) }}>
          {choices.map((c: any) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
        <span className="gbo-usage-switch-note">{chosen.note}</span>
      </label>
      {confirming ? (
        <div className="gbo-usage-switch-text">
          Switch {bot?.name || 'this bot'} from {modelText({ provider: current, model: model.model })} to {chosen.model}? It switches back once {row!.short} resets.
        </div>
      ) : null}
      {error ? <div className="gbo-usage-switch-error">{error}</div> : null}
      <div className="gbo-usage-switch-actions">
        {confirming ? (
          <>
            <button
              type="button"
              className="gbo-btn is-primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await switchUntilReset(bot, { from: { provider: current, model: model.model }, to: { provider: chosen.provider, model: chosen.model }, row })
                  setConfirming(false)
                })
              }
            >
              {busy ? 'Switching…' : 'Switch'}
            </button>
            <button type="button" className="gbo-btn" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="gbo-btn is-primary" disabled={busy} onClick={() => setConfirming(true)}>
            Switch until reset
          </button>
        )}
      </div>
    </div>
  )
}

/** `defaultOpen`: start expanded (the preview harness). */
export function UsageCard({ bot, defaultOpen = false }: { bot: any; defaultOpen?: boolean }) {
  const key = rowKey(bot)
  const model = useStore(roster2.models)[key]
  const { loading, error, data } = useModelOptions(bot)
  const [open, setOpen] = React.useState(defaultOpen)
  const [busy, setBusy] = React.useState(false)
  const [now, setNow] = React.useState(() => Date.now())

  const refresh = React.useCallback(() => {
    setBusy(true)
    // The first read returns Hermes's cache and starts its background
    // refresh; a second read a few seconds later picks up the new numbers.
    Promise.resolve(refreshModelOptions(bot))
      .catch(() => undefined)
      .finally(() => {
        setBusy(false)
        setNow(Date.now())
      })
    const id = window.setTimeout(() => {
      Promise.resolve(refreshModelOptions(bot)).catch(() => undefined).finally(() => setNow(Date.now()))
    }, FOLLOW_UP_MS)
    return () => window.clearTimeout(id)
  }, [key])

  // Keep the numbers and the "resets in" times moving while the panel is open.
  React.useEffect(() => {
    const id = window.setInterval(() => {
      setNow(Date.now())
      void Promise.resolve(refreshModelOptions(bot)).catch(() => undefined)
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [key])
  React.useEffect(() => {
    if (open) return refresh()
    return undefined
  }, [open, key])

  const rows = subscriptionRows(data, model?.provider || '')
  const reported = rows.filter((r: any) => r.kind !== 'none')
  const silent = rows.filter((r: any) => r.kind === 'none')
  // Nothing to say on a machine with no signed-in providers at all.
  if (!loading && !error && !rows.length) return null

  return (
    <section className="gbo-panel-section gbo-usage-section">
      <div className="section-label section-label--row gbo-panel-label">
        <span>Usage</span>
        <span className="gbo-label-actions">
          <button type="button" className={`icon-btn icon-btn--plain${busy ? ' is-spinning' : ''}`} title="Check usage again" aria-label="Check usage again" disabled={busy} onClick={() => refresh()}>
            <IconRefresh />
          </button>
        </span>
      </div>
      <div className={`panel-card gbo-panel-box gbo-usage-card${open ? ' is-open' : ''}`}>
        {loading && !data ? <div className="panel-empty gbo-panel-empty">Loading…</div> : null}
        {error && !data ? <div className="panel-empty gbo-panel-empty">Could not read usage: {error}</div> : null}
        {data && !reported.length ? (
          <button type="button" className="panel-row gbo-usage-row" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="panel-row__text">
              <span className="panel-row__title">No plan limits reported</span>
              <span className="panel-row__sub">{silent.map((r: any) => r.short).join(', ')} {silent.length === 1 ? 'has' : 'have'} no usage API</span>
            </span>
          </button>
        ) : null}
        {reported.map((row: any) => {
          const tone = usageTone(row.tightest ? row.tightest.remaining : null, row.limited)
          return (
            <div key={row.slug} className="gbo-usage-provider">
              <button
                type="button"
                className="panel-row gbo-usage-row"
                aria-expanded={open}
                title={open ? 'Hide the details' : 'Show every limit and when it resets'}
                onClick={() => setOpen(!open)}
              >
                <span className={`gbo-usage-dot is-${tone}`} aria-hidden="true" />
                <span className="panel-row__text">
                  <span className="panel-row__title">
                    {row.name}
                    {row.current ? <span className="gbo-usage-badge">This bot</span> : null}
                  </span>
                  <span className="panel-row__sub">{rowDetail(row, now)}</span>
                </span>
                <span className="gbo-usage-summary">
                  <span className={`gbo-usage-pct is-${tone}`}>{rowSummary(row)}</span>
                  {row.tightest && !open ? <Bar remaining={row.limited ? 0 : row.tightest.remaining} tone={tone} /> : null}
                </span>
                <span className="gbo-usage-chevron" aria-hidden="true">
                  <IconChevronDown />
                </span>
              </button>
              <div className="gbo-usage-more" aria-hidden={!open}>
                <div className="gbo-usage-more-inner">
                  <Details row={row} now={now} />
                </div>
              </div>
            </div>
          )
        })}
        {data ? <SwitchOffer bot={bot} data={data} model={model} now={now} /> : null}
        {open && reported.length && silent.length ? (
          <div className="gbo-usage-foot">Not reported (no usage API): {silent.map((r: any) => r.short).join(', ')}</div>
        ) : null}
        {open ? <div className="gbo-usage-foot">As Hermes last read it from each provider; checked every few minutes, not live.</div> : null}
      </div>
    </section>
  )
}
