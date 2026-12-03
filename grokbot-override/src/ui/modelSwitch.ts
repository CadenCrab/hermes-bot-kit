// "Switch until reset" (core/modelSwitch.js): the records, the switch itself
// and the switch back. Records live in the override's plugin storage on this
// desktop, so the switch back runs while Hermes Desktop is open (checked with
// the background polls, every few minutes) or the next time it opens.

import { decideSwitchBack, makeSwitchRecord, modelText } from '../core/modelSwitch.js'
import { modelOptionsParams } from '../core/profileConfig.js'
import { displayName, rowKey } from '../core/roster.js'
import { findBot, storageGet, storageSet } from './app'
import { loadBotModel, notify, request, saveBotModel } from './rosterActions'
import { roster2 } from './rosterStores'
import { createStore } from './store'

export const SWITCH_STORE_KEY = 'modelSwitches'
export const SWITCH_BACK_MS = 3 * 60 * 1000

export const switches = createStore<Record<string, any>>({})
let loaded = false

function all(): Record<string, any> {
  if (!loaded) {
    loaded = true
    const kept = storageGet<Record<string, any>>(SWITCH_STORE_KEY, {})
    switches.set(kept && typeof kept === 'object' ? { ...kept } : {})
  }
  return switches.get()
}

function write(next: Record<string, any>) {
  switches.set(next)
  storageSet(SWITCH_STORE_KEY, next)
}

export function switchFor(bot: any) {
  return bot ? all()[rowKey(bot)] || null : null
}

function put(key: string, record: any) {
  const next = { ...all() }
  if (record) next[key] = record
  else delete next[key]
  write(next)
}

function saved(res: any) {
  return Boolean(res?.ok) && res?.applied?.model === true
}

/** Move the bot to `to` and remember `from` for the switch back. */
export async function switchUntilReset(bot: any, { from, to, row }: { from: any; to: any; row: any }) {
  const res: any = await saveBotModel(bot, to)
  if (!saved(res)) {
    const why = res?.confirmation?.accepted === false ? 'the model was not confirmed' : 'the bot’s Hermes did not take the change'
    throw new Error(`Not switched: ${why}`)
  }
  put(rowKey(bot), makeSwitchRecord({ from, to, row }))
  return res
}

/** Put the original model back now (the card's button, or the check). */
export async function switchBack(bot: any, { quiet = false }: { quiet?: boolean } = {}) {
  const key = rowKey(bot)
  const record = all()[key]
  if (!record) return false
  try {
    const res: any = await saveBotModel(bot, record.from)
    if (!saved(res)) throw new Error(res?.confirmation ? 'the model needs your confirmation' : 'the bot’s Hermes did not take the change')
    put(key, null)
    notify('info', `${displayName(bot)} is back on ${modelText(record.from)}.`)
    return true
  } catch (error: any) {
    // Keep the record with the reason; the card offers to try again. No
    // retry loop in the background.
    put(key, { ...record, error: String(error?.message || error) })
    if (!quiet) throw error
    notify('error', `${displayName(bot)}: could not switch back to ${modelText(record.from)} (${String(error?.message || error)}).`)
    return false
  }
}

/** Forget the switch and keep the bot where it is. */
export function keepCurrent(bot: any) {
  put(rowKey(bot), null)
}

/** The connections (bot keys) with a switch waiting, for the poll tick. */
export function pendingSwitchKeys(): string[] {
  return Object.keys(all())
}

/** One background pass for a bot: read its model and the usage, then wait,
 *  switch back, or drop the record. Returns true unless a read failed. */
export async function checkSwitchBack(key: string, live: () => boolean = () => true) {
  const record = all()[key]
  if (!record || record.error) return true
  const bot = findBot(key)
  if (!bot) return true
  try {
    await loadBotModel(bot, { force: true })
    if (!live()) return true
    const model = roster2.models.get()[key]
    if (!model?.loaded) return false
    let options: any = null
    try {
      options = await request(bot, 'model.options', modelOptionsParams())
    } catch {
      options = null
    }
    if (!live()) return true
    const verdict = decideSwitchBack(record, { provider: model.provider, model: model.model }, options)
    if (verdict === 'drop') put(key, null)
    else if (verdict === 'restore') await switchBack(bot, { quiet: true })
    return true
  } catch {
    return false
  }
}

/** Seed a switch record without storage (the preview harness). */
export function primeSwitch(bot: any, record: any) {
  loaded = true
  const next = { ...switches.get() }
  if (record) next[rowKey(bot)] = record
  else delete next[rowKey(bot)]
  switches.set(next)
}
