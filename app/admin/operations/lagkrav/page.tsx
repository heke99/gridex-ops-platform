import Link from 'next/link'
import { readFeedback } from './feedback'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import {
  EDIEL_TERMINATION_NOTICE_CHANNEL, GRID_TERMINATION_NOTICE_TASK_TYPE, listTerminationNoticeChannels, type TerminationNoticeChannel,
} from '@/lib/customer-contracts/terminationGridNotice'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatAdminDateTime } from '@/lib/ui/format'
import { ASSIGNED_SUPPLY_INFO_TASK_TYPE } from '@/lib/customer-notifications/assignedSupplyInformation'
import { registerGridTerminationNoticeReceiptAction, sendAssignedSupplyQuarterlyInformationAction } from './actions'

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

const OPEN = ['open', 'in_progress', 'blocked']

const textOf = (metadata: Record<string, unknown> | null, key: string): string | null => {
  const value = metadata?.[key]
  return typeof value === 'string' && value.trim() ? value : null
}

const CHANNEL_TYPE_LABELS: Record<string, string> = { email: 'E-post', portal: 'Portal', other: 'Annan kanal' }

/** Uppgifter utan uppsägningstid skapades av den äldre vägen som ankrade i registreringen. */
const hasTerminationTime = (task: Task) => textOf(task.metadata, 'anchor') === 'UPPSAGNING_GJORD' && !!textOf(task.metadata, 'terminatedAt')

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
  const { data, error } = await db.from('customer_operation_tasks')
    .select('id,customer_id,task_type,status,priority,title,due_at,metadata')
    .eq('company_id', access.companyId)
    .in('task_type', [GRID_TERMINATION_NOTICE_TASK_TYPE, ASSIGNED_SUPPLY_INFO_TASK_TYPE])
    .in('status', OPEN)
    .order('due_at', { ascending: true })
    .limit(200)
  const tasks = (data ?? []) as Task[]
  const terminations = tasks.filter((task) => task.task_type === GRID_TERMINATION_NOTICE_TASK_TYPE)
  const assigned = tasks.filter((task) => task.task_type === ASSIGNED_SUPPLY_INFO_TASK_TYPE)
  // Godkända alternativa kanaler läses bara för nätägare som bolagets egna uppgifter pekar på.
  // Vid läsfel erbjuds bara Ediel; databasen prövar ändå varje kvitto.
  const ownerIds = terminations.filter(hasTerminationTime).map((task) => textOf(task.metadata, 'gridOwnerId')).filter((id): id is string => !!id)
  const channelRead: TerminationNoticeChannel[] | null = canWrite
    ? await listTerminationNoticeChannels(ownerIds).catch(() => null)
    : []
  const channels = channelRead ?? []
  const channelsUnavailable = channelRead === null

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Lagkrav mot kund och nät" subtitle="Leverantörens uppsägningar och kvartalsinformation till kunder med anvisat avtal." />
      {message && (
        <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>
          {message}
        </p>
      )}
      {error && <p role="alert">Uppgifterna kunde inte läsas med aktuell behörighet.</p>}

      <section aria-labelledby="uppsagning" className="space-y-3">
        <h2 id="uppsagning" className="text-lg font-semibold">Kontrollera uppsägningar i uttagspunkter</h2>
        <p className="text-sm">
          Från den 1 januari 2027 ska elleverantören anmäla uppsägningen till den systemansvariga
          samma dag som leverantören säger upp avtalet (12 kap. 12 § elmarknadslagen).
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Utse en ansvarig direkt. Kontrollera vilken juridisk part som sade upp avtalet, anläggningens uttagspunkt och nätägaren.</li>
          <li>Styrk när uppsägningen faktiskt gjordes. Håll isär uppsägningstid, registreringstid och leveransens slutdag.</li>
          <li>Bekräfta rätt systemansvarig och mottagningsväg. <strong>Eskalera genast om mottagaren eller kanalen är oklar.</strong> Vänta inte på nästa körning.</li>
          <li>Spara leveransbeviset med mottagare, tid och använd kanal. Ett internt köbesked räcker inte. Pröva hävning separat.</li>
        </ol>
        <p className="text-sm text-slate-700">
          Fristen räknas från den faktiska uppsägningstiden, inte från registreringen. Ediel är standardkanal. En annan kanal
          godtas för en systemansvarig först när plattformsadministratören uttryckligen har godkänt den för just den nätägaren,
          och godkännandet måste ha gällt vid anmälningstiden. Varje uppgift är eskalerad tills ett kvitto med rätt mottagare är registrerat.
          Systemet skickar ingen anmälan och väljer ingen Z-kod.
        </p>
        {!error && !terminations.length && <p className="text-sm text-slate-600">Inga öppna uppsägningar i det visade urvalet.</p>}
        {terminations.map((task) => {
          const metadata = task.metadata
          const withTime = hasTerminationTime(task)
          const ownerEdielId = textOf(metadata, 'gridOwnerEdielId')
          const escalatedAt = textOf(metadata, 'escalatedAt')
          const ownerId = textOf(metadata, 'gridOwnerId')
          const ownerChannels = ownerId ? channels.filter((channel) => channel.grid_owner_id === ownerId) : []
          return (
          <article key={task.id} className="rounded border border-slate-300 p-4">
            <h3 className="font-medium">Anmäl uppsägningen till systemansvarig{task.priority === 'urgent' ? ' · brådskande' : ''}</h3>
            <dl className="mt-1 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="font-medium">Uppsägning gjord</dt>
              <dd>{withTime ? formatAdminDateTime(textOf(metadata, 'terminatedAt'), 'uppgift saknas') : 'Uppsägningstid saknas (äldre uppgift)'}</dd>
              <dt className="font-medium">Registrerad i systemet</dt>
              <dd>{formatAdminDateTime(textOf(metadata, 'registeredAt'), 'uppgift saknas')}</dd>
              <dt className="font-medium">Frist</dt>
              <dd>{formatAdminDateTime(task.due_at, 'uppgift saknas')}</dd>
              <dt className="font-medium">Systemansvarig</dt>
              <dd>{textOf(metadata, 'gridOwnerName') ?? 'Nätägare saknas'} · Ediel-ID {ownerEdielId ?? 'saknas – komplettera mätpunktens nätägare'}</dd>
              <dt className="font-medium">Mätpunkt</dt>
              <dd>{textOf(metadata, 'meteringPointReference') ?? textOf(metadata, 'meteringPointId') ?? 'saknas'}</dd>
              <dt className="font-medium">Kanalstatus</dt>
              <dd>{textOf(metadata, 'channelStatus') === 'unverified'
                ? `Mottagningsvägen är inte verifierad · eskalerad ${formatAdminDateTime(escalatedAt, 'uppgift saknas')}`
                : 'Okänd · eskalera'}</dd>
            </dl>
            {canWrite && withTime && (
              <p id={`kvitto-${task.id}`} className="mt-2 text-sm text-slate-700">
                Registrera kvittot först när du har kontrollerat leveransbeviset. Formuläret stänger uppgiften utan att skicka någon anmälan.
                Ange den systemansvariga som faktiskt tog emot anmälan. En anmälan efter uppsägningen men före registreringen registreras med sin verkliga tid.
              </p>
            )}
            {canWrite && !withTime && (
              <p className="mt-2 text-sm text-slate-700">Uppgiften saknar uppsägningstid. Registrera leverantörens uppsägning på avtalet och eskalera.</p>
            )}
            {canWrite && withTime ? <form action={registerGridTerminationNoticeReceiptAction} aria-describedby={`kvitto-${task.id}`} className="mt-3 grid gap-3 sm:grid-cols-2">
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
              <label className="text-sm">Mottagare (systemansvarigs Ediel-ID)
                <input required name="recipient_ediel_id" maxLength={35} autoComplete="off" className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <label className="text-sm">Använd kanal
                <select required name="channel" defaultValue={EDIEL_TERMINATION_NOTICE_CHANNEL} aria-describedby={`kanal-${task.id}`} className="mt-1 block w-full rounded border border-slate-400 p-2">
                  <option value={EDIEL_TERMINATION_NOTICE_CHANNEL}>Ediel (standardkanal)</option>
                  {ownerChannels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {`${CHANNEL_TYPE_LABELS[channel.channel_type] ?? 'Annan kanal'}: ${channel.address} (godkänd ${formatAdminDateTime(channel.approved_at, 'tid saknas')})`}
                    </option>
                  ))}
                </select>
                <span id={`kanal-${task.id}`} className="mt-1 block text-xs text-slate-600">
                  {channelsUnavailable
                    ? 'Godkända kanaler kunde inte läsas. Bara Ediel kan väljas just nu.'
                    : ownerChannels.length
                      ? 'Andra kanaler visas bara när de är godkända för den här nätägaren. Ett godkännande efter anmälningstiden godtas inte.'
                      : 'Ingen annan kanal är godkänd för den här nätägaren. Använd Ediel eller eskalera.'}
                </span>
              </label>
              <label className="text-sm sm:col-span-2">Kvittoreferens från systemansvarig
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
            {canWrite ? <form action={sendAssignedSupplyQuarterlyInformationAction} className="mt-3 flex flex-wrap items-end gap-3">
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
    </main>
  )
}
