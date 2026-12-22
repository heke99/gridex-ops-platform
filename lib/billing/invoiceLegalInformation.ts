import { disclosureYearMatches } from '@/lib/customer-legal/disclosureYear'

/**
 * FK-07 / N18: the information an electricity invoice must carry. Pure: the caller reads the company, the
 * contract, the facility and the energy mix; this module selects the rulebook by invoice date, returns the
 * printed facts and texts, and names everything that is missing together with where it is filled in.
 * Nothing is invented: a missing fact is reported, never replaced by a guess.
 *
 * - until 2026-12-31: ellagen 9 kap. and förordning (2023:242) 9, 10 and 16 §§
 * - from  2027-01-01: elmarknadslagen (2026:1281) 12 kap. and förordning (2026:1522) 12, 13 and 19 §§
 * - EIFS 2024:2 3 kap. and EIFS 2025:4 2 kap. are applied under both.
 *
 * The ordinances let points 8–16 (7–15 from 2027) be given on a website when the invoice clearly refers to the
 * page; that page is /fakturainformation/[bolag].
 */
export const INVOICE_LEGAL_INFORMATION_SCHEMA = 'gridex_invoice_legal_information_v1'
export const ELECTRICITY_MARKET_ACT_EFFECTIVE = '2027-01-01'
/** EIFS 2024:2 3 kap. 3 §: Elpriskollen is shown to consumers and to users below this yearly use. */
export const PRICE_COMPARISON_MAX_KWH = 100_000

export const ADMIN_INVOICE_INFORMATION_PATH = '/admin/billing/invoice-information'
const COMPANY_SETTINGS_PATH = '/admin/company-settings'

export type InvoiceRegulationId = 'ellagen_2023_242' | 'elmarknadslagen_2026_1522'

export function invoiceRegulation(invoiceDate: string): { id: InvoiceRegulationId; assignedContractOnInvoice: boolean } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) throw new Error('Fakturadatum saknas eller är ogiltigt.')
  return invoiceDate < ELECTRICITY_MARKET_ACT_EFFECTIVE
    ? { id: 'ellagen_2023_242', assignedContractOnInvoice: true }
    : { id: 'elmarknadslagen_2026_1522', assignedContractOnInvoice: false }
}

export type CompanyEnergyMix = {
  year: number
  /** The company sold no electricity that year, so there is no mix to report. */
  noSales: boolean
  fossilPercent: number | null
  renewablePercent: number | null
  nuclearPercent: number | null
  co2GramsPerKwh: number | null
  /** Three decimals, EIFS 2025:4 2 kap. */
  nuclearWasteGramsPerKwh: number | null
  /** Share of the sold electricity based on cancelled guarantees of origin, EIFS 2025:4 2 kap. 2 §. */
  guaranteesOfOriginPercent: number | null
  /** The company's own choice for the year: its cancelled guarantees of origin, or Energimarknadsinspektionen's residual mix. */
  basis: 'guarantees_of_origin' | 'residual_mix' | null
  source: string | null
}

export type InvoiceInformationCompany = {
  legalName: string | null
  slug: string | null
  phone: string | null
  email: string | null
  serviceHours: string | null
  otherServices: string | null
  compensationTerms: string | null
  averageConsumerKwhPerYear: number | null
  averageBusinessKwhPerYear: number | null
  averageUserBasis: string | null
}

/** What differs between the facilities of a consolidated invoice; a single invoice has exactly one. */
export type InvoiceSiteInformation = {
  contract: {
    name: string | null
    number: string | null
    startsOn: string | null
    endsOn: string | null
    /** True only when the contract is recorded as an assigned one (anvisat elavtal). */
    assigned: boolean
  }
  facility: { facilityId: string | null; gridAreaCode: string | null; priceArea: string | null }
  period: { start: string | null; end: string | null; kwh: number | null }
  /** The same period the previous year, when an issued invoice for the same facility and customer has it. */
  previousYearKwh: number | null
  /** False for an invoice on calculated quantities; the comparisons concern actual consumption only. */
  actualConsumption: boolean
  /** Set when the energy was priced per hour or quarter-hour. */
  priceInterval?: 'hour' | 'quarter' | null
}

