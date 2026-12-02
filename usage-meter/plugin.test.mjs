import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

// Load plugin.js without the desktop: strip its imports, give it a fake SDK,
// and pull the named helpers out. Same approach as computer-viewer's tests.
const source = fs.readFileSync(new URL('./plugin.js', import.meta.url), 'utf8')

function load({ request, notify = () => {}, window } = {}) {
  const body = source
    .replace(/^import[\s\S]*?from\s+'[^']+'\s*$/gm, '')
    .replace(/^export default /m, 'const __default = ')
    .replace(/^export (async function|function|const) /gm, '$1 ')
  const names = [...source.matchAll(/^export (?:async function|function|const) (\w+)/gm)].map(m => m[1])
  const prelude = `
    const PALETTE_AREA = 'palette'
    const STATUSBAR_AREAS = { right: 'statusBar.right' }
    const host = globalThis.__host
    const atom = v => { let s = v; return { get: () => s, set: n => { s = n } } }
    const useValue = a => a.get()
    const Button = 'Button', Dialog = 'Dialog', DialogContent = 'DialogContent', DialogDescription = 'DialogDescription'
    const DialogHeader = 'DialogHeader', DialogTitle = 'DialogTitle', StatusDot = 'StatusDot', Tip = 'Tip', Fragment = 'Fragment'
    const jsx = (type, props, key) => ({ type, props, key })
    const jsxs = jsx
  `
  const ctx = { __host: { request, notify }, ...(window ? { window, CustomEvent } : {}) }
  vm.createContext(ctx)
  vm.runInContext(`${prelude}\n${body}\nglobalThis.__out = { __default, ${names.join(', ')} }`, ctx)
  return ctx.__out
}

const NOW = Date.parse('2026-12-02T12:00:00Z')
const inH = h => new Date(NOW + h * 3600e3).toISOString()

const OPTIONS = {
  providers: [
    {
      slug: 'openai-codex', name: 'OpenAI Codex', authenticated: true, is_current: true,
      usage: { windows: [
        { label: 'Weekly', used_percent: 40, resets_at: inH(72), scope: 'account' },
        { label: '5-hour', used_percent: 85, resets_at: inH(2), scope: 'account' }
      ] }
    },
    {
      slug: 'anthropic', name: 'Anthropic', authenticated: true,
      usage: { windows: [
        { label: 'Session', used_percent: 10, resets_at: inH(4), scope: 'account' },
        { label: 'Opus weekly', used_percent: 100, resets_at: inH(30), scope: 'model' }
      ] }
    },
    { slug: 'nearai', name: 'NEAR AI', authenticated: true },
    { slug: 'gemini', name: 'Gemini', authenticated: false },
    {
      slug: 'openrouter', name: 'OpenRouter', authenticated: true,
      usage: { accounts: [
        { id: 'a', label: '', state: 'limited', resets_at: inH(1), windows: [{ label: 'Daily', used_percent: 100 }] },
        { id: 'b', label: 'Work', state: 'ready', windows: [{ label: 'Daily', used_percent: 30 }] }
      ] }
    }
  ]
}

test('summarize: signed-in providers only, reported first, tightest window', () => {
  const m = load()
  const rows = m.summarize(OPTIONS)
  assert.deepEqual([...rows.map(r => r.slug)], ['openai-codex', 'anthropic', 'openrouter', 'nearai'])
  const codex = rows[0]
  assert.equal(codex.short, 'ChatGPT')
  assert.equal(codex.tightest.label, '5-hour')
  assert.equal(codex.tightest.remaining, 15)
  assert.equal(codex.limited, false)
})

test('a used-up model-only window never marks the whole login out', () => {
  const rows = load().summarize(OPTIONS)
  const claude = rows.find(r => r.slug === 'anthropic')
  assert.equal(claude.limited, false)
  assert.equal(claude.tightest.label, 'Session')
  assert.equal(claude.tightest.remaining, 90)
  // Still listed in the details, after the whole-plan windows.
  assert.equal(claude.windows.at(-1).label, 'Opus weekly')
  assert.equal(claude.windows.at(-1).remaining, 0)
})

test('pools: best live account counts, labels fall back to Account N', () => {
  const rows = load().summarize(OPTIONS)
  const or = rows.find(r => r.slug === 'openrouter')
  assert.equal(or.kind, 'accounts')
  assert.equal(or.accounts[0].label, 'Account 1')
  assert.equal(or.tightest.remaining, 70)
  assert.equal(or.limited, false)
})

