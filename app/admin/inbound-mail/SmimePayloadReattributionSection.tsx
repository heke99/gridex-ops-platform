import Link from 'next/link'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  parseSmimeReattributionDryRun,
  SMIME_REATTRIBUTION_BATCH,
  SMIME_REATTRIBUTION_RPC,
  type SmimeReattributionDryRun,
  type SmimeReattributionReason,
} from '@/lib/inbound-mail/smimePayloadReattribution'
import { applySmimePayloadReattributionAction } from '@/app/admin/inbound-mail/smimeReattributionActions'

const REASON_LABELS: Record<SmimeReattributionReason, string> = {
  verified_link: 'Verifierat bolag via länkade Ediel-meddelanden',
  no_verified_link: 'Inget verifierat Ediel-meddelande för mailet',
  linked_companies_ambiguous: 'Länkade meddelanden har flera bolag eller saknar bolag',
  mail_company_unverified: 'Mailets bolag är inte det verifierade',
}

export type SmimeReattributionOutcome = { dryRun: SmimeReattributionDryRun } | { error: string }

/** Read with the signed-in user's client: the RPC checks auth.uid(). */
export async function readSmimeReattributionDryRun(): Promise<SmimeReattributionOutcome> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc(SMIME_REATTRIBUTION_RPC, { p_apply: false, p_limit: SMIME_REATTRIBUTION_BATCH })
  if (error) return { error: error.message }
  try { return { dryRun: parseSmimeReattributionDryRun(data) } } catch (parseError) {
    return { error: parseError instanceof Error ? parseError.message : 'smime_payload_reattribution_result_invalid' }
  }
}

function company(value: string | null): string {
  return value ?? 'Inget bolag (teknisk förvaring)'
}

/** S1-G: platform-only correction of inbound S/MIME payload rows that the
 * decrypting certificate attributed to a company. Dry run first, then apply
 * in batches; the RPC audits every changed row. */
export default function SmimePayloadReattributionSection(props: {
  outcome: SmimeReattributionOutcome | null
  applied: { changed: number; remaining: number } | null
}) {
  const { outcome } = props
  return (
    <section id="smime-reattribution" className="rounded-3xl border border-amber-200 bg-white p-5 shadow-sm shadow-emerald-950/5">
      <h2 className="text-lg font-semibold text-slate-950">Rätta S/MIME-råmeddelanden med fel bolag</h2>
      <p className="mt-1 text-sm text-slate-700">
        Dekrypterade S/MIME-råmeddelanden sparades från 2026-10-04 under det bolag som certifikatet var kopplat till.
        Här flyttas de till det verifierade bolaget, eller till teknisk förvaring utan bolag. AI/BI-listor ändras inte.
        Granska torrkörningen innan du verkställer.
      </p>
      {props.applied && (
        <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">
          {props.applied.changed} rader ändrades. {props.applied.remaining} rader återstår.
        </p>
      )}
      {!outcome && (
        <Link href="/admin/inbound-mail?smime_reattribution=review#smime-reattribution"
          className="mt-3 inline-block rounded-2xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          Visa torrkörning
        </Link>
      )}
      {outcome && 'error' in outcome && (
        <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-900" role="alert">Torrkörningen misslyckades: {outcome.error}</p>
      )}
      {outcome && 'dryRun' in outcome && (
        <div className="mt-4 space-y-4">
          <dl className="grid gap-2 text-sm sm:grid-cols-5">
            {([
              ['Kandidater', outcome.dryRun.totals.candidates],
              ['Ändras', outcome.dryRun.totals.toChange],
              ['Till verifierat bolag', outcome.dryRun.totals.toVerifiedCompany],
              ['Till teknisk förvaring', outcome.dryRun.totals.toNull],
              ['Redan rätt', outcome.dryRun.totals.alreadyCorrect],
            ] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 px-3 py-2">
                <dt className="text-slate-600">{label}</dt>
                <dd className="text-lg font-semibold text-slate-950">{value}</dd>
              </div>
            ))}
          </dl>
          {outcome.dryRun.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <caption className="sr-only">Rader i torrkörningen</caption>
                <thead>
                  <tr className="text-slate-600">
                    <th scope="col" className="py-1 pr-3">Råmeddelande</th>
                    <th scope="col" className="py-1 pr-3">Mail</th>
                    <th scope="col" className="py-1 pr-3">Nuvarande bolag</th>
                    <th scope="col" className="py-1 pr-3">Nytt bolag</th>
                    <th scope="col" className="py-1 pr-3">Orsak</th>
                  </tr>
                </thead>
                <tbody>
                  {outcome.dryRun.rows.map(row => (
                    <tr key={row.payloadId} className="border-t border-slate-100">
                      <td className="py-1 pr-3 font-mono text-xs">{row.payloadId}</td>
                      <td className="py-1 pr-3 font-mono text-xs">
                        {row.inboundEmailMessageId
                          ? <Link className="underline" href={`/admin/inbound-mail/${row.inboundEmailMessageId}`}>{row.inboundEmailMessageId}</Link>
                          : '—'}
                      </td>
                      <td className="py-1 pr-3 font-mono text-xs">{row.currentCompanyId}</td>
                      <td className="py-1 pr-3 font-mono text-xs">{row.change ? company(row.targetCompanyId) : 'Oförändrat'}</td>
                      <td className="py-1 pr-3">{REASON_LABELS[row.reason]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="text-sm text-slate-700">
            <p className="font-semibold text-slate-950">Ändras inte här (steg 9)</p>
            <p>
              AI/BI-råmeddelanden: {outcome.dryRun.related.aiBiPayloads.length} · DSN-observationer under certifikatets bolag:{' '}
              {outcome.dryRun.related.dsnObservations.length} · AI/BI-beslut under certifikatets bolag: {outcome.dryRun.related.aiBiDecisions.length}
            </p>
          </div>
          <form action={applySmimePayloadReattributionAction}>
            <button type="submit" disabled={outcome.dryRun.totals.toChange === 0}
              className="rounded-2xl bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50">
              Verkställ nästa omgång (högst {SMIME_REATTRIBUTION_BATCH} rader)
            </button>
          </form>
        </div>
      )}
    </section>
  )
}