export type InvoiceLegalInformationInput = InvoiceSiteInformation & {
  /** The remaining facilities of a consolidated invoice. */
  moreSites?: InvoiceSiteInformation[]
  invoiceDate: string
  customerKind: 'consumer' | 'business'
  annualConsumptionKwh: number | null
  /** A facility below the limit shows the price comparison even when the customer's total is above it. */
  lowestSiteAnnualKwh?: number | null
  company: InvoiceInformationCompany
  energyMix: CompanyEnergyMix[]
  /** Years for which Gridex holds issued invoices, i.e. the company is known to have sold electricity. */
  salesYears: number[]
  /** Absolute base URL of the public site, without a trailing slash. */
  baseUrl: string | null
}

export type MissingInvoiceInformation = {
  key: string
  label: string
  /** Where staff fill it in, in words, and the page when there is one. */
  where: string
  href: string | null
  /** A blocking fact stops the invoice before it is issued; others are only reported. */
  blocking: boolean
}

export type InvoiceLegalLine = { label: string; text: string }

export type InvoiceLegalInformation = {
  regulation: InvoiceRegulationId
  pageUrl: string | null
  lines: InvoiceLegalLine[]
  missing: MissingInvoiceInformation[]
}

function clean(value: string | null | undefined): string | null {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text || null
}

function decimal(value: number, digits: number, fixed = false): string {
  const text = value.toFixed(digits)
  return (fixed || digits === 0 ? text : text.replace(/\.?0+$/, '')).replace('.', ',')
}

export function wholeKwh(value: number): string {
  return `${Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} kWh`
}

export function publicInvoiceInformationPath(slug: string): string {
  return `/fakturainformation/${encodeURIComponent(slug)}`
}

/** The energy year that may be shown on this date: the previous year, or the year before it until 1 July. */
export function energyMixForInvoice(rows: CompanyEnergyMix[], invoiceDate: string): CompanyEnergyMix | null {
  const invoiceYear = Number(invoiceDate.slice(0, 4))
  return rows
    .filter(row => energyMixIsComplete(row) && disclosureYearMatches(row.year, invoiceYear, invoiceDate))
    .sort((a, b) => b.year - a.year)[0] ?? null
}

/** The latest year that must be published on this date: updated by 1 July the year after (EIFS 2025:4 2 kap. 1 §). */
export function requiredEnergyYear(invoiceDate: string): number {
  const year = Number(invoiceDate.slice(0, 4))
  return invoiceDate > `${year}-07-01` ? year - 1 : year - 2
}

export function energyMixIsComplete(row: CompanyEnergyMix): boolean {
  if (row.noSales) return true
  const parts = [row.fossilPercent, row.renewablePercent, row.nuclearPercent]
  if (parts.some(part => part === null || !Number.isFinite(part) || part < 0 || part > 100)) return false
  const total = parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
  return Math.abs(total - 100) <= 0.1
    && row.co2GramsPerKwh !== null && row.co2GramsPerKwh >= 0
    && row.nuclearWasteGramsPerKwh !== null && row.nuclearWasteGramsPerKwh >= 0
    && row.guaranteesOfOriginPercent !== null && row.guaranteesOfOriginPercent <= 100
    && (row.basis === 'residual_mix' ? row.guaranteesOfOriginPercent === 0 : row.basis === 'guarantees_of_origin' && row.guaranteesOfOriginPercent > 0)
}

export function energyMixText(row: CompanyEnergyMix): string {
  if (row.noSales) return `Bolaget sålde ingen el under ${row.year}. Uppgifter om energikällor lämnas när ett helt försäljningsår finns.`
  return `Elen vi sålde ${row.year} kom från förnybara energikällor ${decimal(row.renewablePercent!, 1)} %, `
    + `kärnkraft ${decimal(row.nuclearPercent!, 1)} % och fossila energikällor ${decimal(row.fossilPercent!, 1)} %. `
    + (row.basis === 'residual_mix' ? 'Uppgifterna bygger på Energimarknadsinspektionens residualmix; 0 % av den sålda elen har ursprungsgarantier. '
      : `${decimal(row.guaranteesOfOriginPercent!, 1)} % av den sålda elen bygger på annullerade ursprungsgarantier. `)
    + `Miljöpåverkan: koldioxid ${decimal(row.co2GramsPerKwh!, 1)} g/kWh och använt kärnbränsle ${decimal(row.nuclearWasteGramsPerKwh!, 3, true)} g/kWh.`
}

