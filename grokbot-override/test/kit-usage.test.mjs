// The Usage meter chip in the roster footer: events and detail sanitising.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import { readUsageDetail, USAGE_EVENT_OPEN, USAGE_EVENT_REQUEST, USAGE_EVENT_UPDATE } from '../src/core/kitUsage.js'

test('event names match the usage-meter plugin', () => {
  const meter = fs.readFileSync(new URL('../../usage-meter/plugin.js', import.meta.url), 'utf8')
  for (const name of [USAGE_EVENT_UPDATE, USAGE_EVENT_REQUEST, USAGE_EVENT_OPEN]) assert.ok(meter.includes(`'${name}'`), name)
})

test('readUsageDetail keeps a label and a known tone only', () => {
  assert.deepEqual(readUsageDetail({ label: 'ChatGPT 62% · Claude 88%', tone: 'good' }), { label: 'ChatGPT 62% · Claude 88%', tone: 'good' })
  assert.deepEqual(readUsageDetail({ label: 'Claude 9%', tone: 'nope' }), { label: 'Claude 9%', tone: 'muted' })
  assert.equal(readUsageDetail({ label: '', tone: 'good' }), null)
  assert.equal(readUsageDetail({ label: 42 }), null)
  assert.equal(readUsageDetail(null), null)
  assert.equal(readUsageDetail({ label: 'x'.repeat(500) }).label.length, 120)
})

test('the roster footer renders the chip', () => {
  const roster = fs.readFileSync(new URL('../src/ui/Roster.tsx', import.meta.url), 'utf8')
  assert.match(roster, /gbo-roster-foot[\s\S]*<KitUsageChip \/>/)
})
