'use client'
import { adminProblem } from '@/lib/admin/adminProblem'

import { useEffect, useRef, useState } from 'react'
import { formatAdminDate, formatAdminDateTime } from '@/lib/ui/format'
import { listArchiveAction, readArchiveAction } from './actions'
import type { ArchiveList, ArchiveRead, Reply } from './archiveReads'

const reasons:Record<string,string> = {
  consent_revoked:'Kunden har återkallat sitt medgivande',
  consent_revoked_other_assignment:'Medgivandet för ett annat uppdrag har återkallats',
  own_termination:'Bolaget har avslutat tillståndet', service_ended:'Uppdraget har upphört',
  time_limit_reached:'Tidsgränsen har nåtts', z15v:'Nätföretaget har meddelat att tillståndet upphört',
  permission_inactive:'Tillståndet är inte aktivt', no_current_grant:'Giltigt medgivande saknas',
  scope_missing:'Tillståndets omfattning kan inte fastställas',
}
const direction = {consumption:'Uttag', production:'Inmatning', net_consumption:'Nettouttag', net_production:'Nettoinmatning'}
const revision = {current:'Aktuell', replaced:'Ersatt', superseded:'Tidigare version', void:'Makulerad'}
const field = 'mt-1 block w-full rounded border border-slate-400 bg-white p-2 text-slate-900'
const button = 'rounded border border-slate-400 px-3 py-2 text-sm disabled:opacity-50'
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Europe/Stockholm', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', second:'2-digit', timeZoneName:'shortOffset',
})

export function ArchiveResult({data}:{data:ArchiveRead}) {
  return (
    <section className="space-y-2" aria-labelledby="archive-result">
      <h2 id="archive-result" className="text-lg font-semibold">Anläggning {data.facilityId}</h2>
      <p>Tillstånd {data.permissionId} · {data.from} till och med {data.to}</p>
      <p>Tidigaste dag för radering för perioden är {formatAdminDate(data.earliestErasureDay,'okänd')}. Inga värden raderas här.</p>
      {!data.rows.length ? <p>Inga låsta mätvärden hittades för perioden.</p> :
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full text-left text-sm">
            <caption className="pb-2 text-left">{data.rows.length} mätvärden i svensk tid. Tidsförskjutningen visas för att skilja timmarna vid byte till vintertid.</caption>
            <thead className="sticky top-0 bg-slate-100"><tr>
              {['Från','Till','Riktning','Energi (kWh)','Version'].map(name => <th className="p-2" key={name} scope="col">{name}</th>)}
            </tr></thead>
            <tbody>{data.rows.map((row,index) =>
              <tr key={index} className="border-b">
                <td className="whitespace-nowrap p-2">{clock.format(new Date(row.start))}</td>
                <td className="whitespace-nowrap p-2">{clock.format(new Date(row.end))}</td>
                <td className="p-2">{direction[row.direction]}</td>
                <td className="p-2 tabular-nums">{row.kwh.replace('.',',')}</td>
                <td className="p-2">{revision[row.revisionStatus]}</td>
              </tr>)}</tbody>
          </table>
        </div>}
    </section>
  )
}

export function ArchiveWorkspace({companyId,userId,initial}:{companyId:string; userId:string; initial:ArchiveList}) {
  const [list,setList] = useState(initial)
  const [later,setLater] = useState(false)
  const [result,setResult] = useState<ArchiveRead|null>(null)
  const [error,setError] = useState('')
  const [pending,setPending] = useState(false)
  const counter = useRef(0)

  useEffect(() => {
    const clear = () => { counter.current++; setResult(null); setPending(false) }
    window.addEventListener('pagehide',clear)
    return () => { window.removeEventListener('pagehide',clear) }
  }, [])

  // Bara det aktuella svaret finns i komponentens minne. Inget tidigare svar skickas med nästa anrop.
  async function load<T>(get:()=>Promise<Reply<T>>, apply:(data:T)=>void) {
    const current = ++counter.current
    setResult(null)
    setError('')
    setPending(true)
    try {
      const response = await get()
      if (current !== counter.current) return
      if (response.ok) apply(response.data)
      else setError(response.error)
    } catch {
      if (current === counter.current) setError(adminProblem('GX-EDIEL-D99', 'Arkivet kunde inte läsas. Försök igen.'))
    } finally {
      if (current === counter.current) setPending(false)
    }
  }

  function show(after:string|null) {
    return load(() => listArchiveAction(companyId,userId,after), page => { setList(page); setLater(after !== null) })
  }

  return (
    <section className="space-y-4 text-sm">
      {!list.items.length ? <p>Inga låsta tillstånd att visa.</p> :
        <form key={list.items[0].siteId} action={form => load(() => readArchiveAction(form), setResult)} autoComplete="off">
          <input type="hidden" name="companyId" value={companyId}/>
          <input type="hidden" name="userId" value={userId}/>
          <fieldset disabled={pending} className="space-y-3">
            <legend className="text-lg font-semibold">Välj tillstånd och anläggning</legend>
            <div className="max-h-80 overflow-auto">
              {list.items.map(item => (
                <label key={item.siteId} className="flex items-start gap-3 border-b p-3 hover:bg-slate-50">
                  <input type="radio" name="target" value={item.siteId+':'+item.permissionId} required className="mt-1"/>
                  <span className="break-all">
                    <strong>{item.facilityId}</strong> · Tillstånd {item.permissionId}
                    <span className="block break-normal">Sluttid {formatAdminDateTime(item.endAt,'saknas')} · Låst {formatAdminDateTime(item.lockedFrom)} · {reasons[item.reason] ?? 'Orsaken är okänd'}</span>
                  </span>
                </label>))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Från och med<input type="date" name="from" required className={field}/></label>
              <label>Till och med<input type="date" name="to" required className={field}/></label>
              <label className="sm:col-span-2">Hänvisning till dokumenterad grund för läsningen
                <input type="text" name="basis" maxLength={240} required className={field} aria-describedby="archive-help"/>
              </label>
            </div>
            <p id="archive-help">Ange en ärendereferens med minst en bokstav. Utelämna personuppgifter och mätvärden. Varje läsning loggas med grunden, anläggningen, perioden och antalet värden.</p>
            <button type="submit" className="rounded bg-emerald-800 px-4 py-2 text-white">Läs mätvärden</button>
          </fieldset>
        </form>}
      <div className="flex flex-wrap gap-3">
        {later && <button className={button} disabled={pending} onClick={() => show(null)}>Första sidan</button>}
        {list.nextSiteId && <button className={button} disabled={pending} onClick={() => show(list.nextSiteId)}>Nästa sida</button>}
        {result && <button className={button} onClick={() => setResult(null)}>Dölj mätvärden</button>}
      </div>
      {pending && <p role="status">Läser arkivet…</p>}
      {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
      {result && <ArchiveResult data={result}/>}
    </section>
  )
}
