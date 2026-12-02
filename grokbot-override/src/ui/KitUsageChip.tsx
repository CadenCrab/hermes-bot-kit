// The Usage meter's chip in the roster footer (see core/kitUsage.js).

import * as React from 'react'

import { readUsageDetail, USAGE_EVENT_OPEN, USAGE_EVENT_REQUEST, USAGE_EVENT_UPDATE } from '../core/kitUsage.js'

export function KitUsageChip() {
  const [chip, setChip] = React.useState<{ label: string; tone: string } | null>(null)
  React.useEffect(() => {
    if (typeof window === 'undefined') return
    const onUpdate = (e: Event) => setChip(readUsageDetail((e as CustomEvent).detail))
    window.addEventListener(USAGE_EVENT_UPDATE, onUpdate)
    try {
      window.dispatchEvent(new CustomEvent(USAGE_EVENT_REQUEST))
    } catch {
      /* no CustomEvent: no chip */
    }
    return () => window.removeEventListener(USAGE_EVENT_UPDATE, onUpdate)
  }, [])
  if (!chip) return null
  return (
    <button
      type="button"
      className="gbo-kit-usage"
      title={`${chip.label} left. Click for details.`}
      aria-label={`Subscription usage: ${chip.label}`}
      onClick={() => {
        try {
          window.dispatchEvent(new CustomEvent(USAGE_EVENT_OPEN))
        } catch {
          /* nothing to open */
        }
      }}
    >
      <span className={`gbo-kit-usage-dot is-${chip.tone}`} aria-hidden="true" />
      <span className="gbo-kit-usage-label">{chip.label}</span>
    </button>
  )
}
