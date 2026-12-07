import Link from 'next/link'
import type { ReactNode } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  parseSmimeReattributionDryRun,
  SMIME_REATTRIBUTION_BATCH,
  SMIME_REATTRIBUTION_RPC,
  smimeReattributionErrorText,
  smimeRowCount,
  type SmimeReattributionDryRun,
  type SmimeReattributionReason,
} from '@/lib/inbound-mail/smimePayloadReattribution'
import SmimeReattributionApplyForm from '@/app/admin/inbound-mail/SmimeReattributionApplyForm'

const REASON_LABELS: Record<SmimeReattributionReason, string> = {
  verified_link: 'Verifierat bolag via länkade Ediel-meddelanden',
  no_verified_link: 'Inget Ediel-meddelande skapat från mailet',
  technical_custody: 'Meddelandena ligger i teknisk förvaring utan bolag',
  linked_companies_ambiguous: 'Länkade meddelanden har flera bolag eller saknar bolag',
  ack_unb_attributed: 'Kvittens eller OTHER som attribuerades via UNB-mottagaren före #1333',
  mail_company_unverified: 'Mailets bolag är inte det verifierade',
}

export type SmimeReattributionOutcome = { dryRun: SmimeReattributionDryRun } | { error: string }

/** Read with the signed-in user's client: the RPC checks auth.uid(). */
export async function readSmimeReattributionDryRun(): Promise<SmimeReattributionOutcome> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc(SMIME_REATTRIBUTION_RPC, { p_apply: false, p_limit: SMIME_REATTRIBUTION_BATCH })
  if (error) return { error: smimeReattributionErrorText(error.message) }
  try { return { dryRun: parseSmimeReattributionDryRun(data) } } catch (parseError) {
    return { error: smimeReattributionErrorText(parseError instanceof Error ? parseError.message : null) }
  }
}

function Company({ id, names }: { id: string | null; names: ReadonlyMap<string, string> }) {
  if (!id) return <span>Inget bolag (teknisk förvaring)</span>
  const name = names.get(id)
  return <span>{name ? <>{name} <span className="font-mono text-xs text-slate-500">{id}</span></> : <span className="font-mono text-xs">{id}</span>}</span>
}

function MailLink({ id }: { id: string | null }) {
  return id ? <Link className="font-mono text-xs underline" href={`/admin/inbound-mail/${id}`}>{id}</Link> : <span>—</span>
}

function Shown({ shown, total }: { shown: number; total: number }) {
  return shown < total ? <p className="text-xs text-slate-600">Visar {shown} av {total}.</p> : null
}

function RelatedList(props: { title: string; total: number; empty: string; children: ReactNode[] }) {
  return (
    <div>
      <h4 className="font-semibold text-slate-950">{props.title} ({props.total})</h4>
      {props.children.length === 0
        ? <p className="text-slate-600">{props.empty}</p>
        : <><ul className="mt-1 space-y-1">{props.children}</ul><Shown shown={props.children.length} total={props.total} /></>}
    </div>
  )
}

/** S1-G: platform-only correction of inbound S/MIME payload rows that the
 * decrypting certificate attributed to a company. Dry run first, then apply
 * in batches; the RPC audits every changed row. */
export default function SmimePayloadReattributionSection(props: {
  outcome: SmimeReattributionOutcome | null
  companyNames: ReadonlyMap<string, string>
}) {
  const { outcome, companyNames } = props
  return (
    <section id="smime-reattribution" className="rounded-3xl border border-amber-200 bg-white p-5 shadow-sm shadow-emerald-950/5">
      <h2 className="text-lg font-semibold text-slate-950">Rätta S/MIME-råmeddelanden med fel bolag</h2>
      <p className="mt-1 text-sm text-slate-700">
        Dekrypterade S/MIME-råmeddelanden i den delade brevlådan sparades från 2026-10-04 under det bolag som certifikatet var kopplat till.
        Här flyttas de till det verifierade bolaget, eller till teknisk förvaring utan bolag. Rader i ett bolags egen brevlåda och AI/BI-listor ändras inte.
        Granska torrkörningen innan du verkställer.
      </p>
      {!outcome && (
        <Link href="/admin/inbound-mail?smime_reattribution=review#smime-reattribution"
          className="mt-3 inline-block rounded-2xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          Visa torrkörning
        </Link>
      )}
      {outcome && 'error' in outcome && (
        <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-900" role="alert">Torrkörningen misslyckades. {outcome.error}</p>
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
          <p className="text-sm text-slate-700">
            S/MIME-råmeddelanden med bolag: {outcome.dryRun.totals.inboundSmimeWithCompany}. Inte kandidater:{' '}
            {smimeRowCount(outcome.dryRun.totals.notCandidates)} (AI/BI-listor, bolagets egen brevlåda eller
            ett certifikatbolag som inte går att läsa).
          </p>
          {outcome.dryRun.rows.length === 0 ? (
            <p className="text-sm text-slate-600">Inga kandidater.</p>
          ) : (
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
                      <td className="py-1 pr-3"><MailLink id={row.inboundEmailMessageId} /></td>
                      <td className="py-1 pr-3"><Company id={row.currentCompanyId} names={companyNames} /></td>
                      <td className="py-1 pr-3">{row.change ? <Company id={row.targetCompanyId} names={companyNames} /> : 'Oförändrat'}</td>
                      <td className="py-1 pr-3">{REASON_LABELS[row.reason]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Shown shown={outcome.dryRun.rows.length} total={outcome.dryRun.totals.candidates} />
            </div>
          )}
          <div className="space-y-3 text-sm text-slate-700">
            <h3 className="font-semibold text-slate-950">Ändras inte här (steg 9)</h3>
            <RelatedList title="AI/BI-råmeddelanden" total={outcome.dryRun.related.aiBiPayloadsTotal} empty="Inga AI/BI-råmeddelanden.">
              {outcome.dryRun.related.aiBiPayloads.map(row => (
                <li key={row.payloadId}><span className="font-mono text-xs">{row.payloadId}</span> · <MailLink id={row.inboundEmailMessageId} /> · <Company id={row.companyId} names={companyNames} /></li>
              ))}
            </RelatedList>
            <RelatedList title="DSN-observationer under certifikatets bolag" total={outcome.dryRun.related.dsnObservationsTotal} empty="Inga DSN-observationer.">
              {outcome.dryRun.related.dsnObservations.map(row => (
                <li key={row.observationId}><span className="font-mono text-xs">{row.observationId}</span> · <MailLink id={row.inboundEmailMessageId} /> · <Company id={row.companyId} names={companyNames} /></li>
              ))}
            </RelatedList>
            <RelatedList title="AI/BI-beslut under certifikatets bolag" total={outcome.dryRun.related.aiBiDecisionsTotal} empty="Inga AI/BI-beslut.">
              {outcome.dryRun.related.aiBiDecisions.map(row => (
                <li key={`${row.inboundEmailMessageId}:${row.decisionId}`}><span className="font-mono text-xs">{row.decisionId}</span> · <MailLink id={row.inboundEmailMessageId} /> · <Company id={row.companyId} names={companyNames} /></li>
              ))}
            </RelatedList>
          </div>
          <SmimeReattributionApplyForm nothingToChange={outcome.dryRun.totals.toChange === 0} />
        </div>
      )}
    </section>
  )
}
