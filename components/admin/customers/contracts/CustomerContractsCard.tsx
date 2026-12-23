//components/admin/customers/contracts/CustomerContractsCard.tsx
import { breakFeeText } from '@/lib/pricing/breakFeePolicy'
import { randomUUID } from 'node:crypto'
import Link from 'next/link'

const CONTRACT_EVENT_LABELS: Record<string, string> = {
 created: 'Avtal skapat',
 updated: 'Avtal ändrat',
 note: 'Notering',
 signature_failed: 'Signeringen misslyckades',
 signature_retry_requested: 'Ny signeringslänk begärd',
 signature_requested: 'Signering skickad',
 signed: 'Signerat',
 activated: 'Aktiverat',
 termination_notice_received: 'Uppsägning mottagen',
 supplier_termination_withdrawal: 'Leverantören sade upp uttagsavtalet',
 terminated: 'Avslutat',
 cancelled: 'Avbrutet',
}
import CustomerContractCreatePanel from '../CustomerContractCreatePanel'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { listOutboundRequestsByCustomerId } from '@/lib/cis/db'
import {
 listContractOffers,
 listCustomerContractEventsByCustomerId,
 listCustomerContractsByCustomerId,
} from '@/lib/customer-contracts/db'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'
import { listUndeliveredContractMail } from '@/lib/customer-contracts/confirmationDelivery'
import { listCustomerContractDocuments } from '@/lib/customer-contracts/documents'
import { loadManualContractFormOptions } from '@/lib/customer-contracts/documentFields'
import { listContractPowerOfAttorneyDocuments, type ContractPowerOfAttorneyDocument } from '@/lib/customer-contracts/signedContractAccess'
import SendSignedContractCopyForm from './SendSignedContractCopyForm'
import ContractMeteringPointForm from './ContractMeteringPointForm'
import SupplyContractChangeForm from './SupplyContractChangeForm'
import DeliveredWithdrawalForm from './DeliveredWithdrawalForm'
import { canChangeSupplyContract } from '@/lib/customer-contracts/supplyContractChange'
import { listSupplyContractChanges } from '@/lib/customer-contracts/supplyContractChangeRead'
import { listContractWithdrawals } from '@/lib/customer-contracts/withdrawalDecisionStore'
import { canRegisterContractWithdrawal } from '@/lib/customer-contracts/withdrawalSettlement'
import { listWithdrawalSettlements } from '@/lib/customer-contracts/withdrawalSettlementStore'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'
import { listCustomerSitesByCustomerId, listMeteringPointsBySiteIds } from '@/lib/masterdata/db'
import { listSupplierSwitchRequestsByCustomerId } from '@/lib/operations/db'
import {
 contractTypeLabel,
 formatDateTime,
 formatNumber,
 getContractSituation,
 getContractUiRecommendations,
 getCurrentContract,
 getLifecycleSummary,
 getSiteLabel,
 greenFeeLabel,
 statusLabel,
 statusTone,
 terminationReasonLabel,
 type ContractUiRecommendation,
} from './helpers'
import {
 CreateFromOfferForm,
 CreateManualContractForm,
 EditContractForm,
} from './ContractForms'

function ContractLifecyclePill({
 label,
 value,
 tone = 'neutral',
}: {
 label: string
 value: string
 tone?: 'neutral' | 'warning' | 'success' | 'danger'
}) {
 const toneClass =
 tone === 'warning'
 ? 'border-amber-200 bg-amber-50 text-amber-700 '
 : tone === 'success'
 ? 'border-emerald-200 bg-emerald-50 text-emerald-700 '
 : tone === 'danger'
 ? 'border-red-200 bg-red-50 text-red-700 '
 : 'border-slate-200 bg-slate-50 text-slate-700 '

 return (
 <div className={`rounded-2xl border px-3 py-2 text-xs ${toneClass}`}>
 <div className="uppercase tracking-[0.12em] opacity-70">{label}</div>
 <div className="mt-1 font-semibold">{value}</div>
 </div>
 )
}

