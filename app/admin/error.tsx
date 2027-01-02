'use client'

import { useEffect } from 'react'

// In production a server error reaches the browser only as a generic English
// message, so staff get Swedish text and the reference code to report.
export default function AdminError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  useEffect(() => {
    console.error('gridex_admin_problem', { code: 'GX-ADMIN-RENDER', action: 'read' })
  }, [error.digest])

  return (
    <div className="p-8">
      <section className="rounded-3xl border border-red-200 bg-red-50 p-6 text-red-900">
        <h1 className="text-xl font-semibold">Adminvyn kunde inte laddas</h1>
        <p className="mt-2 text-sm">Försök läsa in sidan en gång till. Om felet finns kvar behöver supporten undersöka det. Ange felkod GX-ADMIN-RENDER.</p>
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
