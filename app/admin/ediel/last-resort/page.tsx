import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { hasPermissionRequirement } from '@/lib/admin/accessModel'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { LAST_RESORT_EFFECT_LABELS, LAST_RESORT_READ_PERMISSIONS, LAST_RESORT_WRITE_PERMISSIONS, type LastResortEffect } from '@/lib/ediel/lastResort/caseModel'
import { readLastResortOptions } from '@/lib/ediel/lastResort/caseService'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatAdminDate } from '@/lib/ui/format'
import { openLastResortCaseAction } from './actions'
import { BASIS_SOURCES, LAST_RESORT_PATH, readFeedback } from './feedback'
import { Feedback, field, ForecastFields, RequestFields } from './parts'

export const dynamic = 'force-dynamic'

type CaseRow = {
  id: string; title: string; status: string; priority: string; next_action: string | null; next_action_due_at: string | null
  assigned_to: string | null; day: string | null; effect: string | null
}
const CLOSED = ['resolved', 'cancelled', 'closed']

export default async function LastResortPage({ searchParams }: { searchParams: Promise<{ ok?: string | string[]; error?: string | string[]; message?: string | string[] }> }) {
  const access = await requireAdminPageAccess({ allOf: LAST_RESORT_READ_PERMISSIONS })
  const params = await searchParams
  const feedback = readFeedback(params)
  // Från uppgiften om ett mottaget Z04A. Databasen prövar att meddelandet hör till bolaget.
  const message = typeof params.message === 'string' && UUID_PATTERN.test(params.message) ? params.message : ''
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">Sistahandsleverans</h1><p>Välj ett bolag för att se och registrera ärenden.</p></main>
  }
  const companyId = access.companyId
  const canWrite = access.isPlatformAdmin || hasPermissionRequirement(access.permissions, { allOf: LAST_RESORT_WRITE_PERMISSIONS })
  const db = await createSupabaseServerClient()
  const [options, cases] = await Promise.all([
    readLastResortOptions({ companyId, actorUserId: access.userId }).catch(() => null),
    db.from('customer_cases')
      .select('id,title,status,priority,next_action,next_action_due_at,assigned_to,day:metadata->lastResort->>day,effect:metadata->lastResort->review->>effect')
      .eq('company_id', companyId).eq('source_business_process', 'last_resort_supply')
      .order('created_at', { ascending: false }).limit(200),
  ])
  const rows = (cases.data ?? []) as unknown as CaseRow[]
  const names = new Map(options?.responsibles.map(person => [person.id, person.name]))
  const now = new Date().toISOString()

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Sistahandsleverans" subtitle="Begäran om leverans och anmälan om övertagande enligt elmarknadslagen, från 1 juli 2027." />
      <Feedback value={feedback} />
      <p>
        Händelsedagen avgör vilka regler som gäller. Ett ärende före 1 juli 2027 får ingen rättsverkan. Systemet skickar inget till kund, nät eller marknad.
        {' '}<Link className="underline" href={`${LAST_RESORT_PATH}/areas`}>Områden och publicerade leverantörer</Link>
      </p>

      <section aria-labelledby="arenden" className="space-y-3">
        <h2 id="arenden" className="text-lg font-semibold">Ärenden</h2>
        {cases.error ? <p role="alert">{adminProblem('GX-EDIEL-LAST-RESORT-01', 'Ärendena kunde inte läsas med aktuell behörighet.', 'access')}</p>
          : rows.length === 0 ? <p>Inga ärenden om sistahandsleverans.</p>
            : <ul className="divide-y rounded border border-slate-300">
              {rows.map(row => {
                const open = !CLOSED.includes(row.status)
                return (
                  <li key={row.id} className="space-y-1 p-3">
                    <Link className="font-medium underline" href={`${LAST_RESORT_PATH}/${row.id}`}>{row.title} · {row.day ?? 'dag saknas'}</Link>
                    <p className="text-sm">
                      {open ? LAST_RESORT_EFFECT_LABELS[row.effect as LastResortEffect] ?? 'Utfall saknas' : 'Avslutat'}
                      {open && row.next_action_due_at ? ` · måldag ${formatAdminDate(row.next_action_due_at)}` : ''}
                      {open && row.next_action_due_at && row.next_action_due_at < now ? ' · försenad' : ''}
                      {row.assigned_to ? ` · ansvarig ${names.get(row.assigned_to) ?? 'okänd person'}` : ''}
                    </p>
                  </li>
                )
              })}
            </ul>}
      </section>

      {canWrite && (!options ? <p role="alert">{adminProblem('GX-EDIEL-LAST-RESORT-02', 'Formuläret kunde inte läsas. Ladda om sidan och försök igen.')}</p> : (
        <form action={openLastResortCaseAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Registrera begäran eller anmälan</h2>
          <label className={field.label}>Händelse
            <select name="event" required defaultValue="" className={field.control}>
              <option value="">Välj händelse</option>
              <option value="request">Användaren begär leverans (12 kap. 4 §)</option>
              <option value="takeover_26">Anmälan när återställandefristen har löpt ut (11 kap. 26 §)</option>
              <option value="takeover_27">Anmälan när balansansvaret inte får återställas (11 kap. 27 §)</option>
            </select>
          </label>
          <label className={field.label}>Dag för begäran eller anmälan
            <input name="day" type="date" required className={field.control} />
          </label>
          <label className={field.label}>Anläggnings-id
            <input name="point_reference" required maxLength={50} autoComplete="off" className={field.control} />
          </label>
          <label className={field.label}>Kom in via
            <select name="basis_source" required defaultValue={message ? 'ediel' : ''} className={field.control}>
              <option value="">Välj källa</option>
              {Object.entries(BASIS_SOURCES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className={field.wide}>Referens till originalet
            <input name="basis_reference" required maxLength={500} autoComplete="off" defaultValue={message} aria-describedby="basis-help" className={field.control} />
            <span id="basis-help" className="mt-1 block font-normal">Ange meddelandets id för Ediel, annars dokument eller ärendenummer. Skriv inga personnummer.</span>
          </label>
          <p className="text-sm sm:col-span-2">
            För övertagande krävs skriftlig anmälan från nätföretaget eller ett överenskommet elektroniskt meddelande.
            Ange anmälningsdagen, även om meddelandet kom in senare. Kontrollera meddelandets datum (205) mot startdagen (210).
          </p>
          <label className={field.wide}>Om datumen skiljer sig, motivera valet av anmälningsdag
            <textarea name="date_decision" maxLength={500} autoComplete="off" className={field.control} />
          </label>
          <ForecastFields value={null} />
          <RequestFields />
          <label className={field.wide}>Underlag för betalningen, vid begäran
            <input name="compensation_reference" maxLength={500} autoComplete="off" className={field.control} />
          </label>
          <label className={field.wide}>Systemansvarig som gjorde anmälan, vid övertagande
            <select name="notifying_grid_owner_id" defaultValue="" className={field.control}>
              <option value="">Välj systemansvarig</option>
              {options.gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}{owner.edielId ? ` · ${owner.edielId}` : ''}</option>)}
            </select>
          </label>
          <label className={field.label}>Ansvarig person
            <select name="responsible_user_id" required defaultValue="" className={field.control}>
              <option value="">Välj ansvarig</option>
              {options.responsibles.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          <label className={field.label}>Intern måldag
            <input name="due_on" type="date" required aria-describedby="due-help" className={field.control} />
            <span id="due-help" className="mt-1 block font-normal">Lagen anger så snart som möjligt, inget antal dagar. Måldagen är bolagets egen.</span>
          </label>
          <button type="submit" className={field.submit}>Registrera och pröva</button>
        </form>
      ))}
    </main>
  )
}
