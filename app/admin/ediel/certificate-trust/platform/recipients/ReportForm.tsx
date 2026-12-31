'use client'

import { useEffect, useRef, useState } from 'react'

// Rapporten är en vanlig sidhämtning. Knappen får inte stängas av med disabled:
// webbläsaren kan då avbryta det pågående klicket. Ett andra klick stoppas i stället.
export default function ReportForm({ action, label }: { action: string; label: string }) {
  const [waiting, setWaiting] = useState(false)
  const started = useRef(false)
  useEffect(() => {
    // Bakåtknappen kan visa den sparade sidan igen. Då ska knappen fungera.
    const reset = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      started.current = false
      setWaiting(false)
    }
    window.addEventListener('pageshow', reset)
    return () => window.removeEventListener('pageshow', reset)
  }, [])
  return <form method="get" action={action} className="space-y-2" aria-busy={waiting} onSubmit={event => {
    if (started.current) return event.preventDefault()
    started.current = true
    setWaiting(true)
  }}>
    <input type="hidden" name="visa" value="rapport"/>
    <button type="submit" aria-disabled={waiting}
      className="rounded-md bg-slate-900 px-4 py-2 font-medium text-white aria-disabled:cursor-wait aria-disabled:opacity-60">
      {label}
    </button>
    <p role="status">{waiting ? 'Hämtar, det tar ungefär en minut.' : ''}</p>
  </form>
}