test('providers without a usage API are listed as not reported, never guessed', () => {
  const rows = load().summarize(OPTIONS)
  const near = rows.find(r => r.slug === 'nearai')
  assert.equal(near.kind, 'none')
  assert.equal(near.tightest, null)
})

test('status label and tone', () => {
  const m = load()
  const rows = m.summarize(OPTIONS)
  assert.equal(m.statusLabel(rows), 'ChatGPT 15% · Claude 90% · OpenRouter 70%')
  assert.equal(m.worstTone(rows), 'warn')
  assert.equal(m.statusLabel([]), '')
  assert.equal(m.toneFor(5, false), 'bad')
  assert.equal(m.toneFor(50, true), 'bad')
  assert.equal(m.toneFor(null, false), 'muted')
})

test('formatIn', () => {
  const m = load()
  assert.equal(m.formatIn(NOW + 192 * 60e3, NOW), '3h 12m')
  assert.equal(m.formatIn(NOW + 52 * 3600e3, NOW), '2d 4h')
  assert.equal(m.formatIn(NOW + 12 * 60e3, NOW), '12m')
  assert.equal(m.formatIn(NOW - 1, NOW), 'now')
  assert.equal(m.formatIn(null, NOW), null)
})

test('alerts fire once per window per reset cycle', () => {
  const m = load()
  const rows = m.summarize({ providers: [{ slug: 'anthropic', name: 'Anthropic', authenticated: true, usage: { windows: [
    { label: 'Session', used_percent: 93, resets_at: inH(1) },
    { label: 'Weekly', used_percent: 50, resets_at: inH(48) }
  ] } }] })
  const first = m.newAlerts(rows, [])
  assert.equal(first.length, 1)
  assert.match(m.alertMessage(first[0], NOW), /^Claude: Session 7% left, resets in 1h\.$/)
  assert.equal(m.newAlerts(rows, first.map(a => a.key)).length, 0)
})

test('plugin registers status item and palette commands, then reads model.options', async () => {
  const calls = []
  const m = load({ request: async (method, params) => { calls.push([method, params]); return OPTIONS } })
  const registered = []
  const store = {}
  m.__default.register({
    registerMany: cs => registered.push(...cs),
    setTimeout: () => () => {},
    setInterval: () => () => {},
    onEvent: () => () => {},
    onDispose: () => {},
    storage: { get: (k, f) => (k in store ? store[k] : f), set: (k, v) => { store[k] = v } }
  })
  assert.deepEqual([...registered.map(c => c.area)], ['statusBar.right', 'palette', 'palette'])
  await m.refresh()
  assert.equal(calls[0][0], 'model.options')
  assert.equal(calls[0][1].include_unconfigured, false)
})

test('a failed read shows an error instead of throwing', async () => {
  const m = load({ request: async () => { throw new Error('socket closed') } })
  await m.refresh()
  // No throw is the contract; the status item falls back to "Usage".
  assert.equal(m.statusLabel([]), '')
})

test('window events: broadcasts its chip state, answers request, opens on open', async () => {
  const win = new EventTarget()
  const seen = []
  win.addEventListener('hermes-bot-kit:usage-meter:update', e => seen.push(e.detail))
  const m = load({ request: async () => OPTIONS, window: win })
  const listeners = []
  m.__default.register({
    registerMany: () => {},
    setTimeout: () => () => {},
    setInterval: () => () => {},
    onEvent: () => () => {},
    onDispose: () => {},
    addEventListener: (target, type, fn) => { target.addEventListener(type, fn); listeners.push(type); return () => {} },
    storage: { get: (k, f) => f, set: () => {} }
  })
  await m.refresh()
  assert.deepEqual([...listeners], [m.EVENT_REQUEST, m.EVENT_OPEN])
  const last = seen.at(-1)
  assert.equal(last.label, 'ChatGPT 15% · Claude 90% · OpenRouter 70%')
  assert.equal(last.tone, 'warn')
  const before = seen.length
  win.dispatchEvent(new CustomEvent(m.EVENT_REQUEST))
  assert.equal(seen.length, before + 1)
  win.dispatchEvent(new CustomEvent(m.EVENT_OPEN))
  assert.equal(seen.at(-1).label, last.label)
})
