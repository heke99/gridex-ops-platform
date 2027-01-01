'use client'

import Link from 'next/link'
import { ReceiptTermsPreview } from './ReceiptTermsPreview'
import { useActionState, useState, type ChangeEvent } from 'react'
import type { CompanyActionState } from './actions'

export default function CompanyCreateForm({ owners, createAction, provisionKey }: {
  provisionKey: string
  owners: { id: string; name: string; org: string }[]
  createAction: (data: FormData) => Promise<CompanyActionState>
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [industry, setIndustry] = useState('electricity_supplier')
  const [ownerId, setOwnerId] = useState('')
  const owner = owners.find(item => item.id === ownerId)
  const [result, submit, pending] = useActionState(
    (_: CompanyActionState, data: FormData) => createAction(data),
    { ok: false, message: '' },
  )
  const field = (name: string) => ({
    name, value: values[name] ?? '',
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value
      setValues(previous => ({ ...previous, [name]: value }))
    },
  })

  return (
    <form action={submit} className="mt-5 space-y-4" aria-busy={pending}>
      <input type="hidden" name="provision_key" value={provisionKey} />
      <label className="grid gap-2 text-sm">
        <span className="font-medium text-slate-700">Bolagets roll</span>
        <select name="industry" required disabled={pending} value={industry} onChange={event => setIndustry(event.target.value)}
          className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3">
          <option value="electricity_supplier">Elhandlare</option>
          <option value="energy_service_company">Energitjänsteföretag</option>
        </select>
      </label>
      <div className="grid gap-2 text-sm">
        <label htmlFor="legal-company" className="font-medium text-slate-700">Juridiskt bolag</label>
        <select id="legal-company" name="legal_company_id" disabled={pending} value={ownerId} onChange={event => setOwnerId(event.target.value)}
          className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3">
          <option value="">Nytt bolag med eget organisationsnummer</option>
          {owners.map(item => (
            <option key={item.id} value={item.id}>Separat arbetsyta för {item.name} · {item.org}</option>
          ))}
        </select>
      </div>
      {owner && (
        <p className="text-sm text-slate-700">
          Arbetsytan får egna kunder och användare. Inga uppgifter flyttas från{' '}
          <Link className="underline" href={`/admin/companies/${owner.id}`}>{owner.name}</Link>.
        </p>
      )}
      <label className="grid gap-2 text-sm">
        <span className="font-medium text-slate-700">{owner ? 'Arbetsytans namn' : 'Bolagsnamn'}</span>
        <input {...field('name')} required className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3" placeholder="Ex. Exempel Energi AB" />
      </label>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-2 text-sm">
          <span className="font-medium text-slate-700">Organisationsnummer</span>
          <input {...field('org_number')} readOnly={!!owner} value={owner?.org ?? values.org_number ?? ''} className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3" />
        </label>
        <label className="grid gap-2 text-sm">
          <span className="font-medium text-slate-700">Kortnamn</span>
          <input {...field('slug')} className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3" placeholder="Skapas automatiskt" />
        </label>
      </div>

      <label className="grid gap-2 text-sm">
        <span className="font-medium text-slate-700">Kundnummerprefix</span>
        <input {...field('customer_number_prefix')} className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3 uppercase" placeholder="Ex. DX, GDX eller NIB" />
        <span className="text-xs leading-5 text-slate-500">Kundnumret, till exempel DX-100001, ingår i avtalsnumret som får ha högst 35 tecken. Lämna tomt för ett prefix från bolagets namn.</span>
      </label>

      <label className="grid gap-2 text-sm">
        <span className="font-medium text-slate-700">Kontaktperson</span>
        <input {...field('primary_contact_name')} className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3" />
      </label>

      <label className="grid gap-2 text-sm">
        <span className="font-medium text-slate-700">Kontakt e-post</span>
        <input {...field('primary_contact_email')} type="email" className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3" />
      </label>

      <div className="grid gap-4 md:grid-cols-2">
        <input {...field('phone')} className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3 text-sm" placeholder="Telefon" />
        <input {...field('website')} className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3 text-sm" placeholder="Webbplats" />
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <h3 className="text-sm font-semibold text-slate-900">Första bolagsansvarig</h3>
        <div className="mt-4 grid gap-3">
          <input {...field('admin_name')} className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3 text-sm" placeholder="Namn" />
          <input {...field('admin_email')} type="email" className="min-w-0 rounded-2xl border border-slate-300 px-4 py-3 text-sm" placeholder="namn@bolag.se" />
          <p className="text-xs leading-5 text-slate-600">Administratören anger aldrig användarens lösenord. Åtkomst aktiveras först efter verifiering via länken.</p>
        </div>
      </div>

      {!owner && <ReceiptTermsPreview name={values.name ?? ''} />}
      {result.message && <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-900">{result.message}</p>}
      <button disabled={pending} className="w-full rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800">
        {pending ? 'Skapar…' : owner ? 'Skapa separat arbetsyta' : 'Skapa bolag'}
      </button>
    </form>
  )
}
