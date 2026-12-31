'use client'

import { useId, useState, useTransition } from 'react'
import { searchCustomerPointsAction } from '@/app/admin/customer-point-search'
import type { CustomerPointOption, PickMode } from '@/lib/customers/pointSearch'

type Field = 'customerId' | 'siteId' | 'meteringPointId' | 'gridOwnerId'
const LABELS: Record<PickMode, string> = { customer: 'Sök kund', customer_or_point: 'Sök kund eller anläggning', point: 'Sök anläggning' }

export type PickRequest = { id: string; customerId: string; siteId: string | null; meteringPointId: string | null; label: string }

/** Bara begäran som hör till vald kund och anläggning. */
export function requestsFor(option: Pick<CustomerPointOption, 'customerId' | 'siteId' | 'meteringPointId'>, requests: PickRequest[]): PickRequest[] {
  return requests.filter((item) => item.customerId === option.customerId
    && (!item.siteId || !option.siteId || item.siteId === option.siteId)
    && (!item.meteringPointId || !option.meteringPointId || item.meteringPointId === option.meteringPointId))
}

/** Sök och välj. Formuläret får de id som behövs i dolda fält. */
export default function CustomerPointPicker({ mode, fields, requests }: {
  mode: PickMode
  fields: Partial<Record<Field, string>>
  /** Begäran som posten kan kopplas till. Bara den valda kundens begäran går att välja. */
  requests?: { name: string; label: string; options: PickRequest[] }
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<CustomerPointOption[]>([])
  const [message, setMessage] = useState('')
  const [selected, setSelected] = useState('')
  const [pending, start] = useTransition()
  const option = options.find((item) => item.key === selected)

  const matching = option ? requestsFor(option, requests?.options ?? []) : []

  const search = () => start(async () => {
    setSelected('')
    const result = await searchCustomerPointsAction(query, mode)
      .catch(() => ({ options: [], message: 'Sökningen kunde inte göras. Försök igen.' }))
    setOptions(result.options)
    setMessage(result.message)
  })

  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor={`${id}-query`} className="text-sm font-semibold text-slate-800">{LABELS[mode]}</label>
      <div className="flex min-w-0 gap-2">
        <input
          id={`${id}-query`} type="search" value={query} maxLength={120} autoComplete="off"
          placeholder={mode === 'customer' ? 'Namn eller kundnummer' : 'Namn, kundnummer eller anläggnings-id'}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); search() } }}
          className="h-11 w-full min-w-0 rounded-2xl border border-slate-300 px-4 text-sm"
        />
        <button type="button" onClick={search} disabled={pending} className="rounded-2xl border border-slate-300 px-4 text-sm font-semibold text-slate-800 disabled:opacity-50">
          {pending ? 'Söker' : 'Sök'}
        </button>
      </div>
      <select
        aria-label={mode === 'customer' ? 'Vald kund' : 'Vald anläggning'} aria-describedby={`${id}-message`} required value={selected}
        onChange={(event) => setSelected(event.target.value)}
        className="h-11 w-full min-w-0 rounded-2xl border border-slate-300 bg-white px-4 text-sm"
      >
        <option value="">{options.length ? 'Välj i listan' : 'Sök först'}</option>
        {options.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
      </select>
      <p id={`${id}-message`} role="status" className="text-sm text-slate-600">{message}</p>
      {requests && option ? (
        <label className="grid gap-1 text-sm font-semibold text-slate-800">
          {requests.label}
          <select key={option.key} name={requests.name} defaultValue="" className="h-11 w-full min-w-0 rounded-2xl border border-slate-300 bg-white px-4 text-sm font-normal">
            <option value="">{matching.length ? 'Ingen begäran' : 'Ingen begäran finns för anläggningen'}</option>
            {matching.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
      ) : null}
      {(Object.entries(fields) as Array<[Field, string]>).map(([field, name]) => (
        <input key={name} type="hidden" name={name} value={option?.[field] ?? ''} />
      ))}
    </div>
  )
}
