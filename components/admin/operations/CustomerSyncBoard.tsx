import Link from 'next/link'
import { isPlatformAdminContext, requireAdminAccess } from '@/lib/admin/guards'
import type { CustomerSyncBuildResult, CustomerSyncProfile, CustomerSyncSignal } from '@/lib/operations/customerSync'

type Props = {
 result: CustomerSyncBuildResult
 limit?: number
}

function signalClass(signal: CustomerSyncSignal): string {
 switch (signal) {
 case 'blocked':
 return 'border-red-200 bg-red-50 text-red-700 '
 case 'attention':
 return 'border-amber-200 bg-amber-50 text-amber-700 '
 case 'ready':
 return 'border-emerald-200 bg-emerald-50 text-emerald-700 '
 case 'in_progress':
 return 'border-emerald-200 bg-emerald-50 text-emerald-700 '
 case 'healthy':
 return 'border-slate-200 bg-slate-50 text-slate-700 '
 default:
 return 'border-slate-200 bg-slate-50 text-slate-700 '
 }
}

function formatSignal(signal: CustomerSyncSignal): string {
 switch (signal) {
 case 'blocked':
 return 'Blockerad'
 case 'attention':
 return 'Kräver komplettering'
 case 'ready':
 return 'Redo'
 case 'in_progress':
 return 'Pågår'
 case 'healthy':
 return 'Synkad'
 default:
 return signal
 }
}

function Kpi({ label, value, hint }: { label: string; value: number; hint: string }) {
 return (
 <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm ">
 <p className="text-sm font-medium text-slate-700 ">{label}</p>
 <p className="mt-2 text-3xl font-semibold text-slate-950 ">{value}</p>
 <p className="mt-2 text-sm text-slate-700 ">{hint}</p>
 </div>
 )
}

function CompactProfileCard({ profile, showContactDetails }: { profile: CustomerSyncProfile; showContactDetails: boolean }) {
 const visibleIssues = [...profile.blockers, ...profile.warnings].slice(0, 3)

 return (
 <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm ">
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <Link
 href={profile.href}
 className="text-base font-semibold text-slate-950 underline-offset-4 hover:underline "
 >
 {profile.customerName}
 </Link>
 <p className="mt-1 text-sm text-slate-700 ">
 {profile.customerNumber ?? 'Kundnummer saknas'} · {showContactDetails ? (profile.email ?? 'e-post saknas') : 'Kontaktuppgifter visas för roller med kundläsrätt'}
 </p>
 </div>

 <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${signalClass(profile.signal)}`}>
 {formatSignal(profile.signal)}
 </span>
 </div>

 <div className="mt-4 flex flex-wrap gap-2">
 <span className="inline-flex rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {profile.stageLabel}
 </span>
 <span className="inline-flex rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 ">
 anl {profile.counts.sites}
 </span>
 <span className="inline-flex rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 ">
 mätpkt {profile.counts.meteringPoints}
 </span>
 <span className="inline-flex rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 ">
 avtal {profile.counts.signedOrActiveContracts}/{profile.counts.contracts}
 </span>
 <span className="inline-flex rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 ">
 fullmakt {profile.counts.signedPowersOfAttorney}/{profile.counts.powersOfAttorney}
 </span>
 </div>

 <p className="mt-4 text-sm leading-6 text-slate-700 ">
 {profile.recommendedAction}
 </p>

 {visibleIssues.length > 0 ? (
 <ul className="mt-3 space-y-1 text-xs text-slate-700 ">
 {visibleIssues.map((issue) => (
 <li key={issue}>• {issue}</li>
 ))}
 </ul>
 ) : null}

 {profile.identityKeys.length > 0 ? (
 <div className="mt-4 flex flex-wrap gap-2">
 {profile.identityKeys.slice(0, 4).map((key) => (
 <span
 key={`${key.label}:${key.value}`}
 className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 "
 >
 {key.label}: {key.value}
 </span>
 ))}
 </div>
 ) : null}
 </article>
 )
}

/** H29: identity keys that are customer contact or identity details, not sync keys. */
const CONTACT_IDENTITY_LABELS: ReadonlySet<string> = new Set(['E-post', 'Personnr', 'Org.nr', 'Adress'])

export function withoutContactDetails(profile: CustomerSyncProfile): CustomerSyncProfile {
 return {
 ...profile,
 email: null,
 identityKeys: profile.identityKeys.filter((key) => !CONTACT_IDENTITY_LABELS.has(key.label)),
 }
}

/**
 * H29: the page opens for roles without customer read access (pricing.read, communication.read),
 * and the database lets every member read customer rows. Contact and identity details are shown
 * only with customers.read in the selected company, or to a platform admin. Resolved on the
 * server, so hidden values never reach the browser.
 */
export default async function CustomerSyncBoard(props: Props) {
 const viewer = await requireAdminAccess()
 const showContactDetails = isPlatformAdminContext(viewer) || viewer.permissions.includes('customers.read')
 return <CustomerSyncBoardView {...props} showContactDetails={showContactDetails} />
}

function CustomerSyncBoardView({ result, limit = 10, showContactDetails }: Props & { showContactDetails: boolean }) {
 const { summary } = result
 const profiles = result.profiles
 .slice(0, limit)
 .map((profile) => (showContactDetails ? profile : withoutContactDetails(profile)))

 return (
 <section className="space-y-6">
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-700 ">
 Kundöversikt
 </p>
 <h2 className="mt-2 text-xl font-semibold text-slate-950 ">
 Kunder att granska
 </h2>
 <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700 ">
 Kontrollera kundens uppgifter, avtal, fullmakt, anläggning och fakturering.
 </p>
 </div>

 <Link
 href="/admin/operations/sync"
 className="inline-flex rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 "
 >
 Öppna full synkvy
 </Link>
 </div>
 </div>

 <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
 <Kpi label="Kunder" value={summary.totalCustomers} hint="Kunder för valt bolag." />
 <Kpi label="Blockerade" value={summary.blocked} hint="Saknar kritisk data eller route." />
 <Kpi label="Redo för leverantörsbyte" value={summary.readyForSwitch} hint="Basdata, avtal och fullmakt finns." />
 <Kpi label="Aktiv men saknar mätvärden" value={summary.activeMissingMeterValues} hint="Behöver mätvärdes- eller billingflöde." />
 </div>

 <div className="grid gap-4 lg:grid-cols-2">
 {profiles.length === 0 ? (
 <div className="rounded-3xl border border-dashed border-slate-200 p-6 text-sm text-slate-700 ">
 Inga kunder hittades för synkgranskning.
 </div>
 ) : (
 profiles.map((profile) => (
 <CompactProfileCard key={profile.customerId} profile={profile} showContactDetails={showContactDetails} />
 ))
 )}
 </div>
 </section>
 )
}
