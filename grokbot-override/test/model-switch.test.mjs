// "Switch until reset": when to offer it, where the bot can go meanwhile, and
// when (and whether) to put the original model back.
import assert from 'node:assert/strict'
import test from 'node:test'

import { currentUsageRow, decideSwitchBack, makeSwitchRecord, MAX_SWITCH_MS, modelText, resetAt, shouldOfferSwitch, switchCandidates } from '../src/core/modelSwitch.js'

const NOW = Date.parse('2026-12-03T12:00:00Z')
const at = h => new Date(NOW + h * 3600e3).toISOString()

function options({ claudeUsed = 100, codexUsed = 30 } = {}) {
  return {
    providers: [
      { slug: 'anthropic', name: 'Anthropic', models: ['claude-opus-5-5'], authenticated: true, usage: { windows: [
        { label: 'Session (5h)', used_percent: claudeUsed, resets_at: at(2), scope: 'account' },
        { label: 'Opus weekly', used_percent: 100, resets_at: at(90), scope: 'model' }
      ] } },
      { slug: 'openai-codex', name: 'OpenAI Codex', models: ['gpt-6', 'gpt-6-mini'], authenticated: true, usage: { windows: [
        { label: '5-hour', used_percent: codexUsed, resets_at: at(1), scope: 'account' }
      ] } },
      { slug: 'nearai', name: 'NEAR AI', models: ['deepseek-v4'], is_user_defined: true },
      { slug: 'gemini', name: 'Google Gemini', authenticated: false, models: ['gemini-x'] },
      { slug: 'openrouter', name: 'OpenRouter', authenticated: true, models: [] },
      { slug: 'nous', name: 'Nous', authenticated: true, models: ['hermes-5'], usage: { windows: [{ label: 'Credits', used_percent: 95, scope: 'account' }] } }
    ]
  }
}

test('offered when the bot’s plan is used up or at 20% or less, not otherwise', () => {
  assert.equal(shouldOfferSwitch(currentUsageRow(options(), 'anthropic')), true)
  assert.equal(shouldOfferSwitch(currentUsageRow(options({ claudeUsed: 85 }), 'anthropic')), true)
  assert.equal(shouldOfferSwitch(currentUsageRow(options({ claudeUsed: 50 }), 'anthropic')), false)
  // A provider without a usage API, or no current provider: nothing to offer.
  assert.equal(shouldOfferSwitch(currentUsageRow(options(), 'nearai')), false)
  assert.equal(shouldOfferSwitch(currentUsageRow(options(), '')), false)
})

test('a per-model window alone never counts as the plan running out', () => {
  // Opus weekly is at 100% but the session window has room.
  const row = currentUsageRow(options({ claudeUsed: 10 }), 'anthropic')
  assert.equal(row.limited, false)
  assert.equal(shouldOfferSwitch(row), false)
})

test('candidates: connected, other providers with models, room first, used-up or nearly out skipped', () => {
  const list = switchCandidates(options(), 'anthropic')
  assert.deepEqual(list.map(c => c.provider), ['openai-codex', 'nearai'])
  assert.equal(list[0].model, 'gpt-6')
  assert.deepEqual(list[0].models, ['gpt-6', 'gpt-6-mini'])
  assert.equal(list[0].note, '70% left')
  assert.match(list[1].note, /may bill per use/)
  // Codex used up too: only the API-key provider is left.
  assert.deepEqual(switchCandidates(options({ codexUsed: 100 }), 'anthropic').map(c => c.provider), ['nearai'])
})

test('the reset time is the one of the limit that ran out', () => {
  assert.equal(resetAt(currentUsageRow(options(), 'anthropic')), Date.parse(at(2)))
  assert.equal(resetAt(currentUsageRow(options({ claudeUsed: 85 }), 'anthropic')), Date.parse(at(2)))
  assert.equal(resetAt(currentUsageRow(options(), 'nous')), null)
  assert.equal(resetAt(null), null)
})

const FROM = { provider: 'anthropic', model: 'claude-opus-5-5' }
const TO = { provider: 'openai-codex', model: 'gpt-6' }

test('switch back at the reset, only while the bot is still on the switched model', () => {
  const record = makeSwitchRecord({ from: FROM, to: TO, row: currentUsageRow(options(), 'anthropic'), now: NOW })
  assert.equal(record.untilMs, Date.parse(at(2)))
  assert.equal(decideSwitchBack(record, TO, options(), NOW + 3600e3), 'wait')
  assert.equal(decideSwitchBack(record, TO, null, NOW + 2 * 3600e3), 'restore')
  // Picked another model by hand meanwhile: keep it, forget the switch.
  assert.equal(decideSwitchBack(record, { provider: 'nearai', model: 'deepseek-v4' }, null, NOW + 3 * 3600e3), 'drop')
  // Model not read yet: wait.
  assert.equal(decideSwitchBack(record, null, null, NOW + 3 * 3600e3), 'wait')
})

test('back early when the plan has room again; at the latest after a week', () => {
  const record = makeSwitchRecord({ from: FROM, to: TO, row: currentUsageRow(options(), 'nous'), now: NOW })
  assert.equal(record.untilMs, null)
  assert.equal(decideSwitchBack({ ...record, fromSlug: 'anthropic' }, TO, options({ claudeUsed: 40 }), NOW + 60e3), 'restore')
  assert.equal(decideSwitchBack({ ...record, fromSlug: 'anthropic' }, TO, options(), NOW + 60e3), 'wait')
  assert.equal(decideSwitchBack(record, TO, null, NOW + MAX_SWITCH_MS), 'restore')
})

test('a failed switch back waits for the person', () => {
  const record = { ...makeSwitchRecord({ from: FROM, to: TO, row: null, now: NOW }), error: 'needs confirmation' }
  assert.equal(decideSwitchBack(record, TO, null, NOW + MAX_SWITCH_MS * 2), 'wait')
  assert.equal(decideSwitchBack(null, TO, null, NOW), 'drop')
})

test('model text', () => {
  assert.equal(modelText(FROM), 'claude-opus-5-5')
  assert.equal(modelText({ provider: 'nearai', model: '' }), 'nearai')
  assert.equal(modelText({ provider: '', model: '' }), 'the profile default')
})
