import Link from 'next/link'
import { notFound } from 'next/navigation'

import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import {
  CUSTOMER_ERASURE_PERMISSION,
  ERASURE_ACTION_LABELS,
  ERASURE_CATEGORY_LABELS,
  ERASURE_REASON_LABELS,
  ERASURE_STATUS_LABELS,
  erasureErrorMessage,
  type ErasureCategoryKey,
  type ErasurePlan,
  type ErasureScope,
} from '@/lib/gdpr/erasure'
import { readErasureCase } from '@/lib/gdpr/erasureView'
import { gdprStaffDates } from '@/lib/gdpr/staffDates'
import { formatAdminDateTime } from '@/lib/ui/format'
import { isUuid } from '@/lib/validation/uuid'
import {
  approveErasureAction,
  cancelErasureCaseAction,
  decideErasureAction,
  executeErasureAction,
  proposeErasureAction,
  reassessErasureCaseAction,
  recordErasureInstructionAction,
  retryErasureStorageAction,
  returnErasureProposalAction,
} from '../actions'

export const dynamic = 'force-dynamic'

const OK_MESSAGES: Record<string, string> = {
  registered: 'Ärendet registrerades och uppgifterna inventerades.',
  reassessed: 'Inventeringen förnyades. Ett tidigare beslut har dragits tillbaka.',
  instruction_recorded: 'Elbolagets instruktion registrerades.',
  proposed: 'Förslaget registrerades. En annan behörig person ska granska och godkänna det.',
  approved: 'Förslaget godkändes. Förslagsställaren kan nu verkställa.',
  proposal_returned: 'Förslaget lämnades tillbaka för ny bedömning.',
  rejected: 'Ärendet avslogs med motivering.',
  cancelled: 'Ärendet makulerades.',
  executed: 'Raderingen verkställdes.',
  storage_retried: 'Lagringsobjekten försöktes tas bort igen.',
}

