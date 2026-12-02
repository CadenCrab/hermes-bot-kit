// The profile panel's Usage card: rows from model.options usage blocks.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import { accountStateText, resetsIn, rowDetail, rowSummary, subscriptionRows, usageTone, usageWindows } from '../src/core/subscriptionUsage.js'

const NOW = Date.parse('2026-12-02T12:00:00Z')
const at = h => new Date(NOW + h * 3600e3).toISOString()

const OPTIONS = {
  providers: [
    { slug: 'example', name: 'Example', authenticated: true },
    { slug: 'openai-codex', name: 'OpenAI Codex', authenticated: true, usage: { windows: [
      { label: '5-hour', used_percent: 38, resets_at: at(3.2), scope: 'account' },
      { label: 'Weekly', used_percent: 82, resets_at: at(52), scope: 'account' }
    ] } },
    { slug: 'anthropic', name: 'Anthropic', authenticated: true, aliases: ['claude'], usage: { windows: [
      { label: 'Session', used_percent: 12, resets_at: at(4.5) },
      { label: 'Opus weekly', used_percent: 100, resets_at: at(30), scope: 'model' }
    ] } },
    { slug: 'gemini', name: 'Gemini', authenticated: false, usage: { windows: [{ label: 'Daily', used_percent: 10 }] } },
    { slug: 'openrouter', name: 'OpenRouter', authenticated: true, usage: { accounts: [
      { id: 'a', state: 'limited', resets_at: at(1), windows: [{ label: 'Daily', used_percent: 100 }] },
      { id: 'b', label: 'Work', state: 'ready', windows: [{ label: 'Daily', used_percent: 30 }] }
    ] } }
  ]
}

const slugs = rows => rows.map(r => r.slug)

test('signed-in providers only; reported first, the bot’s own first among them', () => {
  const rows = subscriptionRows(OPTIONS, 'claude')
  assert.deepEqual(slugs(rows), ['anthropic', 'openai-codex', 'openrouter', 'example'])
  assert.equal(rows[0].current, true)
  assert.equal(rows.find(r => r.slug === 'example').kind, 'none')
})

test('tightest whole-plan window, and a used-up model window never empties the plan', () => {
  const rows = subscriptionRows(OPTIONS)
  const codex = rows.find(r => r.slug === 'openai-codex')
  assert.equal(codex.tightest.label, 'Weekly')
  assert.equal(codex.tightest.remaining, 18)
  const claude = rows.find(r => r.slug === 'anthropic')
  assert.equal(claude.limited, false)
  assert.equal(claude.tightest.label, 'Session')
  assert.deepEqual(claude.windows.map(w => w.label), ['Session', 'Opus weekly'])
})

test('pools: the best live account; labels fall back to Account N', () => {
  const pool = subscriptionRows(OPTIONS).find(r => r.slug === 'openrouter')
  assert.equal(pool.kind, 'accounts')
  assert.equal(pool.tightest.remaining, 70)
  assert.equal(pool.accounts[0].label, 'Account 1')
  assert.equal(accountStateText(pool.accounts[0], NOW), 'Limited · back in 1h')
})

test('row texts', () => {
  const rows = subscriptionRows(OPTIONS)
  const codex = rows.find(r => r.slug === 'openai-codex')
  assert.equal(rowSummary(codex), '18% left')
  assert.equal(rowDetail(codex, NOW), 'Weekly · resets in 2d 4h')
  const none = rows.find(r => r.slug === 'example')
  assert.equal(rowSummary(none), 'Not reported')
  const out = subscriptionRows({ providers: [{ slug: 'anthropic', authenticated: true, usage: { windows: [{ label: 'Weekly', used_percent: 100, resets_at: at(5), scope: 'account' }] } }] })[0]
  assert.equal(out.limited, true)
  assert.equal(rowSummary(out), 'Used up')
  assert.equal(rowDetail(out, NOW), 'Back in 5h')
})

test('helpers', () => {
  assert.equal(resetsIn(NOW + 192 * 60e3, NOW), '3h 12m')
  assert.equal(resetsIn(NOW - 1, NOW), 'now')
  assert.equal(resetsIn(null, NOW), null)
  assert.equal(usageTone(50), 'good')
  assert.equal(usageTone(15), 'warn')
  assert.equal(usageTone(5), 'bad')
  assert.equal(usageTone(null), 'muted')
  assert.deepEqual(usageWindows([{ label: 'x', used_percent: null }, { label: 'y', used_percent: 'abc' }]), [])
  assert.deepEqual(subscriptionRows(null), [])
})

test('the panel draws the Usage card under the Model row', () => {
  const panel = fs.readFileSync(new URL('../src/ui/Profile.tsx', import.meta.url), 'utf8')
  assert.match(panel, /<ModelCard bot=\{bot\} \/>\s*<UsageCard bot=\{bot\} \/>/)
})
