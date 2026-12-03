// "Switch until reset": when a bot's subscription is used up (or nearly), move
// the bot to another connected model and put the original back once the plan
// resets. Pure helpers; the Usage card (ui/UsageCard.tsx) offers the switch
// and ui/modelSwitch.ts keeps the records and switches back.
//
// A switch record, kept per bot (rowKey) in the override's plugin storage:
//   { from: {provider, model}, to: {provider, model}, untilMs, fromSlug,
//     startedAt, error? }
// `untilMs` is the reset time of the limit that ran out (null when the
// provider did not say). The switch back happens only while the bot is still
// on `to`: a model the person picked by hand in the meantime is kept.

import { isConnected, providerMatches, providerModels } from './profileConfig.js'
import { ALERT_PERCENT, LOW_PERCENT, subscriptionRows } from './subscriptionUsage.js'

/** Switch back at the latest a week after the switch, even with no reset
 *  time reported: plans reset at least weekly. */
export const MAX_SWITCH_MS = 7 * 24 * 3600e3

/** The Usage row of the bot's own provider, or null. */
export function currentUsageRow(options, current) {
  return subscriptionRows(options, current).find(r => r.current) || null
}

/** Offer a switch when the bot's own plan is used up or at LOW_PERCENT or less. */
export function shouldOfferSwitch(row) {
  if (!row || row.kind === 'none') return false
  if (row.limited) return true
  return Boolean(row.tightest) && row.tightest.remaining <= LOW_PERCENT
}

/** When the limit that ran out (or is running out) resets, ms or null. */
export function resetAt(row) {
  if (!row) return null
  if (row.limited) {
    const times = row.kind === 'accounts'
      ? row.accounts.map(a => a.resetMs).filter(ms => ms !== null)
      : row.windows.filter(w => w.scope === 'account' && w.remaining <= 0).map(w => w.resetMs).filter(ms => ms !== null)
    if (!times.length) return null
    // A pool is back when its first account is; one login when every
    // used-up window is.
    return row.kind === 'accounts' ? Math.min(...times) : Math.max(...times)
  }
  return row.tightest?.resetMs ?? null
}

/**
 * Where the bot could go meanwhile: every other connected provider with at
 * least one model, skipping plans that are used up or nearly so. Plans with
 * room come first (most left first), then providers with no usage API (an API
 * key: no plan limit Hermes can read, and it may bill per use).
 */
export function switchCandidates(options, current) {
  const rows = subscriptionRows(options, current)
  const out = []
  for (const p of Array.isArray(options?.providers) ? options.providers : []) {
    if (!isConnected(p) || providerMatches(p, current)) continue
    const models = providerModels(p)
    if (!models.length) continue
    const row = rows.find(r => r.slug === p.slug) || null
    if (row?.limited) continue
    const left = row?.tightest ? row.tightest.remaining : null
    if (left !== null && left <= ALERT_PERCENT) continue
    out.push({
      provider: p.slug,
      name: p.name || p.slug,
      models,
      model: models[0],
      left,
      note: left === null ? 'No plan limit reported; may bill per use' : `${left}% left`
    })
  }
  const rank = c => (c.left === null ? -1 : c.left)
  return out.sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))
}

export function makeSwitchRecord({ from, to, row, now = Date.now() }) {
  return {
    from: { provider: String(from?.provider || ''), model: String(from?.model || '') },
    to: { provider: String(to?.provider || ''), model: String(to?.model || '') },
    fromSlug: String(row?.slug || from?.provider || ''),
    untilMs: resetAt(row),
    startedAt: now
  }
}

function sameModel(a, b) {
  return String(a?.provider || '') === String(b?.provider || '') && String(a?.model || '') === String(b?.model || '')
}

/**
 * What to do with a record now: 'wait', 'restore' (put `from` back) or
 * 'drop' (forget it: the bot is on another model than the switch set).
 * `model` is the bot's current {provider, model} (null: not read yet);
 * `options` the latest model.options (to see whether the plan is back early).
 */
export function decideSwitchBack(record, model, options, now = Date.now()) {
  if (!record || !record.to) return 'drop'
  if (record.error) return 'wait'
  if (!model) return 'wait'
  if (!sameModel(model, record.to)) return 'drop'
  if (record.untilMs !== null && record.untilMs !== undefined && now >= record.untilMs) return 'restore'
  if (now - Number(record.startedAt || 0) >= MAX_SWITCH_MS) return 'restore'
  // The plan came back early (a reset the provider did not time, or more
  // credit): its row is no longer low.
  if (options) {
    const row = subscriptionRows(options, record.fromSlug).find(r => r.current) || null
    if (row && row.kind !== 'none' && !shouldOfferSwitch(row) && row.tightest) return 'restore'
  }
  return 'wait'
}

/** The model's own name ("gpt-6"), the provider when no model is set, or
 *  "the profile default" when neither is. */
export function modelText(value) {
  if (value?.model) return String(value.model)
  if (value?.provider) return String(value.provider)
  return 'the profile default'
}
