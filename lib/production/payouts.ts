import { createHash } from 'node:crypto'
import { selfBillingRpc } from './selfBilling'
import { kronorFromOre } from './oreText'

/** Kundens saldo för produktion och bolagets utbetalningslista. Systemet flyttar aldrig pengar. */
export type PayoutStatus = 'proposed' | 'approved' | 'confirmed' | 'failed' | 'cancelled'
export type PayoutReason = 'surplus' | 'final' | 'manual'
export type Payout = {
  id: string; companyId: string; customerId: string; name?: string; amountOre: string; reason: PayoutReason; status: PayoutStatus; dueOn: string | null; accountLastDigits: string | null
  proposedBy: string | null; proposedAt: string; approvedBy: string | null; approvedAt: string | null; completedBy: string | null; completedAt: string | null; reference: string | null
}
export type CustomerMoney = {
  companyId: string; customerId: string; customerNumber: string | null; name: string | null; balanceOre: string; availableOre: string
  leftOn: string | null; suggestion: 'final' | 'surplus' | null; warnings: string[]
}
export type LedgerRow = { id: string; kind: string; amountOre: string; periodMonth: string | null; invoiceId: string | null; invoiceNumber: string | null; reason: string | null; bookedBy: string | null; bookedAt: string }
export type CustomerBalance = CustomerMoney & { history: LedgerRow[]; payouts: Payout[] }
export type PayoutOverview = { companyId: string; hiddenCustomers: number; customers: CustomerMoney[]; payouts: Payout[]; finishedPayouts: number }
export type ApprovedPayouts = { payouts: Payout[]; count: number; ore: string; hiddenCount: number }
export type WithoutInvoice = { companyId: string; customerId: string; billingMonth: string; sha256: string; approved: boolean; balanceOre: string
  parts: Array<{ periodMonth: string; productionOre: string; feeOre: string; form: string }>; notices: Array<{ code: string }> }

export const LEDGER_TEXT: Record<string, string> = {
  opening: 'Saldo från tidigare system', credited: 'Ersättning för produktion', fee: 'Avgift för produktion', applied: 'Draget av på elfaktura', reversed: 'Återfört från stoppad faktura',
  payout_approved: 'Utbetalning godkänd', payout_confirmed: 'Utbetalning klar', payout_failed: 'Utbetalning misslyckades, beloppet är tillbaka', correction: 'Rättelse',
}
export const PAYOUT_STATUS_TEXT: Record<PayoutStatus, string> = {
  proposed: 'Väntar på godkännande', approved: 'Godkänd, ska betalas av bolaget', confirmed: 'Betald', failed: 'Misslyckades', cancelled: 'Tillbakadragen',
}
export const PAYOUT_REASON_TEXT: Record<PayoutReason, string> = { surplus: 'Överskott', final: 'Slutavräkning', manual: 'Vald av handläggare' }
export const PAYOUT_WARNING_TEXT: Record<string, string> = {
  invoice_open: 'Kunden har en faktura som inte är godkänd. Godkänn den först.',
  statement_pending: 'Det finns ersättning som inte är avräknad ännu.',
  final_invoice_pending: 'Slutfakturan är inte klar.',
  estate: 'Dödsbo eller konkursbo. Kontrollera vem som har rätt till pengarna.',
  protected: 'Kunden har skyddade personuppgifter. Betala ut manuellt.',
  anonymized: 'Kundens uppgifter är borttagna. Kontrollera vem som har rätt till pengarna.',
}

const ERRORS: Record<string, string> = {
  production_balance_forbidden: 'Du saknar behörighet till kundens saldo.',
  production_offset_forbidden: 'Du saknar behörighet att godkänna produktion.',
  production_balance_invalid: 'Fyll i belopp och skäl (minst tre tecken). Beloppet får inte vara noll.',
  production_balance_request_used: 'Formuläret är redan använt. Läs in sidan igen.',
  production_opening_exists: 'Kunden har redan ett ingående saldo. Gör en rättelse i stället.',
  production_payout_invalid: 'Uppgifterna är ofullständiga. Skriv en referens eller ett skäl (minst tre tecken).',
  production_payout_open: 'Kunden har redan ett förslag som väntar på godkännande.',
  production_payout_invoice_open: 'Kunden har en faktura som inte är godkänd. Den kan använda samma pengar. Godkänn fakturan först.',
  production_payout_balance_low: 'Beloppet är större än kundens saldo. Läs in sidan igen.',
  production_payout_not_due: 'Bolagets val ger ingen utbetalning till kunden just nu. Välj eget belopp om pengarna ändå ska betalas ut.',
  production_payout_not_found: 'Utbetalningen hittades inte.',
  production_payout_account_invalid: 'Skriv de sista 2–4 siffrorna i kundens konto. Skriv aldrig hela numret.',
  production_payout_name_missing: 'Ditt namn saknas i din profil. Fyll i det innan du godkänner.',
  production_payout_status_changed: 'Utbetalningen har ändrats av någon annan. Läs in sidan igen.',
  production_payout_not_in_mandate: 'Utbetalning ingår inte i ombudets uppdrag. Den som ansvarar enligt uppdraget betalar ut.',
  production_offset_changed: 'Beloppet har ändrats sedan sidan visades. Ingenting är bokat. Läs in sidan igen.',
  production_offset_input_invalid: 'Välj en månad.',
}
/** Ett okänt fel visar aldrig sitt tekniska innehåll. */
export function moneyErrorText(error: unknown): string {
  const message = (error as { message?: string } | null)?.message ?? ''
  return (Object.hasOwn(ERRORS, message) && ERRORS[message]) || 'Ändringen kunde inte sparas. Läs in sidan igen och försök på nytt.'
}

