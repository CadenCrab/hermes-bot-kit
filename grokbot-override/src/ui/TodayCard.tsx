// The profile panel's Today card (core/today.js): what the bot put on its
// Today list with the kit's `today` agent plugin. A round check marks an item
// done (undo for a day), × dismisses it, the title opens its link. Hidden for
// a bot whose Hermes does not run the plugin, so nobody sees an empty promise.

import * as React from 'react'

import { looksUnsupported } from '../core/outcomes.js'
import { rowKey } from '../core/roster.js'
import { dueText, dueTone, kindLabel, safeLink, TODAY_RPC, todayView } from '../core/today.js'
import { IconX } from './icons'
import { IconCheck, IconRefresh } from './iconsRoster'
import { request } from './rosterActions'
import { openExternalLink } from './slackActions'

const POLL_MS = 2 * 60 * 1000
const SHOW_FIRST = 6

type State = { status: 'loading' | 'ready' | 'error' | 'absent'; answer: any; error: string }

/** `initial`: a list answer to start from (the preview harness). */
export function TodayCard({ bot, initial = null }: { bot: any; initial?: any }) {
  const key = rowKey(bot)
  const [state, setState] = React.useState<State>(() => (initial ? { status: 'ready', answer: initial, error: '' } : { status: 'loading', answer: null, error: '' }))
  const [busy, setBusy] = React.useState<Record<string, boolean>>({})
  const [all, setAll] = React.useState(false)
  const [now, setNow] = React.useState(() => Date.now())
  const live = React.useRef(true)

  const load = React.useCallback(async () => {
    if (initial) return
    try {
      const answer: any = await request(bot, TODAY_RPC, { op: 'list' })
      if (!live.current) return
      if (answer?.ok === false) setState(s => ({ ...s, status: s.answer ? 'ready' : 'error', error: String(answer.error || 'error') }))
      else setState({ status: 'ready', answer, error: '' })
    } catch (error: any) {
      if (!live.current) return
      if (looksUnsupported(error)) setState({ status: 'absent', answer: null, error: '' })
      else setState(s => ({ ...s, status: s.answer ? 'ready' : 'error', error: String(error?.message || error) }))
    } finally {
      if (live.current) setNow(Date.now())
    }
  }, [key])

  React.useEffect(() => {
    live.current = true
    if (!initial) setState({ status: 'loading', answer: null, error: '' })
    void load()
    const id = window.setInterval(() => void load(), POLL_MS)
    const again = () => {
      if (document.visibilityState !== 'hidden') void load()
    }
    window.addEventListener('focus', again)
    return () => {
      live.current = false
      window.clearInterval(id)
      window.removeEventListener('focus', again)
    }
  }, [key])

  const act = async (op: string, id: string) => {
    setBusy(b => ({ ...b, [id]: true }))
    try {
      const res: any = await request(bot, TODAY_RPC, { op, id })
      if (res?.ok === false) setState(s => ({ ...s, error: String(res.error || 'error') }))
      await load()
    } catch (error: any) {
      setState(s => ({ ...s, error: String(error?.message || error) }))
    } finally {
      setBusy(b => {
        const next = { ...b }
        delete next[id]
        return next
      })
    }
  }

  if (state.status === 'absent') return null
  const view = todayView(state.answer)
  const shown = all ? view.open : view.open.slice(0, SHOW_FIRST)

  return (
    <section className="gbo-panel-section gbo-today-section">
      <div className="section-label section-label--row gbo-panel-label">
        <span>Today{view.open.length ? ` · ${view.open.length}` : ''}</span>
        <span className="gbo-label-actions">
          <button type="button" className="icon-btn icon-btn--plain" title="Reload Today" aria-label="Reload Today" onClick={() => void load()}>
            <IconRefresh />
          </button>
        </span>
      </div>
      <div className="panel-card gbo-panel-box gbo-today-card">
        {state.status === 'loading' ? <div className="panel-empty gbo-panel-empty">Loading…</div> : null}
        {state.status === 'error' ? <div className="panel-empty gbo-panel-empty">Could not read Today: {state.error}</div> : null}
        {state.status === 'ready' && !view.open.length && !view.closed.length ? (
          <div className="panel-empty gbo-panel-empty">Nothing for today. The bot adds deadlines, emails and packages here as it finds them.</div>
        ) : null}
        {shown.map((item: any) => {
          const due = dueText(item.due, now)
          const link = safeLink(item.link)
          return (
            <div key={item.id} className={`gbo-today-item${item.important ? ' is-important' : ''}`}>
              <button type="button" className="gbo-today-check" title="Mark done" aria-label={`Mark done: ${item.title}`} disabled={busy[item.id]} onClick={() => void act('done', item.id)}>
                <IconCheck />
              </button>
              <div className="gbo-today-text">
                {link ? (
                  <button type="button" className="gbo-today-title is-link" title={link} onClick={() => openExternalLink(link)}>
                    {item.title}
                  </button>
                ) : (
                  <span className="gbo-today-title">{item.title}</span>
                )}
                <span className="gbo-today-meta">
                  <span className="gbo-today-kind">{kindLabel(item.kind)}</span>
                  {due ? <span className={`gbo-today-due is-${dueTone(item.due, now) || 'plain'}`}>{due}</span> : null}
                  {item.source ? <span>{item.source}</span> : null}
                </span>
                {item.detail ? <span className="gbo-today-detail">{item.detail}</span> : null}
              </div>
              <button type="button" className="icon-btn icon-btn--plain gbo-today-dismiss" title="Dismiss" aria-label={`Dismiss: ${item.title}`} disabled={busy[item.id]} onClick={() => void act('dismiss', item.id)}>
                <IconX />
              </button>
            </div>
          )
        })}
        {view.open.length > SHOW_FIRST ? (
          <button type="button" className="gbo-today-more" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show ${view.open.length - SHOW_FIRST} more`}
          </button>
        ) : null}
        {view.closed.map((item: any) => (
          <div key={item.id} className="gbo-today-item is-closed">
            <span className="gbo-today-check is-done" aria-hidden="true">
              <IconCheck />
            </span>
            <div className="gbo-today-text">
              <span className="gbo-today-title">{item.title}</span>
            </div>
            <button type="button" className="gbo-today-undo" disabled={busy[item.id]} onClick={() => void act('reopen', item.id)}>
              Undo
            </button>
          </div>
        ))}
        {state.status === 'ready' && state.error ? <div className="gbo-today-error">{state.error}</div> : null}
      </div>
    </section>
  )
}
