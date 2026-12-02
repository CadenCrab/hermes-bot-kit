// Subscription usage for the profile panel's Usage card: how much of each
// signed-in plan is left on the bot's machine, and when each limit resets.
//
// Source: the `usage` block Hermes attaches to model.options provider rows
// (Hermes Agent, MIT, (c) Nous Research: hermes_cli/inventory.py _apply_usage,
// contract ProviderUsage in tui_gateway/contracts/config_free_tier_control.py):
//   usage.windows  [{label, used_percent, resets_at, scope}]   one login
//   usage.accounts [{id, label, windows, state, resets_at}]    a credential pool
// Hermes fills it from its own cache, refreshes that in the background (at most
// every 2 minutes) and drops readings older than 15 minutes, so nothing here is
// a guess: a provider without a usage API is "not reported". The same reading
// as the kit's usage-meter plugin (usage-meter/plugin.js), which draws it in
// the status bar the override hides.

export const LOW_PERCENT = 20
export const ALERT_PERCENT = 10

const SHORT_NAMES = {
  'openai-codex': 'ChatGPT',
  anthropic: 'Claude',
  openrouter: 'OpenRouter',
  nous: 'Nous'
}

function clampPercent(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(100, n))
}

function parseMs(iso) {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

export function shortProviderName(provider) {
  const slug = String(provider?.slug || '')
  return SHORT_NAMES[slug] || provider?.name || slug || 'Provider'
}

/** Wire windows to view windows: whole-plan windows first (they can stop
 *  every model), each group tightest first. */
export function usageWindows(windows) {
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
  return out.sort((a, b) => (a.scope === 'model') - (b.scope === 'model') || a.remaining - b.remaining)
}

const ACCOUNT_STATES = new Set(['ready', 'limited', 'unknown', 'unavailable'])

/**
 * The Usage card's rows from a model.options result. Only signed-in providers
 * (Hermes marks the rest `authenticated: false`). kind: 'windows' (one login),
 * 'accounts' (a pool), 'none' (no usage API). `current` marks the bot's own
 * provider (slug, name or alias).
 */
export function subscriptionRows(options, current = '') {
  const rows = []
  const want = String(current || '').trim()
  for (const p of Array.isArray(options?.providers) ? options.providers : []) {
    if (!p || !p.slug || p.authenticated === false) continue
    const isCurrent = Boolean(want) && (p.slug === want || p.name === want || (p.aliases || []).includes(want))
    const base = { slug: p.slug, name: p.name || p.slug, short: shortProviderName(p), current: isCurrent }
    const usage = p.usage || null
    if (usage && Array.isArray(usage.accounts) && usage.accounts.length) {
      const accounts = usage.accounts.map((a, i) => ({
        id: String(a?.id || i),
        label: String(a?.label || '') || `Account ${i + 1}`,
        state: ACCOUNT_STATES.has(a?.state) ? a.state : 'unknown',
        resetMs: parseMs(a?.resets_at),
        windows: usageWindows(a?.windows)
      }))
      // A pool is as good as its best live account: Hermes rotates to it.
      const best = accounts
        .filter(a => a.state === 'ready' && a.windows.length)
        .map(a => a.windows[0])
        .sort((x, y) => y.remaining - x.remaining)[0] || null
      const limited = accounts.every(a => a.state === 'limited' || a.state === 'unavailable')
      rows.push({ ...base, kind: 'accounts', accounts, windows: [], tightest: best, limited })
      continue
    }
    const windows = usageWindows(usage?.windows)
    if (windows.length) {
      const accountWide = windows.filter(w => w.scope === 'account')
      const tightest = (accountWide.length ? accountWide : windows)[0]
      rows.push({ ...base, kind: 'windows', accounts: [], windows, tightest, limited: accountWide.some(w => w.remaining <= 0) })
      continue
    }
    rows.push({ ...base, kind: 'none', accounts: [], windows: [], tightest: null, limited: false })
  }
  // Reported first, the bot's own provider first among those, then by name.
  const rank = r => (r.kind === 'none' ? 1 : 0)
  return rows.sort((a, b) => rank(a) - rank(b) || Number(b.current) - Number(a.current) || a.short.localeCompare(b.short))
}

export function usageTone(remaining, limited = false) {
  if (limited) return 'bad'
  if (remaining === null || remaining === undefined) return 'muted'
  if (remaining <= ALERT_PERCENT) return 'bad'
  if (remaining <= LOW_PERCENT) return 'warn'
  return 'good'
}

/** `3h 12m`, `2d 4h`, `12m`, `now`; null when unknown. */
export function resetsIn(ms, now = Date.now()) {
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

/** The collapsed row's right-hand text: `62% left`, `Used up`, `—`. */
export function rowSummary(row) {
  if (row.limited) return 'Used up'
  if (!row.tightest) return row.kind === 'none' ? 'Not reported' : 'Not known yet'
  return `${row.tightest.remaining}% left`
}

/** The collapsed row's sub line: which window is tightest and when it resets. */
export function rowDetail(row, now = Date.now()) {
  if (row.kind === 'none') return 'No usage limits reported'
  if (row.limited) {
    const back = row.kind === 'accounts'
      ? Math.min(...row.accounts.map(a => a.resetMs).filter(ms => ms !== null))
      : Math.max(...row.windows.filter(w => w.scope === 'account' && w.remaining <= 0).map(w => w.resetMs ?? -Infinity))
    const when = Number.isFinite(back) ? resetsIn(back, now) : null
    return when ? `Back in ${when}` : 'Waiting for a reset'
  }
  const t = row.tightest
  if (!t) return 'Hermes has not read it yet'
  const when = resetsIn(t.resetMs, now)
  return when ? `${t.label} · resets in ${when}` : t.label
}

export function accountStateText(account, now = Date.now()) {
  if (account.state === 'limited') {
    const when = resetsIn(account.resetMs, now)
    return when ? `Limited · back in ${when}` : 'Limited'
  }
  if (account.state === 'unknown') return 'Not known yet'
  if (account.state === 'unavailable') return 'Signed out'
  return ''
}
