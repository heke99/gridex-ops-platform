import { adminProblem } from '@/lib/admin/adminProblem'
import { readAllRows, readByIds } from '@/lib/db/completeRead'
import Link from 'next/link'
import { readFeedback } from './feedback'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import {
  GRID_TERMINATION_NOTICE_TASK_TYPE, listTerminationNoticeChannels, listTerminationNoticePeople, type TerminationNoticeChannel, type TerminationNoticePeople,
} from '@/lib/customer-contracts/terminationGridNotice'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatAdminDateTime } from '@/lib/ui/format'
import { companySignerPanel } from './companySignerPanel'
import { confirmationPanel } from './confirmationPanel'
import { invoiceLawPanel } from './invoiceLawPanel'
import { ASSIGNED_SUPPLY_INFO_TASK_TYPE, type AssignedSupplyDelivery } from '@/lib/customer-notifications/assignedSupplyInformation'
import { assignGridTerminationNoticeAction, registerGridTerminationNoticeReceiptAction, sendAssignedSupplyQuarterlyInformationAction } from './actions'

export const dynamic = 'force-dynamic'

type Task = {
  id: string
  customer_id: string | null
  task_type: string
  status: string
  priority: string
  title: string
  due_at: string | null
  metadata: Record<string, unknown> | null
}

const deliveryOf = (task: { metadata?: Record<string, unknown> | null }) => task.metadata?.delivery as AssignedSupplyDelivery | undefined
const OPEN = ['open', 'in_progress', 'blocked']

const textOf = (metadata: Record<string, unknown> | null, key: string): string | null => {
  const value = metadata?.[key]
  return typeof value === 'string' && value.trim() ? value : null
}

const CHANNEL_TYPE_LABELS: Record<string, string> = { email: 'E-post', portal: 'Portal', other: 'Annan kanal' }

/** Uppgifter utan uppsägningstid skapades av den äldre vägen som ankrade i registreringen. */
const hasTerminationTime = (task: Task) => textOf(task.metadata, 'anchor') === 'UPPSAGNING_GJORD' && !!textOf(task.metadata, 'terminatedAt')

/** Vad som är styrkt om Z08H. Bevakningen fyller i uppgiften från de verkliga meddelandena. */
function z08hState(metadata: Record<string, unknown> | null): string {
  const sentAt = textOf(metadata, 'z08hSentAt')
  if (!sentAt) return 'Inte sänd'
  const sent = `Sänd ${formatAdminDateTime(sentAt, 'tid saknas')}`
  if (textOf(metadata, 'aperakOutcome') === 'negative') return `${sent} · avvisad av nätföretaget. Rätta felet i dag.`
  return `${sent} · inte godkänd av nätföretaget ännu`
}

