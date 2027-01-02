import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import type { ReactNode } from 'react'
import type { FirstZ03Status } from '@/lib/ediel/production/firstZ03Consent'

type Count = number | string | null | undefined
type Facts = {
  tasks?: string
  switches?: string
  auto: Count
  lateReceipts: Count
  lateTasks: Count
  refusals: Count
  refusalDay: string
  showRefusals: boolean
  showMessages: boolean
  first: FirstZ03Status | null | undefined
  mail: { assigned: boolean; waiting: number | null } | null | undefined
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="mb-3 text-lg font-semibold text-slate-950">{title}</h2>
    <ul className="space-y-3 text-sm text-slate-800">{children}</ul>
  </section>
}

function Row({ href, children }: { href?: string; children: ReactNode }) {
  return <li>{href ? <Link className="font-medium text-emerald-900 underline underline-offset-4" href={href}>{children}</Link> : children}</li>
}

const count = (n: Count) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : adminProblem('GX-OWNERDASHBOARD-D0', 'kunde inte läsas')

export default function OwnerDashboard(f: Facts) {
  const first = f.first
  const showFirst = first === null || (first?.bindingId && !first.pending && !first.allowed)
  const showMail = f.mail === null || f.mail?.assigned
  return <div className="space-y-4">
    <h1 className="sr-only">Bolagets översikt</h1>
    <Group title="Det här gör systemet">
      {f.showMessages && <Row href={f.tasks}>Bevakar kvittenser från nätägare. Väntande inklusive försenade ({count(f.auto)})</Row>}
      {f.showRefusals && <Row href={`/admin/arenden?flik=arkiv&typ=automatiskt_nej&fran=${f.refusalDay}&till=${f.refusalDay}`}>Automatiska nej i dag ({count(f.refusals)})</Row>}
      {first?.pending && <Row href={f.switches}>Inväntar besked om den första anmälan.</Row>}
      {first?.choice && <Row href={f.switches}>{first.choice.enabled ? 'Automatiska anmälningar är på. Varje avtal kontrolleras först.' : 'Automatiska anmälningar är av. En handläggare behöver anmäla byten.'}</Row>}
      {!f.showMessages && !f.showRefusals && !first?.choice && !first?.pending && <Row>Inga automatiska steg är synliga med din behörighet.</Row>}
    </Group>
    <Group title="Det här kräver dig">
      {showFirst && <Row href={first?.choice ? `${f.switches}#forsta-anmalan` : f.switches}>{first ? 'Välj kund och godkänn första anmälan före underskrift.' : 'Första anmälan kunde inte kontrolleras.'}</Row>}
      {showMail && <Row href={f.mail?.waiting ? `${f.switches}#forsta-mejlet` : undefined}>Stoppade mejl att granska ({count(f.mail?.waiting)})</Row>}
      {!showFirst && !showMail && <Row>{f.switches && first !== undefined ? 'Inget beslut om första anmälan visas för dig.' : 'Ägarbeslut kan inte visas med din behörighet.'}</Row>}
    </Group>
    <Group title="Försenat">
      {f.tasks && <Row href="/admin/operations/tasks">Uppgifter som passerat sin tidsfrist ({count(f.lateTasks)})</Row>}
      {f.showMessages && <Row href={f.tasks}>Försenade kvittenser ({count(f.lateReceipts)})</Row>}
      {!f.tasks && !f.showMessages && <Row>Inga tidsfrister är synliga med din behörighet.</Row>}
    </Group>
  </div>
}
