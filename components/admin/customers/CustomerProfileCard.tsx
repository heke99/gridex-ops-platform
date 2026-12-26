'use client'

import { useActionState, useMemo, useState } from 'react'
import Link from 'next/link'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { CONTRACT_ENDED_BY, CONTRACT_ENDED_BY_LABELS } from '@/lib/customer-contracts/endedBy'
import {
 archiveCustomerAction,
 closeCustomerLifecycleAction,
 deleteCustomerForRecreateAction,
 markCustomerAsTestDataAction,
 saveCustomerProfileAction,
} from '@/app/admin/customers/[id]/profile-actions'
import {
 IDLE_CUSTOMER_ACTION_STATE,
 type CustomerActionState,
} from '@/app/admin/customers/[id]/customer-action-state'

// NY.68: frågan ställs bara när bolagets aktörstest gör att svaret behövs.
const needsEndedBy = (state: CustomerActionState) => state.code === 'company_ending_waits'

// Fältet visas bara när ett bekräftat byte stoppade avslutet.
const needsSwitchReason = (state: CustomerActionState) => state.code === 'confirmed_switch_ahead'

function ConfirmedSwitchReasonField() {
 return (
 <label className="grid min-w-0 gap-1 text-sm md:col-span-2">
 <span className="text-slate-700 ">Varför avslutas kunden fast bytet står kvar? Lämna tomt om du återtar bytet först.</span>
 <textarea name="confirmed_switch_reason" minLength={5} maxLength={1000} rows={2} className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-slate-950 " />
 </label>
 )
}

function EndedByField() {
 return (
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Vem avslutar avtalet?</span>
 <select name="ended_by" required defaultValue="" className="h-11 rounded-2xl border border-slate-300 bg-white px-4 text-slate-950 ">
 <option value="">Välj vem</option>
 {CONTRACT_ENDED_BY.map((value) => <option key={value} value={value}>{CONTRACT_ENDED_BY_LABELS[value]}</option>)}
 </select>
 </label>
 )
}

function ActionBanner({ state }: { state: CustomerActionState }) {
 if (state.status === 'error') {
 return (
 <p
 role="alert"
 className="rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
 >
 {state.message ?? 'Åtgärden kunde inte slutföras.'}
 {state.link ? <>{' '}<Link href={state.link.href} className="underline">{state.link.label}</Link></> : null}
 </p>
 )
 }

 if (state.status === 'success') {
 return (
 <p
 role="status"
 className="rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800"
 >
 {state.message ?? 'Åtgärden slutfördes.'}
 </p>
 )
 }

 return null
}

type CustomerProfile = {
 id: string
 customer_type: string | null
 status: string | null
 first_name: string | null
 last_name: string | null
 company_name: string | null
 personal_number: string | null
 org_number: string | null
 email: string | null
 phone: string | null
 apartment_number: string | null
 moved_out_at?: string | null
 lifecycle_closed_at?: string | null
 lifecycle_status_reason?: string | null
 is_test_data?: boolean | null
 archived_at?: string | null
 archive_reason?: string | null
 data_retention_note?: string | null
 updated_at?: string | null
}

function inputClassName() {
 return 'min-w-0 w-full h-11 rounded-2xl border border-slate-300 bg-white px-4 '
}

