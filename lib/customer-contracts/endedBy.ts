// C01/C05: vem som avslutar ett avtal ('Avslutat'). Leverantörens avslut kräver att leverantörens
// uppsägning registrerats (omständighet prövad mot klagomål och tvistlösning); kundens uppsägning
// och leverantörsbyte spärras inte men registreras. Databasen håller samma regel
// (20261223810000_contract_terminated_initiator.sql).
export const CONTRACT_ENDED_BY = ['supplier', 'customer', 'switch'] as const
export type ContractEndedBy = (typeof CONTRACT_ENDED_BY)[number]

export const CONTRACT_ENDED_BY_LABELS: Record<ContractEndedBy, string> = {
  supplier: 'Leverantören (vi) säger upp',
  customer: 'Kunden säger upp',
  switch: 'Leverantörsbyte',
}

export const CONTRACT_ENDED_BY_REQUIRED_MESSAGE =
  'Ange vem som avslutar avtalet: leverantören, kunden eller ett leverantörsbyte.'
export const SUPPLIER_END_REQUIRES_TERMINATION_MESSAGE =
  'Leverantörens avslut kräver att uppsägningen först registreras som "Leverantören sade upp uttagsavtalet" med omständighet och dagens prövning av klagomål och tvistlösning.'

export function parseContractEndedBy(value: FormDataEntryValue | null): ContractEndedBy | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return (CONTRACT_ENDED_BY as readonly string[]).includes(text) ? (text as ContractEndedBy) : null
}
