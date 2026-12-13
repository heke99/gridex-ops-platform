'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { rebuildPlatformAnalyticsAction, runPlatformForecastReceiptAction, type ManualAnalyticsReceipt } from './actions'

const receiptStatus: Record<ManualAnalyticsReceipt['status'], string> = {
  completed: 'Slutförd',
  partial: 'Delvis slutförd',
  failed: 'Misslyckad',
  skipped: 'Överhoppad',
  unconfirmed: 'Utfallet kunde inte bekräftas',
}

const receiptReasons: Record<NonNullable<ManualAnalyticsReceipt['reason']>, string> = {
  inventory: 'Bolagslistan kunde inte hämtas. Inget bolag kördes.',
  start_audit: 'Starten kunde inte journalföras. Inget bolag kördes.',
  final_audit: 'Slutkvittot kunde inte journalföras. Ändringar kan ha sparats.',
}

function ManualAnalyticsForm({
  action,
  label,
  className,
}: {
  action: () => Promise<ManualAnalyticsReceipt>
  label: string
  className: string
}) {
  const [receipt, submit, pending] = useActionState<ManualAnalyticsReceipt | null, FormData>(action, null)
  const counts = receipt?.counts
  const resultCounts: Array<[number, string]> = counts ? [
    [counts.completedCompanyCount, 'Slutförda'],
    [counts.partialCompanyCount, 'Delvis slutförda'],
    [counts.failedCompanyCount, 'Misslyckade'],
    [counts.skippedCompanyCount, 'Överhoppade'],
    [counts.unconfirmedCompanyCount, 'Obekräftade'],
  ] : []
  const outcomeCounts = resultCounts.filter(([count]) => count > 0).map(([count, text]) => `${text} ${count}`).join(' · ')

  return (
    <form action={submit} className="min-w-0 max-w-sm">
      <button type="submit" disabled={pending} className={`${className} disabled:opacity-60`}>
        {label}
      </button>
      <div role="status" className="text-sm text-slate-800">
        {pending ? <p className="mt-2">Körning pågår …</p> : receipt && (
          <div className="mt-2 space-y-1">
            <p className="font-semibold">{receiptStatus[receipt.status]}</p>
            {receipt.reason && <p>{receiptReasons[receipt.reason]}</p>}
            {counts && <p>{outcomeCounts || 'Inga bolag att köra.'}</p>}
            {Boolean(counts?.unconfirmedCompanyCount) && <p>Ändringar kan ha sparats för berörda bolag.</p>}
            <p className="break-all">
              Körnings-ID {receipt.operationId}
            </p>
            {receipt.reason !== 'start_audit' && (
              <Link className="font-semibold text-emerald-800 underline" href={`/admin/audit?q=${receipt.operationId}`}>
                Se i revisionsloggen
              </Link>
            )}
          </div>
        )}
      </div>
    </form>
  )
}

export default function PlatformAnalyticsForms() {
  return (
    <section className="flex flex-wrap items-start gap-3 rounded-3xl border border-emerald-200 bg-emerald-50 p-4">
      <ManualAnalyticsForm action={rebuildPlatformAnalyticsAction} label="Bygg om analytics"
        className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-800" />
      <ManualAnalyticsForm action={runPlatformForecastReceiptAction} label="Kör prognos"
        className="rounded-2xl border border-emerald-300 bg-white px-4 py-2.5 text-sm font-black text-emerald-800 hover:bg-emerald-100" />
    </section>
  )
}
