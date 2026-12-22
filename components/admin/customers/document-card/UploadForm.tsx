'use client'

import { useActionState, useMemo, useState } from 'react'
import { uploadCustomerAuthorizationDocumentAction } from '@/app/admin/customers/[id]/document-actions'
import { FULLMAKT_REQUEST_SCOPES } from '@/lib/operations/fullmaktAutomation'
import type { CustomerSiteRow } from '@/lib/masterdata/types'
import type { CustomerAuthorizationDocumentRow } from '@/lib/operations/types'
import SubmitButton from './SubmitButton'
import { documentTypeLabel, uploadResultClass } from './helpers'

const initialUploadCustomerAuthorizationDocumentActionState = {
 status: 'idle' as const,
 message: null,
 documentId: null,
 duplicateDocumentId: null,
}

/** A contract of the customer that a fullmakt can be bound to (plan §11 decision 3). */
export type UploadContractOption = { id: string; siteId: string | null; label: string }

export default function UploadForm({
 customerId,
 sites,
 documents,
 companyStaff = false,
 contracts = [],
}: {
 customerId: string
 sites: CustomerSiteRow[]
 documents: CustomerAuthorizationDocumentRow[]
 /** Plan §11 decision 4: company staff upload fullmakter only, without the platform automation switches. */
 companyStaff?: boolean
 contracts?: UploadContractOption[]
}) {
 const [selectedSiteId, setSelectedSiteId] = useState<string>(sites[0]?.id ?? '')
 const [documentType, setDocumentType] = useState<'power_of_attorney' | 'complete_agreement'>(
 'power_of_attorney'
 )
 const siteContracts = useMemo(
 () => contracts.filter((contract) => contract.siteId === selectedSiteId),
 [contracts, selectedSiteId]
 )

 const [uploadState, uploadFormAction] = useActionState(
 uploadCustomerAuthorizationDocumentAction,
 initialUploadCustomerAuthorizationDocumentActionState
 )

 const replaceableDocuments = useMemo(() => {
 return documents.filter((row) => {
 const sameType = row.document_type === documentType
 const sameScope =
 (selectedSiteId ? row.site_id === selectedSiteId : row.site_id === null) ||
 row.site_id === null

 return sameType && sameScope && row.status !== 'archived'
 })
 }, [documents, documentType, selectedSiteId])

 return (
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div>
 <h2 className="text-lg font-semibold text-slate-900 ">
 {companyStaff ? 'Ladda upp fullmakt' : 'Fullmakt / komplett avtal'}
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 {companyStaff
 ? 'Ladda upp kundens signerade fullmakt. Ett leverantörsbyte som väntar på fullmakt fortsätter automatiskt, och saknade anläggningsuppgifter begärs från nätägaren med fullmakten.'
 : 'Signerad eller verifierad fullmakt är nu en operations-trigger: systemet kan skapa rätt nätägarbegäran, switchärende och outbound utan att handläggaren behöver hoppa mellan sidor.'}
 </p>
 </div>

 {uploadState.status !== 'idle' && uploadState.message ? (
 <div
 className={`mt-6 rounded-2xl border px-4 py-3 text-sm ${uploadResultClass(uploadState.status)}`}
 >
 <div className="font-medium">
 {uploadState.status === 'duplicate'
 ? 'Dubblett blockerad'
 : uploadState.status === 'success'
 ? 'Upload klar'
 : 'Något gick fel'}
 </div>
 <div className="mt-1 whitespace-pre-line">{uploadState.message}</div>
 </div>
 ) : null}

 <form action={uploadFormAction} className="mt-6 space-y-4">
 <input type="hidden" name="customer_id" value={customerId} />

 <div className="grid gap-4 md:grid-cols-2">
 {companyStaff ? (
 <input type="hidden" name="document_type" value="power_of_attorney" />
 ) : (
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Dokumenttyp</span>
 <select
 name="document_type"
 value={documentType}
 onChange={(event) =>
 setDocumentType(
 event.target.value as 'power_of_attorney' | 'complete_agreement'
 )
 }
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 >
 <option value="power_of_attorney">Fullmakt</option>
 <option value="complete_agreement">Avtalsdokument</option>
 </select>
 {documentType === 'complete_agreement' ? (
 <p className="text-xs text-slate-600">Här sparar du en dokumentkopia. Registrera ett signerat avtal under fliken Avtal för att koppla det till rätt kundavtal.</p>
 ) : null}
 </label>
 )}

 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Anläggning</span>
 <select
 name="site_id"
 value={selectedSiteId}
 onChange={(event) => setSelectedSiteId(event.target.value)}
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 >
 {sites.map((site) => (
 <option key={site.id} value={site.id}>
 {site.site_name}
 </option>
 ))}
 </select>
 </label>
 </div>

 <div className="grid gap-4 md:grid-cols-2">
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Titel</span>
 <input
 name="title"
 placeholder="Ex. Fullmakt signerad 2026-04-17"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>

 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Referens</span>
 <input
 name="reference"
 placeholder="Internt ID / signeringsreferens"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>
 </div>

 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Fil</span>
 <input
 name="document_file"
 type="file"
 accept=".pdf,.png,.jpg,.jpeg,.webp"
 className="block w-full rounded-2xl border border-dashed border-slate-300 bg-white border border-slate-300 px-3 py-3 text-sm text-slate-700 file:mr-4 file:rounded-xl file:border-0 file:bg-slate-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-900 "
 />
 </label>

 <div className={companyStaff ? 'grid gap-4 md:grid-cols-2' : 'grid gap-4 md:grid-cols-3'}>
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Giltig från</span>
 <input
 name="valid_from"
 type="date"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>

 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Giltig till</span>
 <input
 name="valid_to"
 type="date"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>

 {!companyStaff ? (
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Startdatum för leverantörsbyte</span>
 <input
 name="requested_start_date"
 type="date"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>
 ) : null}
 </div>

 {!companyStaff ? (<>
 <div className="grid gap-4 md:grid-cols-3">
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Periodens första dag</span>
 <input
 name="requested_period_start"
 type="date"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>

 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Periodens sista dag (inklusive)</span>
 <input
 name="requested_period_end"
 type="date"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>

 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Typ av byte</span>
 <select
 name="request_type"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 defaultValue="switch"
 >
 <option value="switch">Leverantörsbyte</option>
 <option value="move_in">Inflytt</option>
 <option value="move_out_takeover">Övertag</option>
 </select>
 </label>
 </div>

 <div className="grid gap-4 md:grid-cols-2">
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Extern referens</span>
 <input
 name="external_reference"
 placeholder="Extern referens / korrelation"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>
 </div>
 </>) : null}

 <div className="grid gap-4 md:grid-cols-2">
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Ersätt tidigare dokument</span>
 <select
 name="replace_document_id"
 defaultValue=""
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 >
 <option value="">Ingen ersättning</option>
 {replaceableDocuments.map((row) => (
 <option key={row.id} value={row.id}>
 {documentTypeLabel(row.document_type)} · {row.title ?? row.file_name ?? row.id}
 </option>
 ))}
 </select>
 </label>
 </div>

 {documentType === 'power_of_attorney' ? (
 <div className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-3">
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Undertecknarens namn</span>
 <input
 name="signer_name"
 placeholder="Namn på den som signerat fullmakten"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Person-/orgnummer</span>
 <input
 name="signer_identity_number"
 placeholder="YYYYMMDDXXXX eller orgnr"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>
 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Signeringsdatum</span>
 <input
 name="signed_date"
 type="date"
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>
 <label className="space-y-1 text-sm text-slate-700 md:col-span-3">
 <span className="font-medium">Avtal som fullmakten gäller</span>
 <select
 key={selectedSiteId}
 name="contract_id"
 defaultValue={siteContracts.length === 1 ? siteContracts[0].id : ''}
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 >
 <option value="">Inget särskilt avtal</option>
 {siteContracts.map((contract) => (
 <option key={contract.id} value={contract.id}>{contract.label}</option>
 ))}
 </select>
 <span className="block text-xs text-slate-600">Ett leverantörsbyte för ett avtal använder bara en fullmakt som gäller samma avtal och anläggning.</span>
 </label>
 <div className="md:col-span-3">
 <span className="text-sm font-medium text-slate-700">Fullmaktens omfattning</span>
 <span className="block text-xs text-slate-600">Kryssa bara i det som står i den undertecknade fullmakten.</span>
 <div className="mt-2 flex flex-wrap gap-4">
 <label className="flex items-center gap-2 text-sm text-slate-700">
 <input name="poa_scope" type="checkbox" value="supplier_switch" defaultChecked />
 <span>Leverantörsbyte</span>
 </label>
 <label className="flex items-center gap-2 text-sm text-slate-700">
 <input name="poa_scope" type="checkbox" value="facility_information_lookup" defaultChecked />
 <span>Inhämtning av anläggningsuppgifter</span>
 </label>
 <label className="flex items-center gap-2 text-sm text-slate-700">
 <input name="poa_scope" type="checkbox" value="move_out" />
 <span>Utflyttning</span>
 </label>
 </div>
 </div>
 </div>
 ) : null}

 <label className="space-y-1 text-sm text-slate-700 ">
 <span className="font-medium">Anteckning</span>
 <textarea
 name="notes"
 rows={4}
 placeholder="Vad dokumentet ska användas till, signeringsinfo, specialinstruktioner."
 className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-700 "
 />
 </label>

 <div className="grid gap-3 rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4 text-sm text-slate-700 ">
 <div>
 <div className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700 ">
 Fullmaktsstatus och verifiering
 </div>
 <p className="mt-1 text-xs leading-5 text-slate-700 ">
 En signerad fullmakt kan automatiskt starta uppgiftsbegäran till rätt nätägare. En uppladdad men osignerad fullmakt sparas för verifiering innan utskick.
 </p>
 </div>

 <label className="flex items-start gap-3">
 <input name="mark_as_signed" type="checkbox" defaultChecked className="mt-1" />
 <span>Markera dokumentet som signerat/verifierat direkt.</span>
 </label>

 <label className="flex items-start gap-3">
 <input
 name="sync_to_power_of_attorney"
 type="checkbox"
 defaultChecked={documentType === 'power_of_attorney'}
 className="mt-1"
 />
 <span>Skapa/koppla fullmaktspost samtidigt.</span>
 </label>

 <label className="flex items-start gap-3">
 <input name="set_as_active" type="checkbox" defaultChecked className="mt-1" />
 <span>Sätt dokumentet som aktivt standarddokument.</span>
 </label>

 <label className="flex items-start gap-3">
 <input
 name="archive_previous_active"
 type="checkbox"
 defaultChecked
 className="mt-1"
 />
 <span>Arkivera äldre aktiva dokument av samma typ och omfattning.</span>
 </label>
 </div>

 {!companyStaff ? (
 <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700 shadow-sm ">
 <div>
 <div className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700 ">
 Automatiska begäran efter fullmakt
 </div>
 <p className="mt-1 text-xs leading-5 text-slate-700 ">
 Systemet försöker hitta rätt nätägare via anläggning, nätområde, mätpunkt och route profile. Saknas mottagare stoppas utskicket och visas i Control Tower.
 </p>
 </div>

 <label className="flex items-start gap-3 rounded-2xl bg-emerald-50/70 p-3 ">
 <input
 name="auto_send_requests_after_signed_fullmakt"
 type="checkbox"
 defaultChecked
 className="mt-1"
 />
 <span>Skicka begäran automatiskt när fullmakten är signerad/verifierad.</span>
 </label>

 <label className="flex items-start gap-3 rounded-2xl bg-slate-50 p-3 ">
 <input
 name="auto_send_requests_after_uploaded_fullmakt"
 type="checkbox"
 defaultChecked
 className="mt-1"
 />
 <span>Tillåt uppladdad fullmakt att förberedas för automatisk begäran efter verifiering.</span>
 </label>

 <label className="flex items-start gap-3">
 <input
 name="auto_create_grid_owner_requests"
 type="checkbox"
 defaultChecked
 className="mt-1"
 />
 <span>Skapa nätägarbegäran direkt från upload.</span>
 </label>

 <div className="grid gap-2 pl-6">
 {FULLMAKT_REQUEST_SCOPES.map((scope) => (
 <label key={scope.code} className="flex items-start gap-3">
 <input
 name={
 scope.code === 'customer_masterdata'
 ? 'include_customer_masterdata'
 : scope.code === 'meter_values'
 ? 'include_meter_values'
 : 'include_billing_underlay'
 }
 type="checkbox"
 defaultChecked={scope.code !== 'meter_values'}
 className="mt-1"
 />
 <span>
 <span className="font-medium">{scope.label}</span>
 <span className="mt-0.5 block text-xs leading-5 text-slate-700 ">
 {scope.description}
 </span>
 </span>
 </label>
 ))}
 <label className="grid max-w-sm gap-1 text-sm text-slate-700">
 <span className="font-medium">Ediel-miljö för mätvärdesbegäran</span>
 <select name="metering_ediel_environment" defaultValue="" className="rounded-xl border border-slate-300 bg-white px-3 py-2">
 <option value="">Välj miljö om mätvärden ska begäras</option>
 <option value="test">Test</option>
 <option value="production">Produktion</option>
 </select>
 </label>
 </div>

 <label className="flex items-start gap-3">
 <input
 name="auto_create_switch_request"
 type="checkbox"
 defaultChecked
 className="mt-1"
 />
 <span>Starta leverantörsbytet direkt om alla uppgifter är klara.</span>
 </label>

 <label className="flex items-start gap-3">
 <input
 name="auto_queue_switch_outbound"
 type="checkbox"
 defaultChecked
 className="mt-1"
 />
 <span>Starta leverantörsbyte direkt från verifierad fullmakt. Backend väljer rätt marknadsmeddelande.</span>
 </label>
 </div>
 ) : null}

 <SubmitButton idleLabel="Ladda upp dokument" pendingLabel="Laddar upp..." />
 </form>
 </div>
 )
}
