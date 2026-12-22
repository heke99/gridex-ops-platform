// Synthetic values for contract-document tests: invented companies and people only.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ContractDocumentValues } from '@/lib/contract-documents/fields'
import { contractDocumentLegalSectionsFor, type ContractDocumentCustomerKind, type ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import type { ContractTemplateVersionInput } from '@/lib/contract-documents/render'
import { sha256Hex } from '@/lib/contract-documents/validate'

/** Two tenants: every test that touches company data uses both. */
export const COMPANY_A = {
  id: '00000000-0000-4000-8000-00000000000a',
  namn: 'Testkraft Norr AB',
  kortnamn: 'Testkraft',
  orgnr: '559900-0006',
}
export const COMPANY_B = {
  id: '00000000-0000-4000-8000-00000000000b',
  namn: 'Provström Syd AB',
  kortnamn: 'Provström',
  orgnr: '559911-1118',
}

export const ISSUED_AT = '2027-02-03T13:05:00.000Z'

export function starterSource(productKey: ContractDocumentProductKey, customerKind: ContractDocumentCustomerKind): string {
  return readFileSync(join(process.cwd(), 'lib', 'contract-documents', 'starter-templates', `${productKey}.${customerKind}.md`), 'utf8')
}

export function templateInput(
  sourceText: string,
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
  versionId = '11111111-1111-4111-8111-111111111111',
): ContractTemplateVersionInput {
  return { versionId, productKey, customerKind, sourceText, bodySha256: sha256Hex(sourceText) }
}

/**
 * The smallest text for every content the law requires that a field or checkbox does not guarantee,
 * marked the way a company template marks it.
 */
export function lawSectionLines(productKey: ContractDocumentProductKey, except: readonly string[] = []): string[] {
  return contractDocumentLegalSectionsFor(productKey).filter(({ key }) => !except.includes(key)).flatMap(({ key, content, when }) => {
    const lines = [`[[avsnitt:${key}]]`, content]
    return when === 'angerratt' ? ['{{#om angerratt}}', ...lines, '{{/om}}', ''] : [...lines, '']
  })
}

type Company = typeof COMPANY_A

/**
 * Every field filled with synthetic values for the product and kind.
 * `full` also fills every optional field (customer phone, invoice address, campaign, ...).
 */
export function syntheticValues(
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
  options: { company?: Company; full?: boolean; soleTrader?: boolean; timeLimited?: boolean } = {},
): ContractDocumentValues {
  const company = options.company ?? COMPANY_A
  const full = options.full ?? true
  const timeLimited = options.timeLimited ?? (productKey === 'fastpris' || productKey === 'mixpris_fast')
  const business = customerKind === 'business'
  return {
    vatRatePercent: 25,
    bolag: {
      namn: company.namn,
      kortnamn: company.kortnamn,
      orgnr: company.orgnr,
      adress: 'Provgatan 1',
      postnummer_ort: '123 45 Teststad',
      epost: 'kundservice@testkraft.example',
      webb: 'www.testkraft.example',
      telefon: '010-123 45 67',
      angerratt_webb: 'www.testkraft.example/angerratt',
      tingsratt: 'Teststads tingsrätt',
    },
    kund: business
      ? {
          namn: options.soleTrader ? 'Exempelfirman Anna Andersson' : 'Exempelbolaget AB',
          orgnr: options.soleTrader ? '121212-1212' : '559922-2220',
          adress: 'Kundvägen 2',
          postnummer_ort: '234 56 Provby',
          telefon: full ? '070-000 00 00' : null,
          epost: 'inkop@exempel.example',
          fakturaadress: full ? 'Box 3, 345 67 Provby' : null,
          foretradare: 'Bertil Exempel',
          foretradare_personnummer: full ? '850101-1236' : null,
        }
      : {
          namn: 'Cecilia Exempel',
          personnummer: '19900315-2346',
          adress: 'Kundvägen 2',
          postnummer_ort: '234 56 Provby',
          telefon: full ? '070-000 00 00' : null,
          epost: 'cecilia@exempel.example',
          fakturaadress: full ? 'Box 3, 345 67 Provby' : null,
        },
    anlaggning: {
      adress: 'Kundvägen 2, 234 56 Provby',
      id: '735999000000000017',
      omrades_id: 'TST',
      elomrade: 'SE3',
      arsforbrukning: full ? 18500 : null,
    },
    avtal: {
      nummer: 'AVT-2026-0001',
      avtalsdatum: '2027-02-03',
      leveransstart: '2027-02-01',
      bindning_manader: timeLimited ? 24 : null,
      slutdatum: timeLimited ? '2029-01-31' : null,
      upphor_vid_slut: timeLimited ? true : null,
      uppsagningstid: { unit: 'days', days: 14 },
      betalningsvillkor: 20,
      betalningssatt: 'Faktura via bankgiro',
    },
    pris: {
      paslag: productKey === 'fastpris' ? null : '2.48',
      manadsavgift: 39.2,
      fast_elpris: productKey === 'fastpris' || productKey === 'mixpris_fast' ? '84.4' : null,
      fast_andel: productKey === 'mixpris_fast' ? 60 : null,
      forvaltad_andel: productKey === 'mixpris_forvaltat' ? 70 : null,
      inkopsportfolj: productKey === 'mixpris_forvaltat' || productKey === 'portfoljpris' ? 'Portfölj Stabil' : null,
      kampanj: full ? 'Ingen månadsavgift' : null,
      kampanjperiod: full ? 'Tre månader från leveransstart' : null,
    },
    fullmakt: {
      giltighet: 'Fullmakten gäller i längst 90 dagar från undertecknandet eller till dess leverantörsbytet har genomförts.',
    },
  }
}
