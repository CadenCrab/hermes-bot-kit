import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  PALETTE_AREA,
  STATUSBAR_AREAS,
  StatusDot,
  Tip,
  atom,
  host,
  useValue
} from '@hermes/plugin-sdk'
import { Fragment } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

// Usage meter: how much of each subscription (ChatGPT/Codex, Claude, ...) is
// left, always visible in the status bar, with the details one click away.
//
// Source of truth is Hermes itself. `model.options` attaches a `usage` block
// to every signed-in provider that can report one (hermes_cli/inventory.py
// _apply_usage; contract ProviderUsage in
// tui_gateway/contracts/config_free_tier_control.py):
//   usage.windows  [{label, used_percent, resets_at, scope}]  one login
//   usage.accounts [{id, label, windows, state, resets_at}]   a credential pool
// Hermes reads that from its own cache and refreshes it in the background
// (at most every 2 minutes, dropped after 15 minutes stale), so this plugin
// never talks to a provider, never sees a token, and never shows a number
// Hermes does not have. A provider with no usage API (pay-as-you-go keys,
// most custom endpoints) is listed as "not reported" rather than guessed.

const PLUGIN_ID = 'usage-meter'
// The installer checks for this marker before copying the file.
const KIT_MARKER = 'hermes-bot-kit-usage-meter'
const POLL_MS = 3 * 60 * 1000
const FOLLOW_UP_MS = 5000
const TURN_DEBOUNCE_MS = 15000
const REQUEST_TIMEOUT_MS = 20000
export const LOW_PERCENT = 20
export const ALERT_PERCENT = 10
const ALERTS_KEY = 'alerted'
// Other plugins (Grokbot Override hides the status bar and draws this chip
// in its roster instead) talk to the meter through window events, so neither
// plugin depends on the other being installed:
//   update  -> detail { label, tone, loading, error }  (sent on every change)
//   request <- "send me the current state"
//   open    <- "open the details dialog"
export const EVENT_UPDATE = 'hermes-bot-kit:usage-meter:update'
export const EVENT_REQUEST = 'hermes-bot-kit:usage-meter:request'
export const EVENT_OPEN = 'hermes-bot-kit:usage-meter:open'
const ALERTS_KEEP = 50

const SHORT_NAMES = {
  'openai-codex': 'ChatGPT',
  anthropic: 'Claude',
  openrouter: 'OpenRouter',
  nous: 'Nous'
}

// ---------------------------------------------------------------- pure logic

export function clampPercent(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(100, n))
}

export function shortName(provider) {
  const slug = String(provider?.slug || '')
  return SHORT_NAMES[slug] || provider?.name || slug || 'Provider'
}