/** A bar of characters every channel can print; the ordinance asks for the comparison in graphic form. */
function bar(value: number, max: number): string {
  return '|'.repeat(Math.max(1, Math.round((value / max) * 40)))
}

export function buildInvoiceLegalInformation(input: InvoiceLegalInformationInput): InvoiceLegalInformation {
  const regulation = invoiceRegulation(input.invoiceDate)
  const consumer = input.customerKind === 'consumer'
  const company = input.company
  const lines: InvoiceLegalLine[] = []
  const missing: MissingInvoiceInformation[] = []
  const need = (key: string, label: string, where: string, href: string | null, blocking = true) =>
    missing.push({ key, label, where, href, blocking })
  const add = (label: string, text: string) => lines.push({ label, text })

  const legalName = clean(company.legalName)
  const phone = clean(company.phone), email = clean(company.email), slug = clean(company.slug)
  if (!legalName) need('company_legal_name', 'Bolagets juridiska namn', 'Bolagsinställningar', COMPANY_SETTINGS_PATH)
  if (!phone) need('customer_service_phone', 'Kundtjänstens telefonnummer', 'Bolagsinställningar', COMPANY_SETTINGS_PATH)
  if (!email) need('customer_service_email', 'Kundtjänstens e-postadress', 'Bolagsinställningar', COMPANY_SETTINGS_PATH)
  if (legalName && (phone || email)) {
    add('Kundtjänst', [legalName, phone ? `telefon ${phone}` : null, email ? `e-post ${email}` : null,
      clean(company.serviceHours) ? `öppettider ${clean(company.serviceHours)}` : null].filter(Boolean).join(', '))
  }

  const sites: InvoiceSiteInformation[] = [input, ...(input.moreSites ?? [])]
  for (const site of sites) {
    // Only a consolidated invoice names the facility on each line.
    const of = sites.length > 1 ? `, anläggning ${clean(site.facility.facilityId) ?? 'utan anläggnings-ID'}` : ''
    const facilityId = clean(site.facility.facilityId), gridArea = clean(site.facility.gridAreaCode)
    if (!facilityId) need('facility_id', `Anläggnings-ID${of}`, 'Kundens anläggning', null)
    if (!gridArea) need('grid_area_code', `Nätområdets identitet${of}`, 'Kundens anläggning eller mätpunkt', null)
    if (facilityId && gridArea) add(`Leveranspunkt${of}`, `Områdesidentitet ${gridArea}, anläggningsidentitet ${facilityId}`)
    if (!clean(site.facility.priceArea)) need('price_area', `Elområde${of}`, 'Kundens anläggning', null)
    else add(`Elområde${of}`, clean(site.facility.priceArea)!)

    const contractName = clean(site.contract.name)
    if (!contractName) need('contract_name', `Avtalets namn${of}`, 'Kundens avtal', null)
    else {
      const number = clean(site.contract.number)
      const validity = `${site.contract.startsOn ? `från ${site.contract.startsOn} ` : ''}${site.contract.endsOn ? `till ${site.contract.endsOn}` : 'tills vidare'}`
      add(`Ditt elavtal${of}`, `${contractName}${number ? ` (avtalsnummer ${number})` : ''}, gäller ${validity}. Avtalets innehåll finns på Mina sidor och hos kundtjänst.`)
    }
    if (site.contract.assigned) {
      // EIFS 2024:2 3 kap. 2 § keeps the label while assigned contracts exist; the ordinance's own point ends 2026.
      add(`Anvisat elavtal${of}`, regulation.assignedContractOnInvoice
        ? 'Du har ett anvisat elavtal. Det betyder att du inte själv har valt elleverantör eller avtal, utan att ditt elnätsföretag har anvisat oss. Du kan när som helst byta till ett annat avtal eller en annan elleverantör.'
        : 'Du har ett anvisat elavtal, som du inte själv har valt. Du kan när som helst byta till ett annat avtal eller en annan elleverantör.')
    }

    const kwh = site.period.kwh
    if (site.actualConsumption && kwh !== null && kwh > 0) {
      if (site.previousYearKwh !== null && site.previousYearKwh > 0) {
        const max = Math.max(kwh, site.previousYearKwh)
        add(`Din förbrukning den här perioden${of}`, `${bar(kwh, max)} ${wholeKwh(kwh)}`)
        add(`Samma period föregående år${of}`, `${bar(site.previousYearKwh, max)} ${wholeKwh(site.previousYearKwh)}`)
      } else need('previous_year_consumption', 'Förbrukning samma period föregående år', 'Saknas i Gridex; visas när en tidigare faktura för perioden finns', null, false)
    }
  }
  if (sites.some(site => site.actualConsumption && site.period.kwh !== null && site.period.kwh > 0)) {
    const average = consumer ? company.averageConsumerKwhPerYear : company.averageBusinessKwhPerYear
    const basis = clean(company.averageUserBasis)
    if (average !== null && average > 0 && basis) {
      add('Jämförelse med genomsnittlig elanvändare', `En genomsnittlig elanvändare i din kategori använder ${wholeKwh(average)} per år (${basis}).`
        + (input.annualConsumptionKwh !== null && input.annualConsumptionKwh > 0 ? ` Din beräknade årsförbrukning är ${wholeKwh(input.annualConsumptionKwh)}.` : ''))
    } else need('average_user', 'Genomsnittlig elanvändares förbrukning och hur den är beräknad', 'Fakturainformation', ADMIN_INVOICE_INFORMATION_PATH, false)
  }

  const intervals = sites.map(site => site.priceInterval ?? null).filter(interval => interval !== null)
  if (intervals.length > 0) {
    // EIFS 2024:2 4 kap. 4 §: the specification is given on Mina sidor and the invoice says where.
    const unit = intervals.every(interval => interval === 'hour') ? 'timme' : intervals.every(interval => interval === 'quarter') ? 'kvart' : 'timme eller kvart'
    add(`Specifikation per ${unit}`, `Ditt elpris sätts per ${unit}. Förbrukning, pris och kostnad för varje ${unit} i perioden finns på Mina sidor: öppna fakturan och välj "Pris per timme eller kvart". `
      + 'Du kan också få specifikationen av kundtjänst.')
  }

  add('Energirådgivning', 'Oberoende råd om energieffektivisering får du av din kommuns energi- och klimatrådgivare, se energiochklimatradgivningen.se.')
  const comparedKwh = input.lowestSiteAnnualKwh ?? input.annualConsumptionKwh
  if (consumer || (comparedKwh !== null && comparedKwh < PRICE_COMPARISON_MAX_KWH)) {
    add('Jämför elavtal', 'På elpriskollen.se kan du jämföra elavtal. Det är ett oberoende jämförelseverktyg från Energimarknadsinspektionen.')
  }
  add('Flexibel elanvändning', 'Information om hur du kan anpassa din elanvändning finns på ei.se/kundflex.')

  const mix = energyMixForInvoice(input.energyMix, input.invoiceDate)
  if (mix) add('Energikällor och miljöpåverkan', energyMixText(mix))
  else {
    // "Energimix" is the electricity the supplier sold during the previous calendar year (EIFS 2025:4 1 kap. 2 §). A company
    // that sold none has nothing to report, so only a year with known sales stops the invoice; otherwise staff are reminded.
    const year = requiredEnergyYear(input.invoiceDate)
    need('energy_mix', `Varifrån elen som bolaget sålde ${year} kom, och dess miljöpåverkan`, 'Fakturainformation', ADMIN_INVOICE_INFORMATION_PATH, input.salesYears.includes(year))
  }
  if (!clean(company.otherServices)) need('other_services', 'Övriga tjänster som bolaget erbjuder (eller att inga erbjuds)', 'Fakturainformation', ADMIN_INVOICE_INFORMATION_PATH)
  if (!clean(company.compensationTerms)) need('compensation_terms', 'Villkor för ersättning och återbetalning', 'Fakturainformation', ADMIN_INVOICE_INFORMATION_PATH)

  const base = clean(input.baseUrl)?.replace(/\/+$/, '') ?? null
  if (!slug) need('company_slug', 'Bolagets webbadress i Gridex (kortnamn)', 'Bolagsinställningar', COMPANY_SETTINGS_PATH)
  if (!base) need('public_base_url', 'Gridex publika webbadress', 'Driftens miljöinställningar', null)
  const pageUrl = slug && base ? `${base}${publicInvoiceInformationPath(slug)}` : null
  if (pageUrl) {
    add('Mer information om ditt elavtal', 'På sidan "Fakturainformation" finns uppgifter om uppsägning, byte av elleverantör, energikällor och miljöpåverkan, '
      + `övriga tjänster, ersättning, klagomål, ${consumer ? 'dina rättigheter som konsument' : 'dina rättigheter'} och tvistlösning: ${pageUrl}`)
  }
  return { regulation: regulation.id, pageUrl, lines, missing }
}

