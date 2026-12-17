'use client'

import { useEffect } from 'react'

// Global fallback error boundary for public routes (start page, /teckna-avtal,
// /login, /legal, ...). Admin and portal segments have their own boundaries.
// In production a server error reaches the browser only as a generic English
// message, so the visitor always gets Swedish text and a reference code.
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  useEffect(() => {
    // Technical details go to the log, never to the visitor.
    console.error('[public] render_failed', { digest: error.digest })
  }, [error.digest])

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-8">
      <section className="w-full max-w-lg rounded-3xl border border-red-200 bg-red-50 p-6 text-red-900">
        <h1 className="text-xl font-semibold">Sidan kunde inte laddas</h1>
        <p className="mt-2 text-sm">Ett tillfälligt fel uppstod. Försök igen om en stund.</p>
        {error.digest ? <p className="mt-2 text-xs text-red-800">Felkod: {error.digest}</p> : null}
        <button
          type="button"
          onClick={() => retry()}
          className="mt-4 rounded-2xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
        >
          Försök igen
        </button>
      </section>
    </div>
  )
}
