// r4456: NY.41
// Fakturamottagaren i ärendets Z03: vad som är valt, och formuläret så länge ärendet kan få ett Z03 till.
import Z03InvoiceeForm from './Z03InvoiceeForm'
import { readZ03InvoiceeChoice, Z03_INVOICEE_HEADING, Z03_INVOICEE_OPEN, type SavedZ03InvoiceeChoice } from '@/lib/ediel/production/z03InvoiceeChoice'

type Request = { id: string; status: string; customer_contract_id?: string | null; contract_id?: string | null }

/** Läser valet när ärendet har ett bestämt avtal. Undefined betyder att det inte finns något att välja. */
export async function readZ03InvoiceeForSwitch(companyId: string | null, request: Request): Promise<SavedZ03InvoiceeChoice | null | undefined> {
  const contractId = request.customer_contract_id ?? request.contract_id
  if (!companyId || !contractId || (request.contract_id && request.contract_id !== contractId)) return undefined
  return readZ03InvoiceeChoice({ companyId, switchRequestId: request.id, contractId })
}

export default function Z03InvoiceePanel({ request, saved, canSave }: { request: Request; saved: SavedZ03InvoiceeChoice | null | undefined; canSave: boolean }) {
  const open = canSave && Z03_INVOICEE_OPEN.includes(request.status)
  if (saved === undefined || (!saved && !open)) return null
  const choice = saved?.choice ?? null
  // Formuläret körs i webbläsaren. Mottagarens id stannar på servern.
  const shown = choice?.kind === 'other' ? { kind: choice.kind, name: choice.name, idType: choice.idType, street: choice.street, postalCode: choice.postalCode, city: choice.city, country: choice.country } : choice
  return <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900" aria-label={Z03_INVOICEE_HEADING}>
    <h2 className="text-base font-semibold text-slate-950">{Z03_INVOICEE_HEADING}</h2>
    <p className="mt-2 text-sm">{!choice ? 'Inget är valt. Då används faktureringsadressen i kundens avtal. Saknas den går anmälan inte att göra.'
      : choice.kind === 'customer' ? 'Valt: kunden, till kundens egen adress. Valet går före avtalet.'
        : `Valt: ${choice.kind === 'other' ? choice.name : 'kunden'}, ${choice.street}, ${choice.postalCode} ${choice.city}, ${choice.country}. Valet går före avtalet.`}</p>
    {!choice || choice.kind !== 'customer' ? <p className="mt-1 text-sm">Är adressen samma som kundens skickas ingen fakturamottagare i anmälan, inte heller en annan mottagares namn och id.</p> : null}
    {saved ? <p className="mt-1 text-sm">Underlag: {saved.basis}</p> : null}
    {open ? <Z03InvoiceeForm switchRequestId={request.id} choice={shown} /> : null}
  </section>
}