/** The frozen form stored in the approval snapshot and printed by every channel. */
export type FrozenInvoiceLegalInformation = {
  schema: typeof INVOICE_LEGAL_INFORMATION_SCHEMA
  regulation: InvoiceRegulationId
  page_url: string
  lines: InvoiceLegalLine[]
}

export function blockingInvoiceInformation(information: InvoiceLegalInformation): MissingInvoiceInformation[] {
  return information.missing.filter(item => item.blocking)
}

export function freezeInvoiceLegalInformation(information: InvoiceLegalInformation): FrozenInvoiceLegalInformation {
  if (blockingInvoiceInformation(information).length > 0 || !information.pageUrl) throw new Error('Fakturans obligatoriska uppgifter är inte kompletta.')
  return { schema: INVOICE_LEGAL_INFORMATION_SCHEMA, regulation: information.regulation, page_url: information.pageUrl, lines: information.lines }
}

/** Null for approvals made before the information was frozen: they are rendered exactly as before. */
export function readFrozenInvoiceLegalInformation(value: unknown): FrozenInvoiceLegalInformation | null {
  if (value === undefined || value === null) return null
  const row = value as Partial<FrozenInvoiceLegalInformation>
  if (typeof row !== 'object' || row.schema !== INVOICE_LEGAL_INFORMATION_SCHEMA || typeof row.page_url !== 'string'
    || !Array.isArray(row.lines) || row.lines.length === 0
    || row.lines.some(line => !line || typeof line.label !== 'string' || typeof line.text !== 'string')) {
    throw new Error('Fakturans sparade lagstadgade uppgifter kan inte läsas.')
  }
  return row as FrozenInvoiceLegalInformation
}

