/**
 * Plan 20261219 avtalsmallar §11 seam: the facility values in the staff send form, prefilled
 * from the site (ContractTemplateStaffView.facility). Rendered inside the send form of
 * app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx when the contract has a
 * published template; sendContractSignatureLinkAction reads them with
 * parseContractSendFacilityForm and prints them in the frozen contract document.
 */
import {
  CONTRACT_SEND_FACILITY_FORM_FIELDS,
  CONTRACT_SEND_FACILITY_LABELS,
  type ContractSendFacilityField,
  type ContractSendFacilityValues,
} from '@/lib/customer-contracts/contractSendFacility'

const INPUT = 'rounded-2xl border border-slate-300 px-4 py-2 text-sm'

const FIELDS: ReadonlyArray<{ field: ContractSendFacilityField; required: boolean; autoComplete?: string; placeholder?: string }> = [
  { field: 'street', required: true, autoComplete: 'off' },
  { field: 'postalCode', required: true, autoComplete: 'off', placeholder: '123 45' },
  { field: 'city', required: true, autoComplete: 'off' },
  { field: 'facilityId', required: false, autoComplete: 'off' },
  { field: 'gridAreaId', required: false, autoComplete: 'off', placeholder: 'STH' },
  { field: 'priceArea', required: false, autoComplete: 'off', placeholder: 'SE3' },
]

function valueOf(values: ContractSendFacilityValues, field: ContractSendFacilityField): string {
  switch (field) {
    case 'street': return values.address.street ?? ''
    case 'postalCode': return values.address.postalCode ?? ''
    case 'city': return values.address.city ?? ''
    default: return values[field] ?? ''
  }
}

export function ContractSendFacilityFields({ facility }: { facility: ContractSendFacilityValues }) {
  return (
    <fieldset className="grid gap-3 rounded-2xl border border-slate-200 p-4 sm:grid-cols-3">
      <legend className="px-1 text-sm font-semibold text-slate-700">Anläggningen i avtalet</legend>
      <p className="text-xs text-slate-600 sm:col-span-3">
        Gatuadress, postnummer och ort krävs för att hitta rätt nätägare. Anläggnings-ID, områdes-ID och elområde är
        frivilliga; saknas de står det i avtalet att uppgiften hämtas från nätägaren med stöd av fullmakten. Ett tomt fält
        behåller anläggningens sparade uppgift.
      </p>
      {FIELDS.map(({ field, required, autoComplete, placeholder }) => (
        <label key={field} className="grid gap-1 text-sm">
          <span className="font-medium text-slate-700">
            {CONTRACT_SEND_FACILITY_LABELS[field]}{required ? '' : ' (frivilligt)'}
          </span>
          <input
            name={CONTRACT_SEND_FACILITY_FORM_FIELDS[field]}
            defaultValue={valueOf(facility, field)}
            required={required && !valueOf(facility, field)}
            autoComplete={autoComplete}
            placeholder={placeholder}
            maxLength={200}
            className={INPUT}
          />
        </label>
      ))}
    </fieldset>
  )
}
