// Manual invoice lines on the customer card: add a fee, compensation or deduction to the next invoice, let another
// person attest it, and withdraw it until the invoice is approved.

import { randomUUID } from 'node:crypto'
import { isStaffUiExcludedIdentity } from '@/lib/admin/accessModel'
import { isPlatformAdminContext, requireAdminAccess } from '@/lib/admin/guards'
import {
  MANUAL_FEE_REQUIREMENT_TEXT, MANUAL_FEE_TYPES, MANUAL_LINE_ATTEST_PERMISSION, MANUAL_LINE_KINDS, MANUAL_LINE_WRITE_PERMISSION,
  readManualInvoiceLines, readManualLineContracts, type ManualInvoiceLine, type ManualLineContract,
} from '@/lib/billing/manualInvoiceLines'
import { formatSek } from '@/lib/format/money'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { SectionCard } from './billing-metering/shared'
import {
  ManualInvoiceLineCreateForm, ManualInvoiceLineDecisionForm, ManualInvoiceLineIncludeForm, ManualInvoiceLineWithdrawForm,
} from './ManualInvoiceLineForms'

type Viewer = { userId: string | null; mayWrite: boolean; mayAttest: boolean }

const STATUS: Record<ManualInvoiceLine['status'], string> = {
  pending: 'Väntar på attest', approved: 'Attesterad, följer med på nästa faktura', rejected: 'Avslagen',
  withdrawn: 'Ångrad', applied: 'Med på fakturautkast',
  refunded: 'Betalas ut till kunden, rymdes inte på sista fakturan',
}

function statusText(line: ManualInvoiceLine): string {
  if (line.status !== 'applied') return STATUS[line.status]
  if (line.invoiceNumber) return `Med på faktura ${line.invoiceNumber}`
  return line.withdrawable ? STATUS.applied : 'Med på en faktura som inte längre kan ändras'
}

export function CustomerManualInvoiceLinesView({ target, lines, contracts, viewer, requestKey }: {
  target: { companyId: string; customerId: string }; lines: ManualInvoiceLine[]; contracts: ManualLineContract[]
  viewer: Viewer; requestKey: string
}) {
  return (
    <section data-testid="customer-manual-invoice-lines">
      <SectionCard title="Manuella fakturarader" description="En extra avgift, ersättning eller ett avdrag på kundens nästa faktura. En annan person måste attestera raden.">
        <div className="space-y-4">
          {viewer.mayWrite ? contracts.length ? (
            <ManualInvoiceLineCreateForm target={target} contracts={contracts} requestKey={requestKey} feeRequirement={MANUAL_FEE_REQUIREMENT_TEXT} feeTypes={MANUAL_FEE_TYPES} />
          ) : <p className="text-sm text-slate-700">Kunden har inget signerat elavtal att fakturera. Raden kan läggas till när ett avtal är signerat.</p> : null}
          {lines.length === 0 ? <p className="text-sm text-slate-700">Kunden har inga manuella fakturarader.</p> : (
            <ul className="divide-y divide-slate-100">
              {lines.map(line => (
                <li key={line.lineId} data-status={line.status} className="py-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-semibold text-slate-950">{MANUAL_LINE_KINDS[line.kind]}: {line.description}</span>
                    <span className="tabular-nums">{formatSek(line.amountExVat)} exkl. moms ({Math.round(line.vatRate * 100)} % moms)</span>
                  </div>
                  <div>{statusText(line)}{line.contractNumber ? ` · Avtal ${line.contractNumber}` : ''}</div>
                  <div className="text-xs text-slate-700">Tillagd av {line.createdByLabel} {stockholmDateForInstant(line.createdAt)}. Skäl: {line.reason}</div>
                  {line.supportReference ? (
                    <div className="text-xs text-slate-700">Stöd i {line.supportKind === 'law' ? 'lag' : 'det signerade avtalet'}: {line.supportReference}</div>
                  ) : null}
                  {line.decidedByLabel && line.decidedAt ? (
                    <div className="text-xs text-slate-700">{line.status === 'rejected' ? 'Avslagen' : 'Attesterad'} av {line.decidedByLabel} {stockholmDateForInstant(line.decidedAt)}{line.decisionReason ? `. ${line.decisionReason}` : ''}</div>
                  ) : null}
                  {line.withdrawalReason ? <div className="text-xs text-slate-700">Ångrad. Skäl: {line.withdrawalReason}</div> : null}
                  {line.status === 'pending' && viewer.mayAttest ? line.createdBy === viewer.userId
                    ? <p className="mt-2 text-xs text-slate-700">Du har själv lagt till raden. En annan person måste attestera den.</p>
                    : <ManualInvoiceLineDecisionForm target={target} lineId={line.lineId} /> : null}
                  {line.draftAvailable && viewer.mayWrite ? <ManualInvoiceLineIncludeForm target={target} lineId={line.lineId} /> : null}
                  {line.withdrawable && viewer.mayWrite ? <ManualInvoiceLineWithdrawForm target={target} lineId={line.lineId} onDraft={line.status === 'applied'} /> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>
    </section>
  )
}

/** Only shows the forms; the server action and the database check the right again. */
async function resolveViewer(companyId: string): Promise<Viewer> {
  const none = { userId: null, mayWrite: false, mayAttest: false }
  try {
    const viewer = await requireAdminAccess()
    if (isPlatformAdminContext(viewer)) return { userId: viewer.userId, mayWrite: true, mayAttest: true }
    if (isStaffUiExcludedIdentity(viewer) || viewer.companyId !== companyId) return none
    return {
      userId: viewer.userId, mayWrite: viewer.permissions.includes(MANUAL_LINE_WRITE_PERMISSION),
      mayAttest: viewer.permissions.includes(MANUAL_LINE_ATTEST_PERMISSION),
    }
  } catch (error) {
    if ((error as { digest?: unknown })?.digest) throw error
    return none
  }
}

export default async function CustomerManualInvoiceLinesCard({ companyId, customerId, canReadBilling }: {
  companyId: string | null | undefined; customerId: string; canReadBilling: boolean
}) {
  if (!canReadBilling || !companyId) return null
  let lines: ManualInvoiceLine[], contracts: ManualLineContract[]
  try {
    [lines, contracts] = await Promise.all([readManualInvoiceLines(companyId, customerId), readManualLineContracts(companyId, customerId)])
  } catch (error) {
    // The rest of the customer card stays usable; the failure is visible in the card and in the server log.
    console.error('customer_manual_invoice_lines_read_failed', { code: (error as { code?: unknown })?.code ?? null })
    return (
      <SectionCard title="Manuella fakturarader" description="Extra rader på kundens nästa faktura.">
        <p className="text-sm text-slate-700" role="status">De manuella fakturaraderna kunde inte läsas just nu.</p>
      </SectionCard>
    )
  }
  return <CustomerManualInvoiceLinesView target={{ companyId, customerId }} lines={lines} contracts={contracts}
    viewer={await resolveViewer(companyId)} requestKey={randomUUID()} />
}