export function invoiceLegalInformationText(information: FrozenInvoiceLegalInformation): string {
  return information.lines.map(line => `${line.label}: ${line.text}`).join('\n')
}

/** The gaps that concern the company itself, whatever the invoice; shown on the admin page. */
export function companyInvoiceInformationGaps(input: Pick<InvoiceLegalInformationInput, 'company' | 'energyMix' | 'salesYears' | 'invoiceDate'>): MissingInvoiceInformation[] {
  const complete = { contract: { name: '-', number: null, startsOn: null, endsOn: null, assigned: false }, facility: { facilityId: '-', gridAreaCode: '-', priceArea: '-' },
    period: { start: null, end: null, kwh: 1 }, previousYearKwh: 1, actualConsumption: true, annualConsumptionKwh: null, baseUrl: 'https://x' }
  return buildInvoiceLegalInformation({ ...input, ...complete, customerKind: 'consumer' }).missing
}

/** What staff read when the invoice is stopped: every missing fact and where it is filled in. */
export function missingInvoiceInformationMessage(missing: MissingInvoiceInformation[]): string {
  return `Fakturan kan inte utfärdas eftersom uppgifter som enligt lag ska lämnas saknas: ${missing.map(item =>
    `${item.label} (fylls i under ${item.where})`).join('; ')}.`
}
