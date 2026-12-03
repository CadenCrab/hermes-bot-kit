// The profile panel's Today card: the short list a bot keeps with the kit's
// `today` agent plugin (today/ in this repo). The card reads it with the
// plugin's RPC, `plugin.today.api {op: 'list'}`, and marks items done, undone
// or dismissed with the same call. Pure helpers here; ui/TodayCard.tsx draws.

export const TODAY_PLUGIN = 'today'
export const TODAY_RPC = `plugin.${TODAY_PLUGIN}.api`

const KIND_LABELS = {
  deadline: 'Deadline',
  event: 'Event',
  email: 'Email',
  package: 'Package',
  task: 'Task',
  reminder: 'Reminder',
  note: 'Note'
}

export function kindLabel(kind) {
  return KIND_LABELS[kind] || 'Note'
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function startOfDay(ms) {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Local ms for an item's due (an all-day date is the end of that day). */
export function dueMs(due) {
  if (!due) return null
  if (DATE_ONLY.test(due)) {
    const [y, m, d] = due.split('-').map(Number)
    return new Date(y, m - 1, d, 23, 59).getTime()
  }
  const ms = Date.parse(due)
  return Number.isFinite(ms) ? ms : null
}

function clock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** "Overdue", "Today 5:00 PM", "Today", "Tomorrow", "Fri", "Jan 15". */
export function dueText(due, now = Date.now()) {
  const ms = dueMs(due)
  if (ms === null) return ''
  const allDay = DATE_ONLY.test(due)
  const days = Math.round((startOfDay(ms) - startOfDay(now)) / 86400e3)
  if (ms < now && (!allDay || days < 0)) return days === 0 ? `Was due ${clock(ms)}` : 'Overdue'
  if (days === 0) return allDay ? 'Today' : `Today ${clock(ms)}`
  if (days === 1) return allDay ? 'Tomorrow' : `Tomorrow ${clock(ms)}`
  if (days < 7) return new Date(ms).toLocaleDateString([], { weekday: 'short' }) + (allDay ? '' : ` ${clock(ms)}`)
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

/** 'overdue' | 'soon' (within a day) | '' for the due chip's colour. */
export function dueTone(due, now = Date.now()) {
  const ms = dueMs(due)
  if (ms === null) return ''
  if (ms < now) return 'overdue'
  if (ms - now <= 24 * 3600e3) return 'soon'
  return ''
}

/** The card's rows from a list answer: open items (as the plugin sorted them)
 *  and the ones closed in the last day (for undo). */
export function todayView(answer) {
  const items = Array.isArray(answer?.items) ? answer.items.filter(i => i && i.id && i.title) : []
  return {
    open: items.filter(i => i.status === 'open'),
    closed: items.filter(i => i.status !== 'open')
  }
}

/** Only http(s) links open. */
export function safeLink(link) {
  return /^https?:\/\//i.test(String(link || '')) ? String(link) : ''
}