function parseMs(iso) {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

/** Wire windows to view windows: remaining %, reset time. */
export function viewWindows(windows) {
  const out = []
  for (const w of Array.isArray(windows) ? windows : []) {
    const used = clampPercent(w?.used_percent)
    if (used === null) continue
    out.push({
      label: String(w?.label || 'Limit'),
      remaining: Math.round(100 - used),
      resetMs: parseMs(w?.resets_at),
      scope: w?.scope === 'model' ? 'model' : 'account'
    })
  }
  // Whole-plan windows first (they can stop every model), each group tightest first.
  return out.sort((a, b) => (a.scope === 'model') - (b.scope === 'model') || a.remaining - b.remaining)
}

/** True when the row is a provider this person is signed in to. */
function signedIn(p) {
  if (!p || !p.slug) return false
  if (p.authenticated === false) return false
  return p.authenticated === true || p.is_current === true || Boolean(p.usage)
}

/**
 * Turn a `model.options` result into what the meter draws.
 * kind: 'windows' (one login), 'accounts' (a pool), 'none' (not reported).
 */
export function summarize(options) {
  const rows = []
  for (const p of Array.isArray(options?.providers) ? options.providers : []) {
    if (!signedIn(p)) continue
    const base = { slug: p.slug, name: p.name || p.slug, short: shortName(p), current: p.is_current === true }
    const usage = p.usage || null
    if (usage && Array.isArray(usage.accounts) && usage.accounts.length) {
      const accounts = usage.accounts.map((a, i) => ({
        id: String(a?.id || i),
        label: String(a?.label || '') || `Account ${i + 1}`,
        state: ['ready', 'limited', 'unknown', 'unavailable'].includes(a?.state) ? a.state : 'unknown',
        resetMs: parseMs(a?.resets_at),
        windows: viewWindows(a?.windows)
      }))
      const ready = accounts.filter(a => a.state === 'ready' && a.windows.length)
      // A pool is as good as its best live account: Hermes rotates to it.
      const best = ready.map(a => a.windows[0]).sort((x, y) => y.remaining - x.remaining)[0] || null
      const allLimited = accounts.every(a => a.state === 'limited' || a.state === 'unavailable')
      rows.push({ ...base, kind: 'accounts', accounts, tightest: best, limited: allLimited })
      continue
    }
    const windows = viewWindows(usage?.windows)
    if (windows.length) {
      // Only an account-wide window can say the whole login is out.
      const accountWide = windows.filter(w => w.scope === 'account')
      const tightest = (accountWide.length ? accountWide : windows)[0]
      rows.push({ ...base, kind: 'windows', windows, tightest, limited: accountWide.some(w => w.remaining <= 0) })
      continue
    }
    rows.push({ ...base, kind: 'none', tightest: null, limited: false })
  }
  // Reported first, the active provider first among equals, then by name.
  const rank = r => (r.kind === 'none' ? 1 : 0)
  return rows.sort((a, b) => rank(a) - rank(b) || Number(b.current) - Number(a.current) || a.short.localeCompare(b.short))
}

export function toneFor(remaining, limited) {
  if (limited) return 'bad'
  if (remaining === null || remaining === undefined) return 'muted'
  if (remaining <= ALERT_PERCENT) return 'bad'
  if (remaining <= LOW_PERCENT) return 'warn'
  return 'good'
}

/** The status-bar text: `ChatGPT 62% · Claude 80%`, or '' when nothing reports. */
export function statusLabel(rows) {
  return rows
    .filter(r => r.kind !== 'none')
    .map(r => (r.limited ? `${r.short} out` : r.tightest ? `${r.short} ${r.tightest.remaining}%` : `${r.short} ?`))
    .join(' · ')
}

export function worstTone(rows) {
  const order = { bad: 3, warn: 2, good: 1, muted: 0 }
  let worst = 'muted'
  for (const r of rows) {
    if (r.kind === 'none') continue
    const t = toneFor(r.tightest ? r.tightest.remaining : null, r.limited)
    if (order[t] > order[worst]) worst = t
  }
  return worst
}

/** `3h 12m`, `2d 4h`, `12m`, `now`; null when unknown. */
export function formatIn(ms, now = Date.now()) {
  if (ms === null || ms === undefined) return null
  const total = Math.round((ms - now) / 60000)
  if (total <= 0) return 'now'
  const days = Math.floor(total / 1440)
  const hours = Math.floor((total % 1440) / 60)
  const mins = total % 60
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`
  if (hours) return mins ? `${hours}h ${mins}m` : `${hours}h`
  return `${mins}m`
}

export function formatAgo(ms, now = Date.now()) {
  if (!ms) return 'never'
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`
}

/**
 * Windows that just crossed into the alert band and have not been alerted
 * for this reset cycle. Key = provider + window + reset time, so the same
 * window alerts again only after it resets.
 */
export function newAlerts(rows, alerted) {
  const seen = new Set(Array.isArray(alerted) ? alerted : [])
  const out = []
  const consider = (row, w, who) => {
    if (w.remaining > ALERT_PERCENT) return
    const key = `${row.slug}|${who}|${w.label}|${w.resetMs ?? ''}`
    if (seen.has(key)) return
    out.push({ key, row, window: w, who })
  }
  for (const row of rows) {
    if (row.kind === 'windows') for (const w of row.windows) consider(row, w, '')
    if (row.kind === 'accounts') for (const a of row.accounts) if (a.state === 'ready') for (const w of a.windows) consider(row, w, a.label)
  }
  return out
}

export function alertMessage(a, now = Date.now()) {
  const who = a.who ? ` (${a.who})` : ''
  const reset = formatIn(a.window.resetMs, now)
  const left = a.window.remaining <= 0 ? 'used up' : `${a.window.remaining}% left`
  return `${a.row.short}${who}: ${a.window.label} ${left}${reset ? `, resets in ${reset}` : ''}.`
}

// ---------------------------------------------------------------- state

const $state = atom({ rows: [], loading: false, error: '', fetchedAt: 0, open: false })
let pluginCtx = null
let inFlight = null

function patch(next) {
  $state.set({ ...$state.get(), ...next })
  broadcast()
}

/** What another plugin needs to draw the chip. */
export function chipState(s) {
  const label = statusLabel(s.rows)
  return {
    label,
    tone: s.error && !s.rows.length ? 'muted' : worstTone(s.rows),
    loading: Boolean(s.loading),
    error: s.error || ''
  }
}

function broadcast() {
  try {
    if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return
    window.dispatchEvent(new CustomEvent(EVENT_UPDATE, { detail: chipState($state.get()) }))
  } catch {}
}

function scheduled(fn, ms) {
  if (pluginCtx && typeof pluginCtx.setTimeout === 'function') return pluginCtx.setTimeout(fn, ms)
  const id = setTimeout(fn, ms)
  return () => clearTimeout(id)
}

async function fetchOnce() {
  if (typeof host?.request !== 'function') throw new Error('This Hermes Desktop has no gateway request API.')
  return host.request('model.options', { include_unconfigured: false, explicit_only: false }, REQUEST_TIMEOUT_MS)
}

export async function refresh({ followUp = false } = {}) {
  if (inFlight) return inFlight
  patch({ loading: true })
  inFlight = (async () => {
    try {
      const rows = summarize(await fetchOnce())
      patch({ rows, error: '', fetchedAt: Date.now() })
      fireAlerts(rows)
    } catch (err) {
      patch({ error: String(err?.message || err || 'Could not read usage') })
    } finally {
      patch({ loading: false })
      inFlight = null
    }
  })()
  const done = inFlight
  // The first read returns Hermes's cache and starts a background refresh;
  // a second read a few seconds later picks up the fresh numbers.
  if (followUp) done.then(() => scheduled(() => refresh(), FOLLOW_UP_MS))
  return done
}

function fireAlerts(rows) {
  if (!pluginCtx?.storage) return
  const alerted = pluginCtx.storage.get(ALERTS_KEY, [])
  const fresh = newAlerts(rows, alerted)
  if (!fresh.length) return
  for (const a of fresh) {
    try {
      host.notify({ kind: a.window.remaining <= 0 ? 'error' : 'info', message: alertMessage(a) })
    } catch {}
  }
  pluginCtx.storage.set(ALERTS_KEY, [...(Array.isArray(alerted) ? alerted : []), ...fresh.map(a => a.key)].slice(-ALERTS_KEEP))
}

function openDetails() {
  patch({ open: true })
  refresh({ followUp: true })
}

// ---------------------------------------------------------------- UI

function el(type, props, ...kids) {
  const hasKey = props != null && Object.prototype.hasOwnProperty.call(props, 'key')
  const key = hasKey ? props.key : undefined
  const next = props == null ? {} : { ...props }
  if (hasKey) delete next.key
  const children = []
  for (const kid of kids) {
    if (kid == null || kid === false) continue
    if (Array.isArray(kid)) {
      for (const item of kid) if (item != null && item !== false) children.push(item)
    } else children.push(kid)
  }
  if (children.length === 1) next.children = children[0]
  else if (children.length > 1) next.children = children
  if (children.length > 1) return key === undefined ? jsxs(type, next) : jsxs(type, next, key)
  return key === undefined ? jsx(type, next) : jsx(type, next, key)
}

const BAR_TONE = { good: 'bg-primary', warn: 'bg-amber-500', bad: 'bg-red-500', muted: 'bg-muted-foreground/40' }

function Bar({ remaining, tone }) {
  return el(
    'div',
    { className: 'h-1.5 w-full overflow-hidden rounded-full bg-muted' },
    el('div', { className: `h-full rounded-full ${BAR_TONE[tone] || BAR_TONE.muted}`, style: { width: `${Math.max(0, Math.min(100, remaining))}%` } })
  )
}

function WindowRow({ w, dim }) {
  const tone = dim ? 'muted' : toneFor(w.remaining, false)
  const reset = formatIn(w.resetMs)
  return el(
    'div',
    { className: 'grid gap-1' },
    el(
      'div',
      { className: 'flex items-baseline justify-between gap-3 text-xs' },
      el('span', { className: 'truncate' }, w.label, w.scope === 'model' ? el('span', { className: 'text-muted-foreground' }, ' (one model family)') : null),
      el(
        'span',
        { className: 'shrink-0 tabular-nums text-muted-foreground' },
        w.remaining <= 0 ? 'used up' : `${w.remaining}% left`,
        reset ? ` · resets in ${reset}` : ''
      )
    ),
    el(Bar, { remaining: w.remaining, tone })
  )
}

function ProviderCard({ row }) {
  const header = el(
    'div',
    { className: 'flex items-center justify-between gap-2' },
    el(
      'div',
      { className: 'flex min-w-0 items-center gap-2' },
      el(StatusDot, { tone: row.kind === 'none' ? 'muted' : toneFor(row.tightest?.remaining ?? null, row.limited) }),
      el('span', { className: 'truncate text-sm font-medium' }, row.name),
      row.current ? el('span', { className: 'rounded bg-muted px-1.5 text-[10px] uppercase text-muted-foreground' }, 'in use') : null
    )
  )
  let body
  if (row.kind === 'windows') {
    body = row.windows.map(w => el(WindowRow, { key: w.label, w }))
  } else if (row.kind === 'accounts') {
    body = row.accounts.map(a =>
      el(
        'div',
        { key: a.id, className: 'grid gap-1.5 rounded-md border border-border/60 p-2' },
        el(
          'div',
          { className: 'flex items-center justify-between text-xs' },
          el('span', { className: 'font-medium' }, a.label),
          el(
            'span',
            { className: 'text-muted-foreground' },
            a.state === 'limited'
              ? `limited${a.resetMs ? ` · back in ${formatIn(a.resetMs)}` : ''}`
              : a.state === 'unknown'
                ? 'not known yet'
                : a.state === 'unavailable'
                  ? 'signed out'
                  : ''
          )
        ),
        a.windows.map(w => el(WindowRow, { key: w.label, w, dim: a.state !== 'ready' }))
      )
    )
  } else {
    body = el(
      'p',
      { className: 'text-xs text-muted-foreground' },
      'Not reported. This provider has no usage API that Hermes reads (for example a pay-as-you-go API key), so there is no limit to show.'
    )
  }
  return el('div', { className: 'grid gap-2 rounded-lg border border-border p-3' }, header, body)
}

function DetailsDialog() {
  const s = useValue($state)
  const reported = s.rows.filter(r => r.kind !== 'none')
  return el(
    Dialog,
    { open: s.open, onOpenChange: open => patch({ open }) },
    el(
      DialogContent,
      { className: 'max-w-md', bodyClassName: 'gap-3' },
      el(
        DialogHeader,
        {},
        el(DialogTitle, {}, 'Subscription usage'),
        el(
          DialogDescription,
          {},
          'What is left on each plan, as Hermes last read it from the provider. Checked every few minutes while the app is open; this is not live to the second.'
        )
      ),
      s.error ? el('p', { className: 'text-xs text-red-500' }, `Could not read usage: ${s.error}`) : null,
      !s.rows.length && !s.loading && !s.error
        ? el('p', { className: 'text-sm text-muted-foreground' }, 'No signed-in providers found on this Hermes.')
        : null,
      !reported.length && s.rows.length && !s.loading
        ? el(
            'p',
            { className: 'text-xs text-muted-foreground' },
            'No numbers yet. Hermes fetches them in the background; press Refresh in a few seconds. Only subscription logins (ChatGPT/Codex, Claude Pro/Max) and OpenRouter report limits.'
          )
        : null,
      s.rows.map(row => el(ProviderCard, { key: row.slug, row })),
      el(
        'div',
        { className: 'flex items-center justify-between gap-2 pt-1' },
        el('span', { className: 'text-xs text-muted-foreground' }, s.loading ? 'Checking…' : `Updated ${formatAgo(s.fetchedAt)}`),
        el(Button, { size: 'sm', variant: 'outline', disabled: s.loading, onClick: () => refresh({ followUp: true }) }, 'Refresh')
      )
    )
  )
}

function StatusItem() {
  const s = useValue($state)
  const { label, tone } = chipState(s)
  const button = el(
    'button',
    {
      type: 'button',
      className: 'flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs tabular-nums hover:bg-(--ui-surface-hover)',
      'aria-label': 'Subscription usage',
      onClick: openDetails
    },
    el(StatusDot, { tone }),
    el('span', {}, label || 'Usage')
  )
  return el(Fragment, {}, el(Tip, { label: 'Subscription usage left. Click for details.' }, button), el(DetailsDialog, {}))
}

// ---------------------------------------------------------------- plugin

export default {
  id: PLUGIN_ID,
  name: 'Usage meter',
  defaultEnabled: true,
  description: 'How much of each AI subscription is left (ChatGPT/Codex, Claude, ...), in the status bar.',
  register(ctx) {
    pluginCtx = ctx
    ctx.registerMany([
      { id: 'status', area: STATUSBAR_AREAS.right, order: 110, render: () => el(StatusItem, {}) },
      {
        id: 'palette-show',
        area: PALETTE_AREA,
        data: { id: 'usage-meter.show', label: 'Usage: show subscription limits', keywords: ['usage', 'limits', 'quota', 'subscription', 'codex', 'claude'], run: openDetails }
      },
      {
        id: 'palette-refresh',
        area: PALETTE_AREA,
        data: { id: 'usage-meter.refresh', label: 'Usage: refresh', keywords: ['usage', 'refresh', 'limits'], run: () => refresh({ followUp: true }) }
      }
    ])
    // A turn spends quota; re-read shortly after one finishes (debounced).
    let pending = null
    if (typeof ctx.onEvent === 'function') {
      ctx.onEvent('message.complete', () => {
        if (pending) return
        pending = scheduled(() => {
          pending = null
          refresh()
        }, TURN_DEBOUNCE_MS)
      })
    }
    if (typeof ctx.setInterval === 'function') ctx.setInterval(() => refresh(), POLL_MS)
    if (typeof ctx.addEventListener === 'function' && typeof window !== 'undefined') {
      ctx.addEventListener(window, EVENT_REQUEST, () => broadcast())
      ctx.addEventListener(window, EVENT_OPEN, () => openDetails())
    }
    if (typeof ctx.onDispose === 'function') ctx.onDispose(() => { pluginCtx = null })
    refresh({ followUp: true })
  }
}
