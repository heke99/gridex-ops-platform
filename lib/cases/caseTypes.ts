/** Ärenden: flikar, typer och raden som sidan och kundkortet visar. Inga serverberoenden. */
export const CASE_TABS = [
  { id: 'atgard', label: 'Behöver åtgärd' },
  { id: 'pagar', label: 'Pågår' },
  { id: 'vantar', label: 'Väntar på svar' },
  { id: 'arkiv', label: 'Arkiv (lösta)' },
] as const
export type CaseTab = (typeof CASE_TABS)[number]['id']

export const CASE_TYPES = [
  { id: 'automatiskt_nej', label: 'Automatiska nej' },
  { id: 'matvarden', label: 'Mätvärden' },
  { id: 'byte', label: 'Leverantörsbyte/inflytt' },
  { id: 'anger', label: 'Ånger' },
  { id: 'anlaggning', label: 'Uppgifter om anläggning' },
  { id: 'faktura', label: 'Faktura' },
  { id: 'kundkontakt', label: 'Kundkontakt' },
  { id: 'ovrigt', label: 'Övrigt' },
] as const
export type CaseType = (typeof CASE_TYPES)[number]['id']

export const isCaseTab = (value: unknown): value is CaseTab => CASE_TABS.some(tab => tab.id === value)
export const isCaseType = (value: unknown): value is CaseType => CASE_TYPES.some(type => type.id === value)
export const caseTypeLabel = (type: CaseType) => CASE_TYPES.find(item => item.id === type)!.label

/** Vem som ska göra nästa steg. */
export type CaseActor = 'Handläggare' | 'Nätägaren' | 'Kunden' | 'Bolagsägaren' | 'Nuvarande leverantör' | 'Systemet' | 'Ingen'

export type CaseFilter = {
  tab: CaseTab
  type: CaseType | null
  search: string
  gridOwnerId: string | null
  from: string | null
  to: string | null
}

export type CaseItem = {
  key: string
  tab: CaseTab
  type: CaseType
  title: string
  /** null bara för ett inkommande meddelande som inte är kopplat till något bolag än. Ses bara av superadmin. */
  companyId: string | null
  companyName: string | null
  customerId: string | null
  customerName: string | null
  customerNumber: string | null
  /** Kunden är arkiverad, men ärendet är inte klart. */
  customerArchived: boolean
  gridOwnerName: string | null
  status: string
  step: string
  /** Varför det blev så, i klartext. */
  reason: string | null
  who: CaseActor
  dueAt: string | null
  invoiceDeadline: { text: string; urgent: boolean } | null
  late: boolean
  updatedAt: string | null
  resolvedAt: string | null
  /** Färdig text: vem som löste ärendet, eller att det inte är sparat. Bara i arkivet. */
  resolvedBy: string | null
  href: string | null
  /** Bara för superadmin. */
  technical: Array<{ label: string; value: string }> | null
}

export type CaseList = {
  items: CaseItem[]
  /** null när antalet inte kunde läsas. */
  counts: Record<CaseTab, number | null>
  page: number
  pages: number
  gridOwners: Array<{ id: string; name: string }>
  /** Namnen på det som inte kunde läsas. Då är listan och antalen inte kompletta. */
  missing: string[]
}
