// The Usage meter plugin (usage-meter/, this kit) draws its chip in Hermes's
// status bar, which the override hides. While the override is on, the roster
// footer shows the same chip instead. The two plugins talk only through
// window events, so either works without the other:
//   update  <- detail { label, tone, loading, error }  (the meter, on every change)
//   request -> ask the meter to send its current state
//   open    -> ask the meter to open its details dialog
// Without the meter installed, no update ever arrives and no chip is drawn.

export const USAGE_EVENT_UPDATE = 'hermes-bot-kit:usage-meter:update'
export const USAGE_EVENT_REQUEST = 'hermes-bot-kit:usage-meter:request'
export const USAGE_EVENT_OPEN = 'hermes-bot-kit:usage-meter:open'

const TONES = new Set(['good', 'warn', 'bad', 'muted'])

/** A sanitised update detail, or null when there is nothing to draw. */
export function readUsageDetail(detail) {
  if (!detail || typeof detail !== 'object') return null
  const label = typeof detail.label === 'string' ? detail.label.trim().slice(0, 120) : ''
  if (!label) return null
  return { label, tone: TONES.has(detail.tone) ? detail.tone : 'muted' }
}
