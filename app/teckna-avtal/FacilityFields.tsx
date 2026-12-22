'use client'

import { useState } from 'react'
import { facilityIdFromInput, facilityIdInputIssue, type FacilityIdLabel } from '@/lib/identity/gsrn'

const input = 'mt-2 h-11 w-full rounded-2xl border border-slate-300 px-4 text-sm'

/**
 * Where the electricity is used. The ids and the price area are never required: without them the
 * address is enough. An id with a wrong check digit is told before the form is sent, so nothing the
 * customer has filled in is lost; the server checks again.
 */
export default function FacilityFields() {
  const [ids, setIds] = useState({ facility_id: '', meter_point_id: '' })
  const idKnown = Boolean(ids.facility_id.trim() || ids.meter_point_id.trim())
  const idField = (name: keyof typeof ids, label: FacilityIdLabel) => {
    const issue = facilityIdInputIssue(facilityIdFromInput(ids[name]), label)
    return (
      <label className="text-sm font-medium text-slate-700">{label} (om du har det)
        <input name={name} value={ids[name]} className={input}
          ref={(element) => { element?.setCustomValidity(issue ?? '') }}
          onChange={(event) => setIds({ ...ids, [name]: event.target.value })} />
      </label>
    )
  }
  const address = (name: string, label: string, className = '') => (
    <label className={`text-sm font-medium text-slate-700 ${className}`}>{label}
      <input name={name} required={!idKnown} className={input} />
    </label>
  )
  return (
    <>
      {idField('facility_id', 'Anläggnings-ID')}
      {idField('meter_point_id', 'Mätpunkts-ID')}
      <p className="text-sm leading-6 text-slate-600 md:col-span-2">
        Har du inte numren räcker det med adressen. Bolaget kan då fråga nätägaren om dem, med din fullmakt.
      </p>
      <label className="text-sm font-medium text-slate-700">Elområde (om du vet det)
        <select name="price_area_code" className="mt-2 h-11 w-full rounded-2xl border border-slate-300 bg-white px-4 text-sm">
          <option value="">Vet ej</option>
          <option value="SE1">SE1</option>
          <option value="SE2">SE2</option>
          <option value="SE3">SE3</option>
          <option value="SE4">SE4</option>
        </select>
      </label>
      {address('street', 'Adress', 'md:col-span-2')}
      {address('postal_code', 'Postnummer')}
      {address('city', 'Ort')}
    </>
  )
}