function RecommendationCard({
 recommendation,
}: {
 recommendation: ContractUiRecommendation
}) {
 const toneClass =
 recommendation.tone === 'warning'
 ? 'border-amber-200 bg-amber-50 '
 : recommendation.tone === 'success'
 ? 'border-emerald-200 bg-emerald-50 '
 : recommendation.tone === 'danger'
 ? 'border-red-200 bg-red-50 '
 : 'border-slate-200 bg-slate-50 '

 return (
 <div className={`rounded-2xl border px-4 py-4 ${toneClass}`}>
 <div className="text-sm font-semibold text-slate-900 ">
 {recommendation.title}
 </div>
 <div className="mt-1 text-sm text-slate-700 ">
 {recommendation.description}
 </div>
 <div className="mt-3">
 <Link
 href={recommendation.href}
 className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 "
 >
 {recommendation.ctaLabel}
 </Link>
 </div>
 </div>
 )
}


function sourceTypeLabel(value: CustomerContractRow['source_type']): string {
 switch (value) {
 case 'catalog':
 return 'Avtalsmall'
 case 'website_application':
 case 'website_application_review':
 case 'external_website':
 return 'Tecknat på hemsidan'
 case 'customer_portal':
 return 'Mina sidor'
 case 'api':
 return 'API'
 case 'import':
 return 'Importerat'
 case 'migration':
 return 'Migrerat'
 case 'system':
 return 'Systemskapat'
 case 'admin':
 return 'Registrerat i OPS'
 case 'manual':
 case 'manual_override':
 default:
 return 'Manuellt avtal'
 }
}

function valueOrDash(value: string | null | undefined): string {
 const trimmed = value?.trim()
 return trimmed ? trimmed : '—'
}

