import { createPortal } from 'react-dom'
import { BarChart3, ShieldCheck } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import {
  getGoogleAnalyticsConsent,
  isGoogleAnalyticsEnabled,
  setGoogleAnalyticsConsent,
} from '../lib/googleTag'
import { isPostHogEnabled, setPostHogConsent } from '../lib/posthog'

const subscribeToHydration = () => () => {}

export default function AnalyticsConsent({ collection = 'fungi' }) {
  const slot = useSyncExternalStore(subscribeToHydration, () => document.querySelector('[data-privacy-invite]'), () => undefined)
  const [sessionChoice, setSessionChoice] = useState(undefined)
  const [settingsOpen, setSettingsOpen] = useState(false)

  if (slot === undefined || (!isGoogleAnalyticsEnabled && !isPostHogEnabled)) return null

  // Keep both choices in the page flow where a fixed panel would cover the guide or checkout.
  const place = content => slot ? createPortal(content, slot) : content
  const consent = sessionChoice ?? getGoogleAnalyticsConsent()
  const open = settingsOpen || consent === null
  const theme = collection === 'herbs' ? 'herbal-consent' : 'mycelial-theme'

  function choose(choice) {
    setGoogleAnalyticsConsent(choice)
    setPostHogConsent(choice)
    setSessionChoice(choice)
    setSettingsOpen(false)
  }

  if (!open) {
    return place(
      <button
        className={`analytics-settings ${theme}`}
        type="button"
        onClick={() => setSettingsOpen(true)}
        aria-label="Open analytics privacy choices"
        title="Analytics privacy choices"
      >
        <ShieldCheck size={17} aria-hidden="true" />
        <span>Privacy</span>
      </button>
    )
  }

  return place(
    <section
      className={`analytics-consent ${theme}`}
      role={slot ? 'region' : 'dialog'}
      aria-labelledby="analytics-consent-title"
      aria-describedby="analytics-consent-copy"
    >
      <div className="analytics-consent-copy">
        <strong id="analytics-consent-title"><BarChart3 size={14} aria-hidden="true" /> Optional analytics</strong>
        <p id="analytics-consent-copy">Help improve guides, maps and support options. These events exclude notes, locations and payment details. <a href="/privacy">Details</a></p>
      </div>
      <div className="analytics-consent-actions">
        <button className="button button-secondary" type="button" onClick={() => choose('denied')}>Not now</button>
        <button className="button button-primary" type="button" onClick={() => choose('granted')}>Allow analytics</button>
      </div>
    </section>
  )
}
