// The bot sheet's Provider select lists only providers this machine is
// signed in to (API key or subscription login), not Hermes's whole catalogue.
import assert from 'node:assert/strict'
import test from 'node:test'

import { isConnected, providerLabel, usableProviders } from '../src/core/profileConfig.js'

// model.options rows as hermes_cli/inventory.py marks them.
const OPTIONS = {
  providers: [
    { slug: 'openai-codex', name: 'OpenAI Codex', authenticated: true, auth_type: 'oauth', models: ['gpt-6'] },
    { slug: 'anthropic', name: 'Anthropic', authenticated: true, auth_type: 'api_key', models: ['claude-opus-5-5'] },
    { slug: 'gemini', name: 'Google Gemini', authenticated: false, auth_type: 'api_key', key_env: 'GEMINI_API_KEY', models: [], warning: 'paste GEMINI_API_KEY to activate' },
    { slug: 'xai', name: 'xAI', authenticated: false, models: [] },
    { slug: 'nearai', name: 'NEAR AI', is_user_defined: true, models: ['deepseek-v4'] },
    { slug: 'nous', name: 'Nous Portal', authenticated: false, source: 'configured-current', models: ['hermes-5'], aliases: ['nous-portal'] },
    { name: 'no slug' },
    null
  ]
}

const slugs = rows => rows.map(p => p.slug)

test('only connected providers are offered', () => {
  assert.deepEqual(slugs(usableProviders(OPTIONS)), ['openai-codex', 'anthropic', 'nearai'])
})

test('a row without the flag (custom endpoint, older Hermes) counts as connected', () => {
  assert.equal(isConnected({ slug: 'nearai' }), true)
  assert.equal(isConnected({ slug: 'gemini', authenticated: false }), false)
  assert.equal(isConnected(null), false)
})

test("the bot's current provider stays listed even when it is not connected", () => {
  assert.deepEqual(slugs(usableProviders(OPTIONS, 'nous')), ['openai-codex', 'anthropic', 'nearai', 'nous'])
  assert.deepEqual(slugs(usableProviders(OPTIONS, 'nous-portal')), ['openai-codex', 'anthropic', 'nearai', 'nous'])
  assert.deepEqual(slugs(usableProviders(OPTIONS, 'anthropic')), ['openai-codex', 'anthropic', 'nearai'])
})

test('labels say when a kept provider is not connected', () => {
  assert.equal(providerLabel(OPTIONS.providers[0]), 'OpenAI Codex')
  assert.equal(providerLabel(OPTIONS.providers[5]), 'Nous Portal (not connected)')
  assert.equal(providerLabel({ slug: 'x' }), 'x')
})

test('no catalogue, no providers', () => {
  assert.deepEqual(usableProviders(null), [])
  assert.deepEqual(usableProviders({}), [])
})