export default function CustomerProfileCard({
 customer,
 showLifecycleTools = true,
}: {
 customer: CustomerProfile
 showLifecycleTools?: boolean
}) {
 const [customerType, setCustomerType] = useState(['private', 'business', 'association'].includes(customer.customer_type ?? '') ? customer.customer_type! : '')

 const [saveState, saveAction] = useActionState(
 saveCustomerProfileAction,
 IDLE_CUSTOMER_ACTION_STATE,
 )
 const [lifecycleState, lifecycleAction] = useActionState(
 closeCustomerLifecycleAction,
 IDLE_CUSTOMER_ACTION_STATE,
 )
 const [testDataState, testDataAction] = useActionState(
 markCustomerAsTestDataAction,
 IDLE_CUSTOMER_ACTION_STATE,
 )
 const [archiveState, archiveAction] = useActionState(
 archiveCustomerAction,
 IDLE_CUSTOMER_ACTION_STATE,
 )
 const [deleteState, deleteAction] = useActionState(
 deleteCustomerForRecreateAction,
 IDLE_CUSTOMER_ACTION_STATE,
 )

 const isArchived = String(customer.status ?? '').toLowerCase() === 'archived' || Boolean(customer.archived_at)
 const archivedFieldProps = isArchived ? { disabled: true, 'aria-disabled': true } : {}
 const archivedInputClassName = isArchived ? `${inputClassName()} opacity-70 cursor-not-allowed` : inputClassName()

 const helperText = useMemo(() => {
 if (customerType === 'business') {
 return 'Företag sparas med företagsnamn och organisationsnummer. För- och efternamn används som kontaktperson.'
 }

 if (customerType === 'association') {
 return 'Förening sparas med föreningsnamn och organisationsnummer. För- och efternamn används som kontaktperson.'
 }

 return 'Namn och personnummer gäller kunden. E-post och telefon används som kontaktuppgifter.'
 }, [customerType])

 return (
 <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm ">
 <div className="flex items-start justify-between gap-3">
 <div>
 <h2 className="text-lg font-semibold text-slate-950 ">
 Kundprofil
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Uppdatera kundtyp, identitet och kontaktuppgifter. Huvudkontaktens uppgifter uppdateras när du sparar.
 </p>
 </div>
 </div>

 <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700 ">
 {helperText}
 </div>

 {isArchived ? (
 <div className="mt-4 rounded-2xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm font-semibold leading-6 text-slate-800">
 Denna kund är arkiverad. Historik är bevarad. Kunden visas inte i aktiv kundlista och aktiva kundåtgärder är spärrade.
 </div>
 ) : null}
 {(customer.is_test_data || customer.archived_at) ? (
 <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold">
 {customer.is_test_data ? <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-800">Testkund</span> : null}
 {customer.archived_at ? <span className="rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-slate-700">Arkiverad {customer.archived_at.slice(0, 10)}</span> : null}
 </div>
 ) : null}

 <form action={saveAction} className="mt-4 grid min-w-0 gap-3 md:grid-cols-2">
 <input type="hidden" name="customer_id" value={customer.id} />
 {customer.updated_at ? <input type="hidden" name="expected_updated_at" value={customer.updated_at} /> : null}
 <div className="md:col-span-2">
 <ActionBanner state={saveState} />
 </div>

 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Kundtyp</span>
 <select
 name="customer_type"
 required
 value={customerType}
 onChange={(event) => setCustomerType(event.target.value)}
 className={archivedInputClassName}
 {...archivedFieldProps}
 >
 <option value="" disabled>Välj kundtyp</option>
 <option value="private">Privat</option>
 <option value="business">Företag</option>
 <option value="association">Förening</option>
 </select>
 </label>

 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Status</span>
 <select
 name="status"
 required
 defaultValue={['draft', 'pending_verification', 'active', 'inactive', 'moved', 'terminated', 'blocked', 'archived'].includes(customer.status ?? '') ? customer.status! : ''}
 className={archivedInputClassName}
 {...archivedFieldProps}
 >
 <option value="" disabled>Välj status</option>
 <option value="draft">Förbereds</option>
 <option value="pending_verification">Väntar verifiering</option>
 <option value="active">Aktiv</option>
 <option value="inactive">Inaktiv</option>
 <option value="moved">Flyttad</option>
 <option value="terminated">Avslutad</option>
 <option value="blocked">Blockerad</option>
 {isArchived ? <option value="archived">Arkiverad</option> : null}
 </select>
 </label>

 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">
 {customerType === 'private' ? 'Förnamn' : 'Kontaktperson förnamn'}
 </span>
 <input
 name="first_name"
 defaultValue={customer.first_name ?? ''}
 required
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>

 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">
 {customerType === 'private' ? 'Efternamn' : 'Kontaktperson efternamn'}
 </span>
 <input
 name="last_name"
 defaultValue={customer.last_name ?? ''}
 required
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>

 {customerType !== 'private' ? (
 <label className="grid min-w-0 gap-1 text-sm md:col-span-2">
 <span className="text-slate-700 ">
 {customerType === 'association' ? 'Föreningsnamn' : 'Företagsnamn'}
 </span>
 <input
 name="company_name"
 defaultValue={customer.company_name ?? ''}
 required
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>
 ) : (
 <input type="hidden" name="company_name" value="" />
 )}

 {customerType === 'private' ? (
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Personnummer</span>
 <input
 name="personal_number"
 readOnly
 aria-describedby="identity-change-hint"
 defaultValue={customer.personal_number ?? ''}
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>
 ) : (
 <input type="hidden" name="personal_number" value="" />
 )}

 {customerType !== 'private' ? (
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Organisationsnummer</span>
 <input
 name="org_number"
 readOnly
 aria-describedby="identity-change-hint"
 defaultValue={customer.org_number ?? ''}
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>
 ) : (
 <input type="hidden" name="org_number" value="" />
 )}

 <p id="identity-change-hint" className="text-xs text-slate-600 md:col-span-2">
 Personnummer och organisationsnummer ändras under &quot;Ändra personnummer/organisationsnummer&quot;. Ändringen loggas, och har kunden avtal måste kunden godkänna den via mejl.
 </p>
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">E-post</span>
 <input
 name="email"
 type="email"
 defaultValue={customer.email ?? ''}
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>

 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Telefon</span>
 <input
 name="phone"
 defaultValue={customer.phone ?? ''}
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>

 <label className="grid min-w-0 gap-1 text-sm md:col-span-2">
 <span className="text-slate-700 ">Lägenhetsnummer</span>
 <input
 name="apartment_number"
 defaultValue={customer.apartment_number ?? ''}
 className={archivedInputClassName}
 {...archivedFieldProps}
 />
 </label>

 <div className="md:col-span-2 flex justify-end">
 <button disabled={isArchived} className="inline-flex items-center rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60 ">
 {isArchived ? 'Arkiverad – profil låst' : 'Spara kundprofil'}
 </button>
 </div>
 </form>

 {showLifecycleTools ? (
 <>
 <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 ">
 <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
 <div>
 <h3 className="text-sm font-semibold text-emerald-950 ">
 Kund flyttar / avsluta leverans korrekt
 </h3>
 <p className="mt-1 text-sm leading-6 text-emerald-900/80 ">
 Använd detta när kunden flyttar eller när leveransen ska avslutas. Systemet gör ett mjukt avslut: kundhistorik, Ediel-kedjor, fullmakter, mätvärden och faktureringsunderlag sparas för revision och slutdebitering.
 </p>
 </div>
 {customer.moved_out_at || customer.lifecycle_closed_at ? (
 <span className="inline-flex rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-800 ">
 Avslutad {customer.moved_out_at ?? customer.lifecycle_closed_at?.slice(0, 10)}
 </span>
 ) : null}
 </div>

 {customer.lifecycle_status_reason ? (
 <div className="mt-4 rounded-2xl border border-emerald-100 bg-white/80 px-4 py-3 text-sm text-slate-700 ">
 Senaste orsak: {customer.lifecycle_status_reason}
 </div>
 ) : null}

 <form
 action={lifecycleAction}
 onSubmit={(event) => {
 if (!window.confirm('Registrera flytt/avslut? Kunden raderas inte, men aktiva flöden och avtal mjukt avslutas.')) {
 event.preventDefault()
 }
 }}
 className="mt-5 grid gap-4 md:grid-cols-2"
 >
 <input type="hidden" name="customer_id" value={customer.id} />
 <div className="md:col-span-2">
 <ActionBanner state={lifecycleState} />
 </div>

 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-emerald-900 ">Åtgärd</span>
 <select name="lifecycle_mode" disabled={isArchived} className="h-11 rounded-2xl border border-emerald-200 bg-white px-4 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60 ">
 <option value="move_out">Kunden flyttar / leveransen upphör</option>
 <option value="terminate">Avsluta kundrelation manuellt</option>
 </select>
 </label>

 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-emerald-900 ">Utflytts-/avslutsdatum</span>
 <input
 name="move_out_date"
 type="date"
 defaultValue={currentStockholmCalendarDate()}
 disabled={isArchived}
 className="h-11 rounded-2xl border border-emerald-200 bg-white px-4 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60 "
 />
 </label>

 <label className="grid min-w-0 gap-1 text-sm md:col-span-2">
 <span className="text-emerald-900 ">Orsak / intern notering</span>
 <textarea
 name="reason"
 rows={3}
 placeholder="Exempel: Kunden har anmält utflytt. Vänta på slutliga mätvärden och Z05LK från nätägare."
 disabled={isArchived}
 className="rounded-2xl border border-emerald-200 bg-white px-4 py-3 text-sm text-slate-950 disabled:cursor-not-allowed disabled:opacity-60 "
 />
 </label>

 {needsEndedBy(lifecycleState) ? <EndedByField /> : null}
 {needsSwitchReason(lifecycleState) ? <ConfirmedSwitchReasonField /> : null}
 <label className="flex items-start gap-3 rounded-2xl border border-emerald-100 bg-white/80 px-4 py-3 text-sm text-slate-700 md:col-span-2">
 <input name="create_follow_up_task" type="checkbox" defaultChecked disabled={isArchived} className="mt-1 h-4 w-4 rounded border-emerald-300 text-emerald-700 disabled:cursor-not-allowed disabled:opacity-60" />
 <span>
 Skapa uppföljningsuppgift för att invänta nätägarens avslutsbekräftelse, Z05LK/UTILTS E66 där relevant och slutligt faktureringsunderlag.
 </span>
 </label>

 <label className="grid min-w-0 gap-1 text-sm md:col-span-2">
 <span className="text-emerald-900 ">Skriv AVSLUTA för att bekräfta</span>
 <input
 name="confirm_close"
 placeholder="AVSLUTA"
 disabled={isArchived}
 className="h-11 rounded-2xl border border-emerald-200 bg-white px-4 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60 "
 />
 </label>

 <div className="flex flex-col gap-2 md:col-span-2 md:flex-row md:items-center md:justify-between">
 <p className="text-xs leading-5 text-emerald-900/75 ">
 Permanent radering ska inte användas för verkliga kunder som flyttar. Den här åtgärden behåller historiken men stoppar aktiva flöden på ett spårbart sätt.
 </p>
 <button disabled={isArchived} className="inline-flex h-11 items-center justify-center rounded-2xl bg-emerald-700 px-5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60">
 {isArchived ? 'Arkiverad – avslut låst' : 'Registrera flytt / avslut'}
 </button>
 </div>
 </form>
 </div>

 <div className="mt-6 grid gap-4 xl:grid-cols-2">
 <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-5 ">
 <h3 className="text-sm font-semibold text-amber-950 ">Testdata och driftstatus</h3>
 <p className="mt-1 text-sm leading-6 text-amber-900/80 ">
 Markera bara felaktiga testposter som testdata. Testkunder och testanläggningar ska döljas från ordinarie drift, fakturering och leverantörsbytesköer.
 </p>
 <form action={testDataAction} className="mt-4 grid gap-3">
 <input type="hidden" name="customer_id" value={customer.id} />
 <ActionBanner state={testDataState} />
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-amber-950 ">Intern orsak</span>
 <input
 name="reason"
 defaultValue={customer.data_retention_note ?? 'Testkund/felregistrering – ska inte användas i produktion.'}
 className="h-11 rounded-2xl border border-amber-200 bg-white px-4 text-slate-950 "
 />
 </label>
 <button className="inline-flex h-11 items-center justify-center rounded-2xl bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700">
 Markera som testdata
 </button>
 </form>
 </div>

 <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 ">
 <h3 className="text-sm font-semibold text-slate-950 ">Arkivera kund</h3>
 <p className="mt-1 text-sm leading-6 text-slate-700 ">
 Använd arkivering för kunder som inte ska visas i ordinarie listor men där historik, avtal, fullmakter, mätvärden eller fakturaunderlag måste sparas.
 </p>
 <form
 action={archiveAction}
 onSubmit={(event) => {
 if (isArchived) {
 event.preventDefault()
 return
 }
 if (!window.confirm('Arkivera kunden? Kunden raderas inte och historiken sparas.')) {
 event.preventDefault()
 }
 }}
 className="mt-4 grid gap-3"
 >
 <input type="hidden" name="customer_id" value={customer.id} />
 <ActionBanner state={archiveState} />
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Orsak</span>
 <input
 name="archive_reason"
 defaultValue={customer.archive_reason ?? ''}
 placeholder="Exempel: Testansökan avslutad eller kundrelation avslutad."
 disabled={isArchived}
 className="h-11 rounded-2xl border border-slate-300 bg-white px-4 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60 "
 />
 </label>
 {needsEndedBy(archiveState) ? <EndedByField /> : null}
 {needsSwitchReason(archiveState) ? <ConfirmedSwitchReasonField /> : null}
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-slate-700 ">Skriv ARKIVERA för att bekräfta</span>
 <input
 name="confirm_archive"
 placeholder="ARKIVERA"
 disabled={isArchived}
 className="h-11 rounded-2xl border border-slate-300 bg-white px-4 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60 "
 />
 </label>
 <button disabled={isArchived} className="inline-flex h-11 items-center justify-center rounded-2xl bg-slate-800 px-4 text-sm font-semibold text-white hover:bg-slate-950 disabled:cursor-not-allowed disabled:opacity-60">
 {isArchived ? 'Redan arkiverad' : 'Arkivera kund'}
 </button>
 </form>
 </div>
 </div>

 <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5 ">
 <h3 className="text-sm font-semibold text-red-800 ">
 Permanent radering – endast testdata utan skyddad historik
 </h3>
 <p className="mt-1 text-sm leading-6 text-red-700 ">
 Permanent radering är endast tillåten för testdata/felregistreringar som saknar avtal, fakturor, Ediel-meddelanden, partnerexport och leverantörsbyten. Verkliga kunder ska arkiveras eller anonymiseras enligt retention/GDPR-process.
 </p>
 <form
 action={deleteAction}
 onSubmit={(event) => {
 if (!window.confirm('Radera testkunden permanent? Detta kan inte ångras.')) {
 event.preventDefault()
 }
 }}
 className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]"
 >
 <input type="hidden" name="customer_id" value={customer.id} />
 <div className="md:col-span-2">
 <ActionBanner state={deleteState} />
 </div>
 <label className="grid min-w-0 gap-1 text-sm">
 <span className="text-red-700 ">Skriv RADERA för att bekräfta</span>
 <input
 name="confirm_delete"
 placeholder="Skriv RADERA för att bekräfta"
 className="h-11 rounded-2xl border border-red-300 bg-white px-4 text-red-950 "
 />
 </label>
 <div className="flex items-end">
 <button className="inline-flex h-11 items-center rounded-2xl bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800">
 Radera testkund
 </button>
 </div>
 </form>
 </div>
 </>
 ) : null}
 </section>
 )
}