export async function readPayoutOverview(companyId: string, actorUserId: string): Promise<PayoutOverview> {
  const value = await selfBillingRpc<PayoutOverview>('ediel_production_payout_overview_v1', { p_company_id: companyId, p_actor_user_id: actorUserId })
  if (value.companyId !== companyId || !Array.isArray(value.customers) || !Array.isArray(value.payouts) || [...value.customers, ...value.payouts].some(row => row.companyId !== companyId)) throw new Error('production_balance_scope_invalid')
  return value
}
type ApprovedPage = { companyId: string; totalCount: number; totalOre: string; totalIds: string; ids: string[]; rows: Payout[]; hiddenCount: number; hiddenOre: string; next: string | null }
/** Alla godkända utbetalningar, sida för sida. Antal, summa och vilka det är måste stämma med databasen, annars lämnas ingen lista ut. */
export async function readApprovedPayouts(companyId: string, actorUserId: string): Promise<ApprovedPayouts> {
  // Någon kan godkänna eller betala medan sidorna läses. Då läses allt om från början.
  for (let attempt = 0; attempt < 3; attempt++) {
    const payouts = new Map<string, Payout>()
    let after: string | null = null, seen = 0, ore = BigInt(0), hiddenCount = 0, count = 0, total = '0', checksum = '', steady = true
    const ids: string[] = []
    do {
      const page: ApprovedPage = await selfBillingRpc<ApprovedPage>('ediel_production_approved_payouts_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_after_id: after })
      if (page.companyId !== companyId || !Array.isArray(page.rows) || page.rows.some(row => row.companyId !== companyId || row.status !== 'approved') || (page.next !== null && after !== null && page.next <= after)) throw new Error('production_balance_scope_invalid')
      if (after === null) { count = page.totalCount; total = page.totalOre; checksum = page.totalIds } else if (page.totalCount !== count || page.totalOre !== total || page.totalIds !== checksum) steady = false
      for (const row of page.rows) { payouts.set(row.id, row); ore += BigInt(row.amountOre) }
      ids.push(...page.ids); seen += page.rows.length + page.hiddenCount; hiddenCount += page.hiddenCount; ore += BigInt(page.hiddenOre); after = page.next
    } while (after !== null && steady)
    if (steady && seen === count && payouts.size + hiddenCount === count && String(ore) === total
      // Samma utbetalningar, inte bara lika många med samma summa. En betald rad kan aldrig följa med i en annans ställe.
      && createHash('sha256').update(ids.join(',')).digest('hex') === checksum) return { payouts: [...payouts.values()], count, ore: total, hiddenCount }
  }
  throw new Error('production_payout_list_incomplete')
}
export async function readCustomerBalance(companyId: string, actorUserId: string, customerId: string): Promise<CustomerBalance> {
  const value = await selfBillingRpc<CustomerBalance>('ediel_production_customer_balance_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_customer_id: customerId })
  if (value.companyId !== companyId || value.customerId !== customerId || !Array.isArray(value.history) || value.payouts.some(row => row.companyId !== companyId || row.customerId !== customerId)) throw new Error('production_balance_scope_invalid')
  return value
}
/** Produktion som inte har någon elfaktura att dras av på (P1:s funktion). */
export async function readProductionWithoutInvoice(companyId: string, actorUserId: string, billingMonth: string, customerId: string | null = null): Promise<WithoutInvoice[]> {
  const rows = await selfBillingRpc<WithoutInvoice[]>('ediel_production_without_invoice_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_billing_month: billingMonth, p_customer_id: customerId })
  if (!Array.isArray(rows) || rows.some(row => row.companyId !== companyId || (customerId !== null && row.customerId !== customerId) || !Array.isArray(row.parts))) throw new Error('production_balance_scope_invalid')
  return rows
}
export const withoutInvoiceOre = (row: Pick<WithoutInvoice, 'parts'>) => String(row.parts.reduce((sum, part) => sum + BigInt(part.productionOre) - BigInt(part.feeOre), BigInt(0)))

const cell = (value: string | null) => {
  // Text som börjar med ett formeltecken får inte köras i ett kalkylprogram. Ett minusbelopp är ett tal.
  const safe = value === null ? '' : /^[=+\-@\t\r]/.test(value) && !/^-\d+,\d{2}$/.test(value) ? `'${value}` : value
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}
export const csvLine = (row: ReadonlyArray<string | null>) => row.map(cell).join(';')
/** Godkända utbetalningar som bolaget ska betala i sin bank. Hela kontonumret finns aldrig här. */
export function payoutsCsv({ payouts, hiddenCount }: Pick<ApprovedPayouts, 'payouts' | 'hiddenCount'>): string {
  const rows = payouts.filter(payout => payout.status === 'approved')
  return [['Referens', 'Kund', 'Belopp kr', 'Betalas senast', 'Kontots sista siffror', 'Orsak', 'Godkänd av'],
    ...rows.map(p => [p.id, p.name ?? '', kronorFromOre(p.amountOre), p.dueOn ?? '', p.accountLastDigits ?? '', PAYOUT_REASON_TEXT[p.reason], p.approvedBy ?? '']),
    ...(hiddenCount ? [['', `OBS: ${hiddenCount} godkända utbetalningar till skyddade kunder saknas i listan. Du har inte behörighet att se dem.`, '', '', '', '', '']] : [])]
    .map(csvLine).join('\r\n')
}
