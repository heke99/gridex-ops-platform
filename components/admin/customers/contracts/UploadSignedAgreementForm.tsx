'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import {
  uploadSignedAgreementForContractAction,
  type UploadSignedAgreementState,
} from '@/app/admin/customers/[id]/contracts/[contractId]/signed-upload-actions'
import { STAFF_DYNAMIC_PRICE_CONSENT_LABEL } from '@/components/admin/customers/DynamicPriceConsentField'
import AgreementPowerOfAttorneyFields from '@/components/admin/customers/AgreementPowerOfAttorneyFields'
import SalesChannelFields from '@/components/admin/customers/SalesChannelFields'
import type { SalesChannelCustomerKind } from '@/lib/customer-contracts/salesChannel'
import { SIGNED_AGREEMENT_ACCEPT } from '@/lib/customer-contracts/signingMethod'

// Plan §11 (phase 1): "Registrera signerat avtal" for an existing unsigned
// contract on the customer card. The server checks the contract, the PDF, the
// date and the consent again; this form only collects them. It stays mounted
// after a successful upload (the contract then leaves the list), so the outcome
// and the customer copy status remain visible.

export type UnsignedContractOption = {
  id: string
  label: string
  /** The contract needs the staff confirmation of the quarter-hour price consent. */
  consentRequired: boolean
  /** No facility id and no fullmakt that lets the company fetch it: the upload is refused. */
  facilityMissing: boolean
}

const initialState: UploadSignedAgreementState = { status: 'idle' }

const inputClass = 'min-w-0 w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm'

export default function UploadSignedAgreementForm({
  customerId,
  contracts,
  today,
  customerKind,
}: {
  customerId: string
  contracts: UnsignedContractOption[]
  today: string
  customerKind: SalesChannelCustomerKind | null
}) {
  const [state, formAction, pending] = useActionState(uploadSignedAgreementForContractAction, initialState)
  const [chosenId, setSelectedId] = useState('')
  // A contract that left the list (now signed) is never kept selected.
  const selectedId = contracts.some((contract) => contract.id === chosenId)
    ? chosenId
    : contracts.length === 1 ? contracts[0].id : ''
  const selected = contracts.find((contract) => contract.id === selectedId) ?? null
  const fieldError = (name: string) => (state.status === 'refused' && state.field === name ? state.message : null)

  return (
    <div className="grid gap-3">
      {contracts.length === 0 ? (
        <p className="text-sm text-slate-700">Kunden har inget osignerat avtal att registrera ett signerat avtal på.</p>
      ) : (
        <form action={formAction} className="grid gap-3 md:grid-cols-2">
          <input type="hidden" name="customer_id" value={customerId} />
          <label className="grid gap-1 text-sm md:col-span-2">
            <span className="text-slate-700">Avtal</span>
            <select
              name="customer_contract_id"
              required
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              className={inputClass}
            >
              {contracts.length > 1 ? <option value="">Välj avtal</option> : null}
              {contracts.map((contract) => (
                <option key={contract.id} value={contract.id}>{contract.label}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-slate-700">Signerat avtal (PDF, max 10 MB)</span>
            <input
              type="file"
              name="signed_agreement_file"
              accept={SIGNED_AGREEMENT_ACCEPT}
              required
              aria-invalid={fieldError('signed_agreement_file') ? true : undefined}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-slate-700">Signeringsdatum</span>
            <input
              type="date"
              name="signed_date"
              defaultValue={today}
              max={today}
              required
              aria-invalid={fieldError('signed_date') ? true : undefined}
              className={inputClass}
            />
          </label>
          <SalesChannelFields key={selectedId} mode="uploaded_agreement" customerKind={customerKind}
            errorField={state.status === 'refused' ? state.field : null} />
          <AgreementPowerOfAttorneyFields key={`poa-${selectedId}`} errorField={state.status === 'refused' ? state.field : null} />
          {selected?.facilityMissing ? (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 md:col-span-2">
              Anläggnings-ID saknas på avtalets anläggning. Fyll i det, kryssa i fullmakten att hämta uppgifter om kunden har skrivit under den i avtalet, eller ladda upp kundens signerade fullmakt under Dokument, innan du registrerar avtalet. Med fullmakten kan uppgiften hämtas från nätägaren.
            </p>
          ) : null}
          {selected?.consentRequired ? (
            <label className="flex items-start gap-2 text-sm md:col-span-2">
              <input type="checkbox" name="dynamic_price_consent" value="yes" className="mt-1 size-4 shrink-0" />
              <span className="text-slate-700">{STAFF_DYNAMIC_PRICE_CONSENT_LABEL}</span>
            </label>
          ) : null}
          <p className="text-xs text-slate-600 md:col-span-2">
            Avtalet registreras som signerat med det angivna datumet. PDF-filen sparas i kundens dokumentarkiv med kontrollsumma, och en kopia skickas till kundens e-post. Utfallet visas här när du har registrerat.
          </p>
          <button
            type="submit"
            disabled={pending}
            aria-disabled={pending}
            className="w-fit rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60"
          >
            {pending ? 'Registrerar …' : 'Registrera signerat avtal'}
          </button>
        </form>
      )}
      {state.status !== 'idle' ? (
        <p
          role={state.status === 'refused' ? 'alert' : 'status'}
          aria-live="polite"
          className={`rounded-xl border px-3 py-2 text-sm ${state.status === 'refused'
            ? 'border-red-200 bg-red-50 text-red-800'
            : state.copy === 'queued' || state.copy === 'duplicate'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-amber-200 bg-amber-50 text-amber-900'}`}
        >
          {state.message}
        </p>
      ) : null}
      {state.status === 'imported' && state.poaWarning ? (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-950">
          <p>{state.poaWarning.message}</p>
          <Link href={state.poaWarning.href} className="mt-3 inline-block rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800">
            Skicka fullmaktslänk
          </Link>
        </div>
      ) : null}
    </div>
  )
}
