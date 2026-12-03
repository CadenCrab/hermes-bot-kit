// The Today card's helpers (core/today.js): due text and colour, the view
// split, and links that may open.
import assert from 'node:assert/strict'
import test from 'node:test'

import { dueMs, dueText, dueTone, kindLabel, safeLink, TODAY_RPC, todayView } from '../src/core/today.js'

const NOW = new Date(2026, 11, 3, 10, 0).getTime() // Thu 3 Dec 2026, 10:00 local

test('the card calls the plugin’s own RPC', () => {
  assert.equal(TODAY_RPC, 'plugin.today.api')
})

test('due text', () => {
  assert.equal(dueText('', NOW), '')
  assert.equal(dueText('2026-12-03', NOW), 'Today')
  assert.equal(dueText('2026-12-04', NOW), 'Tomorrow')
  assert.equal(dueText('2026-12-02', NOW), 'Overdue')
  assert.match(dueText(new Date(2026, 11, 3, 17, 0).toISOString(), NOW), /^Today /)
  assert.match(dueText(new Date(2026, 11, 3, 8, 0).toISOString(), NOW), /^Was due /)
  assert.match(dueText('2026-12-07', NOW), /^\S+$/) // a weekday name
  assert.ok(!/Today|Tomorrow|Overdue/.test(dueText('2027-01-15', NOW)))
  assert.equal(dueText('nonsense', NOW), '')
})

test('due tone', () => {
  assert.equal(dueTone('2026-12-02', NOW), 'overdue')
  assert.equal(dueTone('2026-12-03', NOW), 'soon')
  assert.equal(dueTone('2026-12-20', NOW), '')
  assert.equal(dueTone('', NOW), '')
  assert.equal(dueMs('2026-12-03'), new Date(2026, 11, 3, 23, 59).getTime())
})

test('view: open in the plugin’s order, closed apart, junk dropped', () => {
  const view = todayView({ items: [
    { id: 'td_1', title: 'A', status: 'open' },
    { id: 'td_2', title: 'B', status: 'done' },
    { id: 'td_3', title: 'C', status: 'open' },
    { id: 'td_4', status: 'open' },
    null
  ] })
  assert.deepEqual(view.open.map(i => i.id), ['td_1', 'td_3'])
  assert.deepEqual(view.closed.map(i => i.id), ['td_2'])
  assert.deepEqual(todayView(null), { open: [], closed: [] })
})

test('labels and links', () => {
  assert.equal(kindLabel('package'), 'Package')
  assert.equal(kindLabel('weird'), 'Note')
  assert.equal(safeLink('https://example.com/a'), 'https://example.com/a')
  assert.equal(safeLink('javascript:alert(1)'), '')
  assert.equal(safeLink(''), '')
})
