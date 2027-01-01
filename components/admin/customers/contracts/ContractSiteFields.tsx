'use client'

import { useState } from 'react'
import { siteFromSelectedPoint } from '@/lib/customers/siteFromSelectedPoint'

type SiteOption = { id: string; label: string }
export type MeteringPointOption = SiteOption & { siteId: string | null; confirmedSiteId?: string | null }

export default function ContractSiteFields({ sites, meteringPoints, className }: {
  sites: SiteOption[]
  meteringPoints: MeteringPointOption[]
  className: string
}) {
  const [chosenSite, setChosenSite] = useState(sites.length === 1 ? sites[0].id : '')
  const [pointId, setPointId] = useState('')
  const points = chosenSite ? meteringPoints.filter(point => point.siteId === chosenSite) : meteringPoints
  const siteId = chosenSite || siteFromSelectedPoint(pointId, points, sites)

  return <>
    <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
      <span className="text-slate-700">Anläggning</span>
      <select name="site_id" className={className} value={siteId} onChange={event => {
        setChosenSite(event.target.value)
        setPointId('')
      }}>
        <option value="">Välj anläggning före signering</option>
        {sites.map(site => <option key={site.id} value={site.id}>{site.label}</option>)}
      </select>
    </label>
    <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
      <span className="text-slate-700">Mätpunkt</span>
      <select name="metering_point_id" className={className} value={pointId}
        onChange={event => setPointId(event.target.value)}>
        <option value="">Ingen specifik mätpunkt</option>
        {points.map(point => <option key={point.id} value={point.id}>{point.label}</option>)}
      </select>
    </label>
  </>
}
