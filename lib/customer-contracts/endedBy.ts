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

// NY.68: utan godkänt aktörstest väntar bolagets egna avslut. Kundens avslut och ett byte går som vanligt.
export const COMPANY_ENDING_WAITS_MESSAGE =
  'Bolagets aktörstest är inte godkänt, så bolaget kan inte avsluta avtalet nu. Registrera "Leverantören sade upp uttagsavtalet" på avtalet. Då sparas begäran och du får en uppgift när uppsägningen kan göras.'
export const ENDED_BY_NEEDED_MESSAGE =
  'Ange vem som avslutar avtalet. Bolagets aktörstest är inte godkänt, så bara kundens eget avslut eller ett leverantörsbyte kan registreras nu.'
export const COMPANY_DECISION_WAITS_MESSAGE =
  'Beslutet är inte registrerat. Bolagets aktörstest är inte godkänt, så bolaget kan inte avsluta ett tecknat avtal nu. Har kunden ångrat sig registrerar du ånger. Säger kunden upp eller byter leverantör registrerar du det på avtalet. Vill bolaget säga upp registrerar du "Leverantören sade upp uttagsavtalet" på avtalet, så sparas begäran.'

export function parseContractEndedBy(value: FormDataEntryValue | null): ContractEndedBy | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return (CONTRACT_ENDED_BY as readonly string[]).includes(text) ? (text as ContractEndedBy) : null
}
