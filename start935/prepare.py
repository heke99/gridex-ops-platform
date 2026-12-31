from pathlib import Path
import subprocess,hashlib
rev='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
def read(p):
 b=subprocess.check_output(['git','-C','../execution879','show',rev+':'+p])
 assert (Path('/tmp/gridex-bild536')/p).read_bytes()==b,p
 return b.decode()
def apply(p,changes):
 src=read(p)
 for old,new in changes:
  assert old in src,old
  src=src.replace(old,new,1)
 (Path('work')/p).write_text(src)
apply('components/admin/customers/contracts/ContractForms.tsx',[('''            <Field label="Startdatum">
              <input
                type="date"
                name="starts_at"
                className={inputClassName()}
              />
            </Field>''','''            {offer.energy_direction === "consumption" && (
              <Field label="Önskad start för leverantörsbytet">
                <select name="requested_start_mode" defaultValue="" required className={inputClassName()}>
                  <option value="" disabled>Välj enligt kundens önskemål</option>
                  <option value="earliest_possible">Snarast möjligt</option>
                  <option value="specific_date">Valt datum</option>
                </select>
                <span className="text-xs text-slate-600">
                  Vid ett vanligt byte beräknas snarast när du sparar. Lämna då datumet tomt.
                  Vid inflyttning använder du flödet för inflyttning.
                </span>
              </Field>
            )}
            <Field label={offer.energy_direction === "consumption" ? "Startdatum vid Valt datum" : "Startdatum"}>
              <input type="date" name="starts_at" className={inputClassName()} />
            </Field>''')])
apply('components/admin/customers/contracts/actions.ts',[
 ("import { toInternalContractCreateError }", "import { readOfferStart } from '@/lib/customer-contracts/offerStart'\nimport { toInternalContractCreateError }"),
 ("  const startsAt = parseStringOrNull(formData.get('starts_at'))", """  const selectionStart = readOfferStart(formData, offer.energy_direction, signingChoice.importSignedAgreement)
  if ('status' in selectionStart && offer.energy_direction === 'consumption') return selectionStart
  const startsAt = ('start' in selectionStart && selectionStart.start?.requested_start_date) || parseStringOrNull(formData.get('starts_at'))"""),
 ("  const canonicalCommand = resolvedSelection", """  if ('status' in selectionStart) return selectionStart
  const offerStart = selectionStart.start
  const canonicalCommand = resolvedSelection"""),
 ("          starts_at: startsAt,","          starts_at: startsAt,\n          ...offerStart,"),
 ("  const contract = canonicalContract ?? await createCustomerContract({", """  if (resolvedSelection && !canonicalContract?.id) throw new Error('Avtalet kunde inte bekräftas.')
  const contract = canonicalContract ?? await createCustomerContract({
    offerStart,"""),
 ("  await addCustomerContractEvent({\n    companyId,\n    customerContractId: contract.id,\n    customerId,\n    eventType: 'created',", """  if (offerStart) {
    const saved = contract as CustomerContractRow & Partial<typeof offerStart>
    if (saved.company_id !== companyId || saved.customer_id !== customerId || saved.starts_at !== startsAt ||
        saved.requested_start_mode !== offerStart.requested_start_mode || saved.requested_start_date !== startsAt ||
        saved.calculated_earliest_start_date !== offerStart.calculated_earliest_start_date || saved.expected_start_at !== startsAt ||
        saved.start_date_source !== offerStart.start_date_source) throw new Error('Kontrollera startvalet på kundkortet innan signering.')
  }
  await addCustomerContractEvent({
    companyId,
    customerContractId: contract.id,
    customerId,
    eventType: 'created',""")])
apply('lib/customer-contracts/db.ts',[
 ('export async function createCustomerContract(input: {','export async function createCustomerContract(input: {\n  offerStart?: import("./offerStart").OfferSwitchStart | null;'),
 ('      expected_start_at: input.expectedStartAt ?? null,','      expected_start_at: input.offerStart?.requested_start_date ?? input.expectedStartAt ?? null,'),
 ('      start_date_source: input.startDateSource ?? null,','      start_date_source: input.offerStart?.start_date_source ?? input.startDateSource ?? null,\n      ...(input.offerStart ? {\n        requested_start_date: input.offerStart.requested_start_date,\n        requested_start_mode: input.offerStart.requested_start_mode,\n        calculated_earliest_start_date: input.offerStart.calculated_earliest_start_date,\n      } : {}),')])
p='__tests__/takeover-stockholm-calendar-defaults.test.ts'
(Path('work')/p).write_text(read(p))