export default async function LagkravPage({ searchParams }: { searchParams: Promise<{ status?: string; message?: string }> }) {
  const access = await requireAdminPageKeyAccess('operations.tasks')
  const params = await searchParams
  const message = readFeedback(params.status, params.message)
  // Both actions require masterdata.write; other roles follow the tasks read-only.
  const canWrite = await canPresentAdminAction([MASTERDATA_PERMISSIONS.WRITE])
  const canOpenCustomer = access.isPlatformAdmin || canOpenCustomerDetail(access.permissions)
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">Lagkrav mot kund och nät</h1><p>Välj ett bolag för att se och utföra uppgifterna.</p></main>
  }
  const db = await createSupabaseServerClient()
  const confirmations = await confirmationPanel({ companyId: access.companyId, canOpenCustomer, canRetry: await canPresentAdminAction(['contracts.write']) })
  const companySigners = await companySignerPanel({
    companyId: access.companyId, canOpenCustomer,
    canChange: await canPresentAdminAction(['contracts.write']), canReview: await canPresentAdminAction(['customers.write']),
  })
  const invoiceLaw = await invoiceLawPanel({
    db, companyId: access.companyId, canOpenCustomer,
    canReadContracts: await canPresentAdminAction(['contracts.read']),
    canCreateVersion: await canPresentAdminAction(['contracts.create_version']),
    canOpenSettings: await canPresentAdminAction({ anyOf: ['billing_underlay.read', 'billing.settings.manage'] }),
  })
  // Varje uppgiftstyp läses helt och för sig. Den ena kan aldrig tränga undan den andra.
  const companyId = access.companyId
  const readTasks = (taskType: string) => readAllRows<Task>((from, to) => db.from('customer_operation_tasks')
    .select('id,customer_id,task_type,status,priority,title,due_at,metadata')
    .eq('company_id', companyId).eq('task_type', taskType).in('status', OPEN)
    .order('due_at', { ascending: true }).order('id', { ascending: true }).range(from, to))
  let terminations: Task[] = []
  let assigned: Task[] = []
  let error = false
  try {
    [terminations, assigned] = await Promise.all([readTasks(GRID_TERMINATION_NOTICE_TASK_TYPE), readTasks(ASSIGNED_SUPPLY_INFO_TASK_TYPE)])
  } catch {
    error = true
  }
  // Godkända kontaktvägar läses bara för nätföretag som bolagets egna uppgifter pekar på.
  const ownerIds = terminations.filter(hasTerminationTime).map((task) => textOf(task.metadata, 'gridOwnerId')).filter((id): id is string => !!id)
  const channelRead: TerminationNoticeChannel[] | null = canWrite
    ? await listTerminationNoticeChannels(ownerIds).catch(() => null)
    : []
  const channels = channelRead ?? []
  const channelsUnavailable = channelRead === null
  const people: TerminationNoticePeople[] | null = await listTerminationNoticePeople({
    companyId: access.companyId, actorUserId: access.userId, taskIds: terminations.map((task) => task.id),
  }).catch(() => null)

  // PM.11, NY.15: Z08H gäller bara förbrukning. Kundens produktionsavtal måste avslutas för sig.
  const rescinded = [...new Set(terminations.filter((task) => textOf(task.metadata, 'termination_kind') === 'rescission').map((task) => task.customer_id).filter((id): id is string => !!id))]
  const production = await readByIds<{ id: string; customer_id: string }>(rescinded, (ids, from, to) => db.from('customer_contracts').select('id,customer_id')
    .eq('company_id', companyId).eq('energy_direction', 'production').in('status', ['signed', 'active']).in('customer_id', ids).order('id').range(from, to))

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Lagkrav mot kund och nät" subtitle="Leverantörens uppsägningar och kvartalsinformation till kunder med anvisat avtal." />
      {message && (
        <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>
          {message}
        </p>
      )}
      {error && <p role="alert">{adminProblem('GX-OPERATIONS-LAGKRAV-01', 'Uppgifterna kunde inte läsas med aktuell behörighet.', 'access')}</p>}

      <section aria-labelledby="uppsagning" className="space-y-3">
        <h2 id="uppsagning" className="text-lg font-semibold">Bolagets egna uppsägningar av uttagsavtal</h2>
        <p className="text-sm">
          Från den 1 januari 2027 ska elleverantören anmäla uppsägningen till nätföretaget samma dag som leverantören säger upp avtalet
          (12 kap. 12 § elmarknadslagen). Kundens egen uppsägning hanteras inte här.
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li><strong>Hävning:</strong> från den 1 januari 2027 anmäls hävningen till nätföretaget samma dag. En annan person än den som registrerade hävningen och den som laddade upp underlaget granskar det. Uppgiften stängs när nätföretaget har godkänt anmälan.</li>
          <li><strong>Annan uppsägning:</strong> från den 1 januari 2027 anmäls den skriftligt till nätföretaget samma dag. Spara tid, mottagare och innehåll. Ett internt köbesked räcker inte.</li>
          <li>Uppgiften ska ha en ansvarig. Systemet utser handläggaren i kundens öppna ärende eller bolagets driftkontakt och skickar ett larm. Vid hävning utses bara den som får godkänna underlaget. Finns ingen sådan går larmet till både bolagets driftkontakt och larmadressen. Vid annan uppsägning går det till driftkontakten, annars till larmadressen.</li>
          <li>Är mottagaren eller kontaktvägen oklar: ta upp det genast. Vänta inte till nästa dag.</li>
        </ul>
        <p className="text-sm text-slate-700">
          Fristen räknas från den faktiska uppsägningstiden, inte från registreringen. En kontaktväg kan väljas när plattformsadministratören
          har godkänt den för just det nätföretaget, och godkännandet måste ha gällt vid anmälningstiden.
        </p>
        {!error && !terminations.length && <p className="text-sm text-slate-600">Inga öppna uppsägningar.</p>}
        {terminations.map((task) => {
          const metadata = task.metadata
          const withTime = hasTerminationTime(task)
          const kind = textOf(metadata, 'termination_kind')
          const ownerEdielId = textOf(metadata, 'gridOwnerEdielId')
          const ownerId = textOf(metadata, 'gridOwnerId')
          const ownerChannels = ownerId ? channels.filter((channel) => channel.grid_owner_id === ownerId) : []
          const person = people?.find((entry) => entry.taskId === task.id)
          const writtenNotice = withTime && kind === 'other'
          return (
          <article key={task.id} className="rounded border border-slate-300 p-4">
            <h3 className="font-medium">
              {kind === 'rescission' ? 'Hävning: anmäl till nätföretaget' : kind === 'other' ? 'Anmäl uppsägningen skriftligt till nätföretaget' : 'Anmäl uppsägningen till nätföretaget'}
              {metadata?.overdue === true ? ' · fristen har passerat' : task.priority === 'urgent' ? ' · brådskande' : ''}
            </h3>
            <dl className="mt-1 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="font-medium">Slag av uppsägning</dt>
              <dd>{kind === 'rescission' ? 'Hävning' : kind === 'other' ? 'Annan uppsägning' : 'Uppgift saknas – rätta den registrerade uppsägningen på avtalet'}</dd>
              <dt className="font-medium">Ansvarig</dt>
              <dd>{!person ? adminProblem('GX-OPERATIONS-LAGKRAV-02', 'Kunde inte läsas') : !person.responsible ? <strong className="text-red-800">Ingen ansvarig är utsedd</strong>
                : `${person.responsible.name ?? 'Namn saknas'}${person.responsible.eligible ? '' : ' · kan inte längre sköta uppgiften, utse en annan person'}`}</dd>
              <dt className="font-medium">Uppsägning gjord</dt>
              <dd>{withTime ? formatAdminDateTime(textOf(metadata, 'terminatedAt'), 'uppgift saknas') : 'Uppsägningstid saknas (äldre uppgift)'}</dd>
              <dt className="font-medium">Registrerad i systemet</dt>
              <dd>{formatAdminDateTime(textOf(metadata, 'registeredAt'), 'uppgift saknas')}</dd>
              <dt className="font-medium">Frist</dt>
              <dd>{formatAdminDateTime(task.due_at, 'uppgift saknas')}</dd>
              <dt className="font-medium">Sista leveransdag</dt>
              <dd>{textOf(metadata, 'supplyEndOn') ?? 'uppgift saknas'}</dd>
              <dt className="font-medium">Nätföretag</dt>
              <dd>{textOf(metadata, 'gridOwnerName') ?? 'Nätföretag saknas'} · Ediel-ID {ownerEdielId ?? 'saknas – komplettera mätpunktens nätföretag'}</dd>
              <dt className="font-medium">Mätpunkt</dt>
              <dd>{textOf(metadata, 'meteringPointReference') ?? textOf(metadata, 'meteringPointId') ?? 'saknas'}</dd>
              {kind === 'rescission' && <>
                <dt className="font-medium">Anmälan om hävning</dt>
                <dd>{z08hState(metadata)}</dd>
              </>}
              {kind === 'other' && !channelsUnavailable && !ownerChannels.length && <>
                <dt className="font-medium">Kontaktväg</dt>
                <dd>Ingen kontaktväg är godkänd för nätföretaget. Be plattformsadministratören att godkänna en i dag.</dd>
              </>}
            </dl>
            {canWrite && person ? person.candidates.length ? (
              <form action={assignGridTerminationNoticeAction} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="task_id" value={task.id} />
                <label className="text-sm">{person.responsible ? 'Byt ansvarig' : 'Utse ansvarig'}
                  <select required name="responsible_user_id" defaultValue="" className="mt-1 block rounded border border-slate-400 p-2">
                    <option value="" disabled>Välj person</option>
                    {person.candidates.filter((candidate) => candidate.id !== person.responsible?.id).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
                  </select>
                </label>
                <button type="submit" className="rounded border border-slate-900 px-4 py-2">Spara ansvarig</button>
              </form>
            ) : <p className="mt-2 text-sm text-slate-700">{kind === 'rescission' ? 'Ingen i bolaget får godkänna underlaget till hävningen. Ge en annan person än den som registrerade hävningen eller laddade upp underlaget den behörigheten.' : 'Ingen i bolaget kan väljas som ansvarig. Ge en person rätt behörighet först.'}</p> : null}
            {kind === 'rescission' && (
              <p className="mt-2 text-sm">
                <Link href="/admin/ediel/supply-rescission-sources" className="font-semibold text-emerald-800 underline">Granska underlaget och anmäl hävningen</Link>
              </p>
            )}
            {kind === 'rescission' && production.filter((contract) => contract.customer_id === task.customer_id).map((contract) => (
              <p key={contract.id} className="mt-2 text-sm">
                Kunden har också ett produktionsavtal. Hävningen avslutar inte det. {canOpenCustomer ? <Link href={`/admin/customers/${contract.customer_id}#contract-${contract.id}`} className="font-semibold text-emerald-800 underline">Öppna produktionsavtalet</Link> : 'Be någon med rätt till kundkortet att hantera det.'}
              </p>
            ))}
            {canWrite && !withTime && (
              <p className="mt-2 text-sm text-slate-700">Uppgiften saknar uppsägningstid. Registrera leverantörens uppsägning på avtalet och eskalera.</p>
            )}
            {canWrite && writtenNotice && (
              <p id={`kvitto-${task.id}`} className="mt-2 text-sm text-slate-700">
                Registrera kvittot först när anmälan är gjord och du har kontrollerat leveransbeviset. Formuläret stänger uppgiften utan att skicka någon anmälan.
                En anmälan efter uppsägningen men före registreringen registreras med sin verkliga tid.
              </p>
            )}
            {canWrite && writtenNotice && channelsUnavailable && <p role="alert" className="mt-2 text-sm text-red-800">{adminProblem('GX-OPERATIONS-LAGKRAV-03', 'Godkända kontaktvägar kunde inte läsas. Läs sidan på nytt.')}</p>}
            {canWrite && writtenNotice && ownerChannels.length ? <form action={registerGridTerminationNoticeReceiptAction} aria-describedby={`kvitto-${task.id}`} className="mt-3 grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="task_id" value={task.id} />
              <label className="text-sm">Faktisk anmälningstid (svensk tid)
                <input required type="datetime-local" name="notified_at" className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <label className="text-sm">Tidsval när klockslaget inträffar två gånger
                <select name="offset" defaultValue="" className="mt-1 block w-full rounded border border-slate-400 p-2">
                  <option value="">Automatiskt för entydig tid</option>
                  <option value="120">Sommartid (UTC+2)</option>
                  <option value="60">Vintertid (UTC+1)</option>
                </select>
              </label>
              <label className="text-sm">Mottagare (nätföretagets Ediel-ID)
                <input required name="recipient_ediel_id" maxLength={35} autoComplete="off" className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <label className="text-sm">Använd kontaktväg
                <select required name="channel_id" defaultValue="" className="mt-1 block w-full rounded border border-slate-400 p-2">
                  <option value="" disabled>Välj kontaktväg</option>
                  {ownerChannels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {`${CHANNEL_TYPE_LABELS[channel.channel_type] ?? 'Annan kanal'}: ${channel.address} (godkänd ${formatAdminDateTime(channel.approved_at, 'tid saknas')})`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm sm:col-span-2">Vad anmälan innehöll (klistra in den sända texten)
                <textarea required name="content" maxLength={4000} rows={5} className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <label className="text-sm sm:col-span-2">Kvittoreferens från nätföretaget
                <input required name="receipt_reference" maxLength={500} className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <div className="sm:col-span-2"><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera kvitto och stäng uppgiften</button></div>
            </form> : null}
            {task.customer_id && canOpenCustomer ? <Link href={`/admin/customers/${task.customer_id}`} className="mt-2 inline-flex text-sm font-semibold text-emerald-800 underline">Öppna kundkortet</Link> : null}
          </article>
          )
        })}
      </section>

      <section aria-labelledby="anvisad" className="space-y-3">
        <h2 id="anvisad" className="text-lg font-semibold">Kvartalsinformation till kunder med anvisat avtal</h2>
        <p className="text-sm text-slate-600">Den första informationen skickas automatiskt vid anvisningen. Här skickas informationen om utbud och jämförelse varje kvartal.</p>
        {!error && !assigned.length && <p className="text-sm text-slate-600">Ingen kvartalsinformation väntar.</p>}
        {assigned.map((task) => (
          <article key={task.id} className="rounded border border-slate-300 p-4">
            <h3 className="font-medium">{task.title}</h3>
            <p className="text-sm">Anvisad {formatAdminDateTime(String(task.metadata?.assignedAt ?? ''))} · senast {task.due_at ? formatAdminDateTime(task.due_at) : 'saknas'}</p>
            {deliveryOf(task)?.state === 'queued' ? <p role="status" className="mt-2 text-sm text-slate-700">Informationen är köad. Uppgiften stängs när mejlet har skickats.</p> : null}
            {deliveryOf(task)?.state === 'failed' ? <p role="alert" className="mt-2 text-sm text-amber-900">Förra utskicket misslyckades. {deliveryOf(task)?.failure} Rätta felet och skicka igen.</p> : null}
            {canWrite && deliveryOf(task)?.state !== 'queued' ? <form action={sendAssignedSupplyQuarterlyInformationAction} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="task_id" value={task.id} />
              <label className="text-sm">Har kunden fortfarande anvisat avtal?
                <select name="still_assigned" defaultValue="yes" className="mt-1 block rounded border border-slate-400 p-2">
                  <option value="yes">Ja, schemalägg nästa kvartal</option>
                  <option value="no">Nej, avsluta påminnelserna</option>
                </select>
              </label>
              <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Skicka kvartalsinformation</button>
            </form> : null}
            {task.customer_id && canOpenCustomer ? <Link href={`/admin/customers/${task.customer_id}`} className="mt-2 inline-flex text-sm font-semibold text-emerald-800 underline">Öppna kundkortet</Link> : null}
          </article>
        ))}
      </section>
      {confirmations}
      {companySigners}
      {invoiceLaw}
    </main>
  )
}
