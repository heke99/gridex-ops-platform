'use client'

import { useActionState, useState } from 'react'
import { saveOperationsContact } from './saveOperationsContact'

type Props = {
  companyId: string
  contacts: { id: string, email: string, canWrite: boolean }[]
  selected: string | null
}

export function OperationsContactForm({ companyId, contacts, selected }: Props) {
  const [id, setId] = useState(selected ?? '')
  const [result, action, pending] = useActionState(saveOperationsContact.bind(null, companyId), null)
  const contact = contacts.find(item => item.id === id)
  return <form className="space-y-3" action={action}>
    <label className="block">Aktiv användare i bolaget
      <select className="mt-1 block max-w-full rounded border border-slate-400 px-3 py-2" required name="contact_id"
        value={contact?.id ?? ''} onChange={event => setId(event.target.value)} disabled={pending}>
        <option value="">Välj driftkontakt</option>
        {contacts.map(person => <option key={person.id} value={person.id}>
          {person.email}{person.canWrite ? '' : ' (saknar communication.write)'}
        </option>)}
      </select>
    </label>
    {contact && !contact.canWrite && <p role="alert">Personen kan inte tilldelas ärenden som kräver communication.write.</p>}
    <button className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-60" disabled={pending}>
      {pending ? 'Sparar…' : 'Spara driftkontakt'}
    </button>
    {result && <p role={result.ok ? 'status' : 'alert'}>{result.message}</p>}
  </form>
}
