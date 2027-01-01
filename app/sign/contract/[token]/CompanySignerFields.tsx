import { COMPANY_SIGNER_STATEMENT } from '@/lib/customer-contracts/organizationSigning'

/** Den som skriver under för ett företag eller en förening. Uppgifterna sparas med fullmakten. */
export default function CompanySignerFields({ required }: { required: boolean }) {
  return (
    <fieldset className="mb-5 space-y-3 text-sm leading-6">
      <legend className="font-semibold">Du som skriver under för företaget</legend>
      {required ? null : <p>Fyll i det här om du också lämnar fullmakten nedan.</p>}
      <label className="block">Ditt namn
        <input type="text" name="company_signer_name" autoComplete="name" required={required} minLength={3} maxLength={200} className="mt-1 block w-full rounded border bg-white p-2 text-slate-950" />
      </label>
      <label className="block">Din roll i företaget, till exempel vd eller firmatecknare
        <input type="text" name="company_signer_role" autoComplete="organization-title" required={required} minLength={2} maxLength={100} className="mt-1 block w-full rounded border bg-white p-2 text-slate-950" />
      </label>
      <label className="flex items-start gap-3">
        <input type="checkbox" name="company_signer_confirmed" value="yes" required={required} className="mt-1 size-4 shrink-0" />
        <span>{COMPANY_SIGNER_STATEMENT}.</span>
      </label>
    </fieldset>
  )
}