const AUDIT_LABELS: Record<string, string> = {
  'customer_erasure.registered': 'Registrerat och inventerat',
  'customer_erasure.reassessed': 'Ny inventering',
  'customer_erasure.instruction_recorded': 'Instruktion från elbolaget',
  'customer_erasure.decided': 'Beslut: verkställ (en handläggare, före fyraögonsprincipen)',
  'customer_erasure.decision_withdrawn': 'Beslut återkallat: fyraögonsprincip krävs',
  'customer_erasure.proposed': 'Förslag med omfattning',
  'customer_erasure.approved': 'Godkänt av en andra person',
  'customer_erasure.proposal_returned': 'Förslag tillbakalämnat',
  'customer_erasure.rejected': 'Beslut: avslag',
  'customer_erasure.cancelled': 'Makulerat',
  'customer_erasure.executed': 'Verkställt',
  'customer_erasure.storage_confirmed': 'Lagringsobjekt kvitterade',
  'customer_erasure.completed': 'Avslutat',
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function ScopeSummary({ scope, planHash }: { scope: ErasureScope; planHash: string }) {
  return (
    <div className="mt-3 space-y-2">
      <p>Raderas/anonymiseras:</p>
      <ul className="list-disc pl-5">
        {scope.erasable.map((key) => {
          const objects = scope.objects[key] ?? {}
          const count = Object.values(objects).reduce((total, ids) => total + ids.length, 0)
          return (
            <li key={key}>
              {ERASURE_CATEGORY_LABELS[key]?.label ?? key}: {count} objekt
              ({Object.entries(objects).map(([table, ids]) => `${table} ${ids.length}`).join(', ')})
            </li>
          )
        })}
      </ul>
      <p>Bevaras: {scope.preserved.map((key: ErasureCategoryKey) => ERASURE_CATEGORY_LABELS[key]?.label ?? key).join(', ') || '—'}</p>
      {scope.instruction ? <p>Elbolagets instruktion: referens {scope.instruction.reference}</p> : null}
      <p className="break-all text-xs text-slate-500">Planhash {planHash}</p>
    </div>
  )
}

function InventoryTable({ plan }: { plan: ErasurePlan }) {
  return (
    <table className="mt-3 w-full text-left text-sm">
      <thead className="text-xs uppercase text-slate-500">
        <tr>
          <th scope="col" className="py-2">Kategori</th>
          <th scope="col">Antal</th>
          <th scope="col">Åtgärd</th>
          <th scope="col">Regel</th>
        </tr>
      </thead>
      <tbody>
        {plan.categories.map((category) => (
          <tr key={category.key} className="border-t border-slate-100 align-top">
            <td className="py-2">
              <span className="font-semibold text-slate-900">{ERASURE_CATEGORY_LABELS[category.key]?.label ?? category.key}</span>
              <span className="block text-xs text-slate-500">{ERASURE_CATEGORY_LABELS[category.key]?.description}</span>
            </td>
            <td>{category.count}</td>
            <td>{ERASURE_ACTION_LABELS[category.action] ?? category.action}</td>
            <td className="text-slate-700">
              {category.reason ? ERASURE_REASON_LABELS[category.reason] ?? category.reason : '—'}
              {category.retainUntil ? <span className="block text-xs">Sparas till {category.retainUntil}</span> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default async function GdprErasureCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ caseId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requireAdminPageAccess({ allOf: [CUSTOMER_ERASURE_PERMISSION] })
  const { caseId } = await params
  const query = await searchParams
  if (!access.companyId || !isUuid(caseId)) notFound()
  const loaded = await readErasureCase(access.companyId, caseId)
  if (!loaded) notFound()
  const { erasureCase, storage, audit } = loaded
  const plan = erasureCase.decision_plan ?? erasureCase.inventory
  const error = erasureErrorMessage(single(query.error))
  const okCode = single(query.ok)
  const failed = Number(single(query.failed) ?? 0)
  const open = erasureCase.status === 'assessed' || erasureCase.status === 'proposed' || erasureCase.status === 'approved'
  const isProposer = erasureCase.proposed_by === access.userId
  const outstanding = storage.filter((row) => row.status === 'pending' || row.status === 'failed').length
  const { today } = gdprStaffDates()

  return (
    <>
      <AdminHeader
        title={`Raderingsärende ${erasureCase.case_reference}`}
        subtitle={`Kund ${erasureCase.customer_number ?? erasureCase.customer_id} · ${ERASURE_STATUS_LABELS[erasureCase.status] ?? erasureCase.status}`}
        userEmail={access.email}
      />
      <div className="space-y-6 p-4 lg:p-6">
        <Link href="/admin/gdpr" className="text-sm text-emerald-800 underline">Alla raderingsärenden</Link>
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
        {okCode && OK_MESSAGES[okCode] ? (
          <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            {OK_MESSAGES[okCode]}{failed > 0 ? ` ${failed} lagringsobjekt kunde inte tas bort och behöver försökas igen.` : ''}
          </p>
        ) : null}

        <section aria-labelledby="request-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 id="request-heading" className="text-base font-semibold text-slate-950">Begäran</h2>
          <dl className="mt-2 grid gap-2 md:grid-cols-3">
            <div><dt className="text-slate-500">Mottagen</dt><dd>{erasureCase.received_at}</dd></div>
            <div><dt className="text-slate-500">Kom från</dt><dd>{erasureCase.request_channel === 'controller' ? 'Elbolaget' : erasureCase.request_channel === 'customer' ? 'Kunden' : 'Annan'}</dd></div>
            <div><dt className="text-slate-500">Gridex roll</dt><dd>{erasureCase.gridex_role === 'processor' ? 'Personuppgiftsbiträde' : 'Personuppgiftsansvarig'}</dd></div>
            <div><dt className="text-slate-500">Referens</dt><dd>{erasureCase.request_reference ?? '—'}</dd></div>
            <div><dt className="text-slate-500">Inventerad</dt><dd>{formatAdminDateTime(erasureCase.assessed_at)}</dd></div>
            <div><dt className="text-slate-500">Lagringstid för bokföring</dt><dd>{plan.retentionUntil ? `till ${plan.retentionUntil}` : '—'}</dd></div>
          </dl>
        </section>

        <section aria-labelledby="inventory-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="inventory-heading" className="text-base font-semibold text-slate-950">
              {erasureCase.decision_plan ? 'Godkänd plan per datakategori' : 'Berörda uppgifter per datakategori'}
            </h2>
            {open ? (
              <form action={reassessErasureCaseAction}>
                <input type="hidden" name="case_id" value={erasureCase.id} />
                <button type="submit" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm">Inventera på nytt</button>
              </form>
            ) : null}
          </div>
          {plan.blockedReason ? (
            <p className="mt-2 text-sm text-amber-900">Inget raderas nu: {ERASURE_REASON_LABELS[plan.blockedReason] ?? plan.blockedReason}.</p>
          ) : null}
          <InventoryTable plan={plan} />
        </section>

        {erasureCase.gridex_role === 'processor' ? (
          <section aria-labelledby="instruction-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <h2 id="instruction-heading" className="text-base font-semibold text-slate-950">Elbolagets instruktion</h2>
            <p className="mt-1 text-slate-600">Gridex är personuppgiftsbiträde och verkställer bara enligt elbolagets dokumenterade instruktion.</p>
            {erasureCase.instruction ? (
              <p className="mt-2">
                {erasureCase.instruction.instructedAction === 'erase' ? 'Radera' : 'Radera inte'} – referens {erasureCase.instruction.reference},
                mottagen {erasureCase.instruction.receivedAt}.
              </p>
            ) : <p className="mt-2 text-amber-900">Ingen instruktion registrerad.</p>}
            {erasureCase.status === 'assessed' ? (
              <form action={recordErasureInstructionAction} className="mt-3 grid gap-3 md:grid-cols-3">
                <input type="hidden" name="case_id" value={erasureCase.id} />
                <label>Instruktionsreferens
                  <input name="instruction_reference" required maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label>Mottagen
                  <input name="instruction_received_at" type="date" required max={today} defaultValue={today} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label>Instruktion
                  <select name="instructed_action" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                    <option value="erase">Radera enligt lagringsreglerna</option>
                    <option value="reject">Radera inte</option>
                  </select>
                </label>
                <div className="md:col-span-3">
                  <button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white">Registrera instruktion</button>
                </div>
              </form>
            ) : null}
          </section>
        ) : null}

        {erasureCase.status === 'assessed' ? (
          <section aria-labelledby="proposal-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <h2 id="proposal-heading" className="text-base font-semibold text-slate-950">Föreslå radering</h2>
            <p className="mt-1 text-slate-700">
              Fyraögonsprincip: du föreslår omfattningen enligt planen ovan, en annan behörig person granskar omfattning och
              bevarande och godkänner, därefter verkställer du det godkända beslutet.
            </p>
            <form action={proposeErasureAction} className="mt-3 grid gap-3">
              <input type="hidden" name="case_id" value={erasureCase.id} />
              <label>Utredning och rättslig grund (10–2000 tecken, inga personuppgifter)
                <textarea name="rationale" required minLength={10} maxLength={2000} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <div><button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white">Föreslå för godkännande</button></div>
            </form>
            <h3 className="mt-5 font-semibold text-slate-950">Avslå begäran</h3>
            <form action={decideErasureAction} className="mt-2 grid gap-3">
              <input type="hidden" name="case_id" value={erasureCase.id} />
              <label>Motivering till avslag (10–2000 tecken, inga personuppgifter)
                <textarea name="rationale" required minLength={10} maxLength={2000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <div><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Avslå</button></div>
            </form>
          </section>
        ) : null}

        {erasureCase.proposal_scope && erasureCase.proposal_plan_hash ? (
          <section aria-labelledby="proposed-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <h2 id="proposed-heading" className="text-base font-semibold text-slate-950">Förslag och godkännande</h2>
            <p className="mt-2">Föreslaget {formatAdminDateTime(erasureCase.proposed_at)}{isProposer ? ' av dig' : ''}.</p>
            <p className="mt-1 whitespace-pre-wrap text-slate-700">{erasureCase.proposal_rationale}</p>
            <ScopeSummary scope={erasureCase.proposal_scope} planHash={erasureCase.proposal_plan_hash} />
            {erasureCase.approved_at ? (
              <>
                <p className="mt-3">Godkänt {formatAdminDateTime(erasureCase.approved_at)} av en annan behörig person.</p>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">{erasureCase.approval_rationale}</p>
              </>
            ) : null}
            {erasureCase.status === 'proposed' && isProposer ? (
              <p className="mt-3 text-amber-900">Väntar på att en annan behörig person granskar och godkänner förslaget.</p>
            ) : null}
            {erasureCase.status === 'proposed' && !isProposer ? (
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <form action={approveErasureAction} className="grid gap-2">
                  <input type="hidden" name="case_id" value={erasureCase.id} />
                  <input type="hidden" name="plan_hash" value={erasureCase.proposal_plan_hash} />
                  <label>Granskning av omfattning och bevarande (10–2000 tecken)
                    <textarea name="approval_rationale" required minLength={10} maxLength={2000} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                  <div><button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white">Godkänn förslaget</button></div>
                </form>
                <form action={returnErasureProposalAction} className="grid gap-2">
                  <input type="hidden" name="case_id" value={erasureCase.id} />
                  <label>Lämna tillbaka – orsak (5–500 tecken)
                    <input name="return_reason" required minLength={5} maxLength={500} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                  <div><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Lämna tillbaka</button></div>
                </form>
              </div>
            ) : null}
          </section>
        ) : null}

        {erasureCase.decision_outcome === 'reject' ? (
          <section aria-labelledby="decided-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <h2 id="decided-heading" className="text-base font-semibold text-slate-950">Dokumenterat avslag</h2>
            <p className="mt-2">Avslag – {formatAdminDateTime(erasureCase.decided_at)}</p>
            <p className="mt-1 whitespace-pre-wrap text-slate-700">{erasureCase.decision_rationale}</p>
          </section>
        ) : null}

        {erasureCase.status === 'approved' ? (
          <section aria-labelledby="execute-heading" className="rounded-xl border border-red-200 bg-white p-4 text-sm">
            <h2 id="execute-heading" className="text-base font-semibold text-red-900">Verkställ radering</h2>
            {isProposer ? (
              <>
                <p className="mt-1 text-slate-700">
                  Endast den godkända omfattningen ändras. Har omfattningen ändrats sedan godkännandet vägrar databasen och ett nytt
                  förslag och godkännande krävs.
                </p>
                <form action={executeErasureAction} className="mt-3 flex flex-wrap items-end gap-3">
                  <input type="hidden" name="case_id" value={erasureCase.id} />
                  <label>Skriv RADERA för att bekräfta
                    <input name="confirm" required pattern="RADERA" autoComplete="off" className="mt-1 block rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                  <button type="submit" className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white">Verkställ</button>
                </form>
              </>
            ) : <p className="mt-1 text-slate-700">Förslagsställaren verkställer det godkända beslutet.</p>}
          </section>
        ) : null}

        {open ? (
          <section aria-labelledby="cancel-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <h2 id="cancel-heading" className="text-base font-semibold text-slate-950">Makulera ärendet</h2>
            <form action={cancelErasureCaseAction} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="case_id" value={erasureCase.id} />
              <label className="min-w-[280px] flex-1">Orsak (5–500 tecken)
                <input name="cancel_reason" required minLength={5} maxLength={500} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Makulera</button>
            </form>
          </section>
        ) : null}

        {storage.length > 0 ? (
          <section aria-labelledby="storage-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <h2 id="storage-heading" className="text-base font-semibold text-slate-950">Lagringsobjekt</h2>
            <ul className="mt-2 space-y-1">
              {storage.map((row) => (
                <li key={row.id}>
                  {ERASURE_CATEGORY_LABELS[row.category as keyof typeof ERASURE_CATEGORY_LABELS]?.label ?? row.category}:{' '}
                  {row.status === 'removed' ? 'borttaget' : row.status === 'missing' ? 'fanns inte kvar' : row.status === 'failed' ? `misslyckades (${row.attempts} försök)` : 'väntar'}
                </li>
              ))}
            </ul>
            {outstanding > 0 ? (
              <form action={retryErasureStorageAction} className="mt-3">
                <input type="hidden" name="case_id" value={erasureCase.id} />
                <button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white">Försök ta bort igen</button>
              </form>
            ) : null}
          </section>
        ) : null}

        <section aria-labelledby="audit-heading" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 id="audit-heading" className="text-base font-semibold text-slate-950">Revisionslogg</h2>
          <ol className="mt-2 space-y-1">
            {audit.map((row, index) => (
              <li key={`${row.action}-${row.created_at}-${index}`}>
                {formatAdminDateTime(row.created_at)} – {AUDIT_LABELS[row.action] ?? row.action}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  )
}