export default async function CustomerContractsCard({
 customerId,
 companyId,
 canEdit = false,
}: {
 customerId: string
 companyId?: string | null
 canEdit?: boolean
}) {
 const supabase = await createSupabaseServerClient()

 const [contracts, events, sites, offers, switchRequests, outboundRequests] = await Promise.all([
 listCustomerContractsByCustomerId(customerId, { companyId }),
 listCustomerContractEventsByCustomerId(customerId, { companyId, limit: 100 }),
 listCustomerSitesByCustomerId(supabase, customerId, { companyId }),
 canEdit ? listContractOffers({ activeOnly: false, companyId }) : Promise.resolve([]),
 listSupplierSwitchRequestsByCustomerId(supabase, customerId, { companyId }),
 listOutboundRequestsByCustomerId(customerId, { companyId }),
 ])

 const [meteringPoints, contractDocuments, manualFormOptions, powerOfAttorneyDocuments] = await Promise.all([
 listMeteringPointsBySiteIds(
 supabase,
 sites.map((site) => site.id),
 { companyId }
 ),
 listCustomerContractDocuments(
 contracts.map((contract) => contract.id),
 { companyId },
 ),
 canEdit ? loadManualContractFormOptions({ companyId, customerId }) : Promise.resolve({ customerKind: null, portfolioOptions: [] }),
 // QB23: the fullmakt PDF archived for each contract, ended contracts included.
 companyId
 ? listContractPowerOfAttorneyDocuments(companyId, customerId, contracts.map((contract) => contract.id)).catch(() => null)
 : Promise.resolve(new Map<string, ContractPowerOfAttorneyDocument[]>()),
 ])
 // N7: a new contract linked to an ongoing supply. null = could not be read.
 const supplyContractChanges = await listSupplyContractChanges(companyId, customerId).catch(() => null)
 const [withdrawalSettlements, contractWithdrawals] = await Promise.all([
 listWithdrawalSettlements(companyId, customerId).catch(() => null),
 listContractWithdrawals(companyId, customerId).catch(() => null),
 ])
 const undeliveredContractMail = companyId
 ? await listUndeliveredContractMail(companyId, contracts.map((contract) => contract.id)).catch(() => null)
 : null
 const today = stockholmDateForInstant(new Date())
 const documentHashesByContractId = new Map(contracts.map((contract) => [contract.id, contract.document_sha256] as const))
 const documentsByContractId = new Map(
 contractDocuments
 .filter((document) => {
 const signedHash = documentHashesByContractId.get(document.customer_contract_id)
 return !signedHash || (
 /^[a-f0-9]{64}$/.test(signedHash) &&
 document.document_type === 'signed_contract_pdf' &&
 document.document_sha256 === signedHash
 )
 })
 .map((document) => [document.customer_contract_id, document] as const),
 )

 const activeOffers = offers.filter((offer) => offer.is_active && offer.status === 'active')

 const siteOptions = sites.map((site) => ({
 id: site.id,
 label: site.facility_id ? `${site.site_name} • ${site.facility_id}` : site.site_name,
 }))

 const siteLabelsById = new Map(siteOptions.map((site) => [site.id, site.label] as const))
 const meteringPointOptions = meteringPoints.map((point) => {
 const siteLabel = point.site_id ? siteLabelsById.get(point.site_id) : null
 return {
 id: point.id,
 siteId: point.site_id,
 label: [point.meter_point_id || 'Mätpunkt utan ID', siteLabel].filter(Boolean).join(' • '),
 }
 })
 const meteringPointLabelsById = new Map(meteringPointOptions.map((point) => [point.id, point.label] as const))
 const currentContract = getCurrentContract(contracts)
 const currentLifecycle = currentContract ? getLifecycleSummary(currentContract) : null
 const currentSituation = currentContract ? getContractSituation(currentContract) : null
 const currentRecommendations = currentContract
 ? getContractUiRecommendations(currentContract, customerId)
 : []

 return (
 <section className="space-y-4">
 <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <div className="border-b border-slate-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-900 ">
 Kundavtal och historik
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Kundavtal sparas som egna poster i kundens avtalsbok. Katalogändringar slår inte retroaktivt på redan registrerade kundavtal.
 </p>
 </div>

 <div className="border-b border-slate-200 px-6 py-5 ">
 {currentContract ? (
 <div className="space-y-4">
 <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto]">
 <div>
 <div className="text-xs uppercase tracking-[0.14em] text-slate-700 ">
 {currentContract.status === 'active'
 ? 'Aktivt huvudavtal'
 : 'Senast relevanta avtal'}
 </div>

 <div className="mt-2 text-xl font-semibold text-slate-950 ">
 {currentContract.contract_name}
 </div>

 <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-700 ">
 <span className="rounded-full bg-slate-100 px-3 py-1 ">
 {contractTypeLabel(currentContract.contract_type)}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 ">
 {getSiteLabel(currentContract.site_id, siteLabelsById)}
 </span>
 {currentContract.metering_point_id ? (
 <span className="rounded-full bg-slate-100 px-3 py-1 ">
 {meteringPointLabelsById.get(currentContract.metering_point_id) ?? 'Mätpunkt kopplad'}
 </span>
 ) : null}
 <span
 className={`rounded-full border px-3 py-1 ${statusTone(
 currentContract.status
 )}`}
 >
 {statusLabel(currentContract.status)}
 </span>
 </div>


 </div>

 <p className="text-xs text-slate-600">{contracts.length} avtal · Uppdaterat {formatDateTime(currentContract.updated_at)}</p>
 </div>


 <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4 ">
 <div className="text-xs uppercase tracking-[0.12em] text-slate-700 ">
 Operativ sammanfattning
 </div>

 <div className="mt-2 text-sm font-semibold text-slate-900 ">
 {currentSituation?.title}
 </div>

 <div className="mt-1 text-sm text-slate-700 ">
 {currentSituation?.description}
 </div>

 <details className="mt-3">
 <summary className="cursor-pointer text-sm font-medium text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Period, villkor och prisversion</summary>
 <div className="mt-3 grid gap-2 text-xs text-slate-700 md:grid-cols-2 xl:grid-cols-4">
 <span className="rounded-2xl bg-slate-50 px-3 py-2">Kampanj: {valueOrDash(currentContract.campaign_name)}</span>
 <span className="rounded-2xl bg-slate-50 px-3 py-2">Kampanjversion: {valueOrDash(currentContract.campaign_version)}</span>
 <span className="rounded-2xl bg-slate-50 px-3 py-2">Prisversion: {valueOrDash(currentContract.price_version)}</span>
 <span className="rounded-2xl bg-slate-50 px-3 py-2">Villkor: {valueOrDash(currentContract.terms_version)}</span>
 </div>
 <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
 <ContractLifecyclePill
 label="Bindningstid"
 value={
 currentContract.binding_months !== null
 ? `${currentContract.binding_months} mån`
 : '—'
 }
 tone={currentLifecycle?.bindingActive ? 'warning' : 'neutral'}
 />
 <ContractLifecyclePill
 label="Uppsägningstid"
 value={
 currentContract.notice_months !== null
 ? `${currentContract.notice_months} mån`
 : '—'
 }
 />
 <ContractLifecyclePill
 label="Uppsägning mottagen"
 value={formatDateTime(currentContract.termination_notice_date)}
 tone={currentLifecycle?.terminationPending ? 'warning' : 'neutral'}
 />
 <ContractLifecyclePill
 label="Aktuellt slutdatum"
 value={formatDateTime(currentLifecycle?.effectiveEndDate ?? null)}
 tone={
 currentContract.status === 'terminated' ||
 currentContract.status === 'cancelled'
 ? 'danger'
 : 'neutral'
 }
 />
 <ContractLifecyclePill
 label="Nuvarande avtalsperiod"
 value={`${formatDateTime(currentLifecycle?.currentTermStart ?? null)} → ${formatDateTime(
 currentLifecycle?.currentTermEnd ?? null
 )}`}
 />
 <ContractLifecyclePill
 label="Nästa förlängningsdatum"
 value={formatDateTime(currentLifecycle?.nextRenewalDate ?? null)}
 tone={currentContract.auto_renew_enabled ? 'success' : 'neutral'}
 />
 </div>
 </details>
 </div>

 {canEdit && currentRecommendations.length > 0 ? (
 <div className="rounded-2xl border border-slate-200 bg-white px-4 py-4 ">
 <div className="text-xs uppercase tracking-[0.12em] text-slate-700 ">
 Rekommenderade nästa steg
 </div>
 <div className="mt-3 grid gap-3 lg:grid-cols-2">
 {currentRecommendations.map((recommendation) => (
 <RecommendationCard
 key={recommendation.id}
 recommendation={recommendation}
 />
 ))}
 </div>
 </div>
 ) : null}
 </div>
 ) : (
 <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-700 ">
 <div className="font-semibold text-slate-900">Inget aktuellt kundavtal</div>
 <div className="mt-1">Skapa ett avtal för att koppla kunden till kampanj, prisversion, startdatum och faktureringsunderlag.</div>
 </div>
 )}
 </div>

 {contracts.length === 0 ? (
 <div className="p-10 text-center text-sm text-slate-700 ">
 <div className="text-base font-semibold text-slate-900">Inget avtal är registrerat ännu</div>
 <div className="mx-auto mt-2 max-w-xl">Skapa ett avtal för att koppla kunden till kampanj, prisversion, startdatum och nästa steg i leverantörsbytet.</div>
 <div className="mt-4 text-xs text-slate-600">Du kan skapa avtal från en aktiv avtalsmall eller registrera ett manuellt avtal under Skapa avtal nedan.</div>
 </div>
 ) : (
 <div className="divide-y divide-slate-200 ">
 {contracts.map((contract: CustomerContractRow) => {
 const contractEvents = events
 .filter((event) => event.customer_contract_id === contract.id)
 .slice(0, 6)

 const lifecycle = getLifecycleSummary(contract)
 const situation = getContractSituation(contract)
 const recommendations = getContractUiRecommendations(contract, customerId)
 const archivedDocument = documentsByContractId.get(contract.id) ?? null
 const contractPowersOfAttorney = powerOfAttorneyDocuments?.get(contract.id) ?? []
 // A copy needs the archive bound to the contract's own hash (no legacy fallback).
 const copyable = Boolean(archivedDocument?.storage_path && contract.document_sha256
 && /^[a-f0-9]{64}$/.test(contract.document_sha256) && archivedDocument.document_sha256 === contract.document_sha256)

 return (
 <details key={contract.id} id={`contract-${contract.id}`} className="group scroll-mt-32 p-4">
 <summary className="flex cursor-pointer list-none flex-wrap items-start justify-between gap-3 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
 <div className="min-w-0 flex-1">
 <div className="break-words font-medium text-slate-900 ">
 {contract.contract_name}
 </div>

 <div className="mt-1 text-xs text-slate-700 ">
 {contractTypeLabel(contract.contract_type)} • {sourceTypeLabel(contract.source_type)} •{' '}
 {getSiteLabel(contract.site_id, siteLabelsById)}{contract.metering_point_id ? ` • ${meteringPointLabelsById.get(contract.metering_point_id) ?? 'Mätpunkt kopplad'}` : ''}
 </div>

 <div className="mt-2 text-xs font-medium text-slate-700 ">
 {situation.title}
 </div>

 <p className="mt-1 text-xs text-slate-600">Start {formatDateTime(contract.starts_at)} · Slut {formatDateTime(lifecycle.effectiveEndDate)}</p>
 {contract.signed_at && !archivedDocument?.storage_path ? (
 <p className="mt-1 text-xs font-medium text-amber-800">Arkiverad avtals-PDF saknas</p>
 ) : null}

 {undeliveredContractMail?.get(contract.id) ? (
 <p role="status" className="mt-1 text-xs font-medium text-amber-800">{undeliveredContractMail.get(contract.id)}</p>
 ) : undeliveredContractMail === null && contract.signed_at ? (
 <p role="status" className="mt-1 text-xs text-amber-800">Uppgiften om mejlen efter tecknandet kunde inte läsas. Ladda om sidan.</p>
 ) : null}

 {contract.override_reason ? (
 <div className="mt-2 text-xs text-amber-700 ">
 Kommentar: {contract.override_reason}
 </div>
 ) : null}
 </div>

 <span
 className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusTone(
 contract.status
 )}`}
 >
 {statusLabel(contract.status)}
 </span>
 <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800">Detaljer <span aria-hidden="true" className="transition-transform group-open:rotate-180">⌄</span></span>
 </summary>

 <div className="mt-4 grid gap-3 text-sm text-slate-700 md:grid-cols-2 xl:grid-cols-4">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div>Fast pris: {formatNumber(contract.fixed_price_ore_per_kwh)} öre/kWh</div>
 <div>Påslag: {formatNumber(contract.spot_markup_ore_per_kwh)} öre/kWh</div>
 <div>Rörlig avgift: {formatNumber(contract.variable_fee_ore_per_kwh)} öre/kWh</div>
 <div>Månadsavgift: {formatNumber(contract.monthly_fee_sek)} kr</div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div>Kampanj: {valueOrDash(contract.campaign_name)}</div>
 <div>Kampanjkod: {valueOrDash(contract.campaign_code)}</div>
 <div>Prisversion: {valueOrDash(contract.price_version)}</div>
 <div>Villkor: {valueOrDash(contract.terms_version)}</div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div>Bindningstid: {contract.binding_months ?? '—'} mån</div>
 <div>Uppsägningstid: {contract.notice_months ?? '—'} mån</div>
 <div>Start: {formatDateTime(contract.starts_at)}</div>
 <div>Explicit slut: {formatDateTime(contract.ends_at)}</div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div>Signerat: {formatDateTime(contract.signed_at)}</div>
 <div>{greenFeeLabel(contract.green_fee_mode, contract.green_fee_value)}</div>
 <div>Startavgift: {formatNumber(contract.start_fee_sek)} kr</div>
 <div>Administrationsavgift: {formatNumber(contract.admin_fee_sek)} kr</div>
 <div>Brytavgift: {breakFeeText({ breakFeeSek: contract.break_fee_sek, contractType: contract.contract_type })}</div>
 <div>
 Uppsägning mottagen: {formatDateTime(contract.termination_notice_date)}
 </div>
 <div>
 Uppsägning orsak: {terminationReasonLabel(contract.termination_reason)}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div>Automatisk förlängning: {contract.auto_renew_enabled ? 'Ja' : 'Nej'}</div>
 <div>Förlängningstid: {contract.auto_renew_term_months ?? '—'} mån</div>
 <div>
 Aktuellt slutdatum: {formatDateTime(lifecycle.effectiveEndDate)}
 </div>
 <div>
 Nästa förlängning: {formatDateTime(lifecycle.nextRenewalDate)}
 </div>
 </div>
 </div>

 {(contract.offer_reference || contract.signature_snapshot_sha256 || contract.withdrawal_deadline_at || contract.public_contract_offer_id || archivedDocument || contractPowersOfAttorney.length > 0) ? (
 <div className="mt-4 rounded-2xl border border-slate-200 bg-white px-4 py-4 text-xs text-slate-700">
 <div className="flex flex-wrap items-center justify-between gap-3">
 <div className="font-semibold text-slate-900">Signeringsbevis</div>
 <div className="flex flex-wrap items-center gap-2">
 {archivedDocument?.storage_path ? (
 <Link
 href={`/api/admin/customer-contract-documents/${archivedDocument.id}`}
 prefetch={false}
 className="inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100"
 >
 Signerat avtal (PDF)
 </Link>
 ) : contract.signed_at ? (
 <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 font-semibold text-amber-800">
 Arkiverad PDF saknas
 </span>
 ) : null}
 {contract.signed_at && contract.legal_bundle_version_id ? (
 <Link
 href={`/api/admin/customers/${customerId}/contracts/${contract.id}/terms`}
 prefetch={false}
 className="inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100"
 >
 Avtalsvillkor (PDF)
 </Link>
 ) : null}
 {contractPowersOfAttorney.map((powerOfAttorney) => (
 <Link
 key={powerOfAttorney.id}
 href={`/api/admin/powers-of-attorney/${powerOfAttorney.id}/document?download=1`}
 prefetch={false}
 className="inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100"
 >
 {contractPowersOfAttorney.length > 1 && powerOfAttorney.reference ? `Fullmakt (PDF) ${powerOfAttorney.reference}` : 'Fullmakt (PDF)'}
 </Link>
 ))}
 </div>
 </div>
 {powerOfAttorneyDocuments === null ? (
 <p role="status" className="mt-2 text-amber-800">Fullmakts-PDF kunde inte hämtas. Ladda om sidan för att försöka igen.</p>
 ) : null}
 {canEdit && copyable ? (
 <div className="mt-3">
 <SendSignedContractCopyForm customerId={customerId} contractId={contract.id} requestKey={randomUUID()} />
 </div>
 ) : null}
 <div className="mt-2 grid gap-2 md:grid-cols-2">
 <div>Erbjudandereferens: <span className="break-all font-mono">{valueOrDash(contract.offer_reference)}</span></div>
 <div>Publicerat erbjudande: <span className="break-all font-mono">{valueOrDash(contract.public_contract_offer_id)}</span></div>
 <div>Ångerfrist t.o.m.: {valueOrDash(withdrawalLastDayForDisplay(contract.withdrawal_deadline_at))}</div>
 <div>Signaturhash: <span className="break-all font-mono">{valueOrDash(contract.signature_snapshot_sha256)}</span></div>
 {archivedDocument ? (
 <>
 <div>PDF-hash: <span className="break-all font-mono">{archivedDocument.document_sha256}</span></div>
 <div>Arkiverad: {formatDateTime(archivedDocument.archived_at ?? archivedDocument.generated_at)}</div>
 </>
 ) : null}
 </div>
 </div>
 ) : null}

 <div className="mt-3 grid gap-3 text-xs md:grid-cols-3">
 <ContractLifecyclePill
 label="Nuvarande avtalsperiod"
 value={`${formatDateTime(lifecycle.currentTermStart)} → ${formatDateTime(
 lifecycle.currentTermEnd
 )}`}
 />
 <ContractLifecyclePill
 label="Bindning aktiv nu"
 value={lifecycle.bindingActive ? 'Ja' : 'Nej'}
 tone={lifecycle.bindingActive ? 'warning' : 'neutral'}
 />
 <ContractLifecyclePill
 label="Uppsägning registrerad"
 value={lifecycle.terminationPending ? 'Ja' : 'Nej'}
 tone={lifecycle.terminationPending ? 'warning' : 'neutral'}
 />
 </div>

 {canEdit && recommendations.length > 0 ? (
 <div className="mt-4 grid gap-3 lg:grid-cols-2">
 {recommendations.map((recommendation) => (
 <RecommendationCard
 key={recommendation.id}
 recommendation={recommendation}
 />
 ))}
 </div>
 ) : null}

 <div className="mt-4 rounded-2xl bg-slate-50 px-4 py-3 text-xs text-slate-700 ">
 {contractEvents.length === 0 ? (
 'Inga händelser ännu.'
 ) : (
 <div className="space-y-1">
 {contractEvents.map((event) => (
 <div key={event.id}>
 <span className="font-medium text-slate-700 ">
 {CONTRACT_EVENT_LABELS[event.event_type] ?? 'Avtalshändelse'}
 </span>{' '}
 • {formatDateTime(event.happened_at)}
 {event.note ? <span> • {event.note}</span> : null}
 </div>
 ))}
 </div>
 )}
 </div>

 {!contract.metering_point_id && contract.signed_at && ['signed', 'active'].includes(contract.status) && contract.energy_direction !== 'production' ? (
 <ContractMeteringPointForm customerId={customerId} contractId={contract.id} canChoose={canEdit}
 points={meteringPointOptions.filter((point) => point.siteId && point.siteId === (contract.customer_site_id ?? contract.site_id))} />
 ) : null}
 <SupplyContractChangeForm customerId={customerId} contractId={contract.id} change={supplyContractChanges?.get(contract.id) ?? null}
 unavailable={supplyContractChanges === null} canChange={canEdit && canChangeSupplyContract(contract, contracts)} canDecide={canEdit} />
 <DeliveredWithdrawalForm customerId={customerId} contractId={contract.id} view={withdrawalSettlements?.get(contract.id) ?? null} withdrawal={contractWithdrawals?.get(contract.id) ?? null} unavailable={withdrawalSettlements === null || contractWithdrawals === null}
 canRegister={canEdit && contractWithdrawals !== null && canRegisterContractWithdrawal(contract, today) && !contractWithdrawals.get(contract.id)?.open
 && contractWithdrawals.get(contract.id)?.decision?.decision !== 'valid' && (withdrawalSettlements?.get(contract.id)?.settlement.status ?? 'released') === 'released'} canDecide={canEdit} today={today} />
 {canEdit ? (
 <EditContractForm
 contract={contract}
 customerId={customerId}
 siteOptions={siteOptions}
 meteringPointOptions={meteringPointOptions}
 switchRequests={switchRequests}
 outboundRequests={outboundRequests}
 />
 ) : null}
 </details>
 )
 })}
 </div>
 )}
 </div>

 <div className="space-y-4">
 {canEdit ? (
 <details id="new-contract" open={contracts.length === 0} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
 <summary className="cursor-pointer text-sm font-semibold text-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Skapa avtal</summary>
 <div className="mt-4">
 <CustomerContractCreatePanel
 offers={activeOffers.map((offer) => ({
 id: offer.id,
 name: offer.name,
 form: <CreateFromOfferForm customerId={customerId} offer={offer} siteOptions={siteOptions} meteringPointOptions={meteringPointOptions} />,
 }))}
 manual={<CreateManualContractForm customerId={customerId} siteOptions={siteOptions} meteringPointOptions={meteringPointOptions} customerKind={manualFormOptions.customerKind} portfolioOptions={manualFormOptions.portfolioOptions} />}
 />
 </div>
 </details>
 ) : (
 <div className="rounded-3xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-700">
 Du har läsbehörighet till kundens avtal. Du behöver utökad behörighet för att ändra avtalen.
 </div>
 )}
 </div>
 </section>
 )
}
