// ediel-defect: G2-SKYDDAD-ID
// Egen Z01/Z03 för kund med skyddad identitet: nätets kund-id (NAD+UD med 3055=89, utan
// 1131) och annars födelsedatum (1131=1, 3055=260). Tidigare kunde bara SE1/SE2 skickas,
// och de tidigare anmälda personuppgifterna fick inte användas (EMH 26B s. 33; EIFS 2025:1;
// matrisrader GA7-02, GA7-02-SVAR, VP-10).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveSwedishProdatCustomerIdentity, resolveSwedishProdatEndUserExport } from '@/lib/ediel/prodat/customerIdentity'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'

const kund = { personal_number: '199001011234', first_name: 'Anna', last_name: 'Svensson' }

describe('skyddad identitet genom renderingen (G2-SKYDDAD-ID)', () => {
  it('nätets kund-id går före födelsedatum och skrivs med 89 utan kodlista', () => {
    const id = resolveSwedishProdatCustomerIdentity({ ...kund, protected_identity: { grid_owner_customer_id: 'KUND-77', birth_date: '1990-01-01' } })
    expect(id).toMatchObject({ id: 'KUND-77', qualifier: null, agency: '89' })
    expect(prodatCustomerNadSegment({ customerId: id.id, customerIdCodeListQualifier: id.qualifier, idAgency: id.agency, customerName: id.name })).toMatch(/^NAD\+UD\+KUND-77::89\+\+/)
  })
  it('utan nätets kund-id används födelsedatum med kod 1', () => {
    const id = resolveSwedishProdatCustomerIdentity({ ...kund, protected_identity: { grid_owner_customer_id: null, birth_date: '1990-01-01' } })
    expect(id).toMatchObject({ id: '19900101', qualifier: '1', agency: '260' })
    expect(prodatCustomerNadSegment({ customerId: id.id, customerIdCodeListQualifier: id.qualifier, idAgency: id.agency, customerName: id.name })).toMatch(/^NAD\+UD\+19900101:1:260\+\+/)
  })
  it('skyddad kund utan källa ger aldrig personnumret', () => {
    expect(() => resolveSwedishProdatCustomerIdentity({ ...kund, protected_identity: { grid_owner_customer_id: null, birth_date: null } })).toThrow('prodat_protected_identity_source_required')
  })
  it('vanlig kund behåller SE2', () => {
    expect(resolveSwedishProdatCustomerIdentity(kund)).toMatchObject({ id: '199001011234', qualifier: 'SE2', agency: '260' })
  })
  it('källtabellen har RLS, RESTRICTIVE bolagsguard och klassning', () => {
    const sql = readFileSync('supabase/migrations/20261213100100_customer_protected_identities.sql', 'utf8')
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/)
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/)
    expect(sql).toMatch(/AS RESTRICTIVE FOR ALL TO authenticated/)
    expect(sql).toMatch(/platform_table_classification/)
  })
})

describe('F227 med datum som kundidentitet', () => {
  it.each(['1900-02-29', '2026-02-30', '2026-04-31', '0000-01-01', '2026-13-01'])(
    'avvisar %s utan att falla tillbaka på ordinarie personnummer', birth_date => {
      expect(() => resolveSwedishProdatCustomerIdentity({
        ...kund, protected_identity: { grid_owner_customer_id: null, birth_date },
      })).toThrow('prodat_protected_identity_source_required')
    },
  )
  it('godtar skottdagen år 2000 och prioriterar nätets identitet även vid ogiltigt reservdatum', () => {
    const identity = (grid_owner_customer_id: string | null, birth_date: string) =>
      resolveSwedishProdatCustomerIdentity({ ...kund, protected_identity: { grid_owner_customer_id, birth_date } })
    expect(identity(null, '2000-02-29')).toMatchObject({ id: '20000229', qualifier: '1', agency: '260' })
    expect(identity('19000229', '1900-02-29')).toMatchObject({ id: '19000229', qualifier: null, agency: '89' })
  })
})

it.each([true, { grid_owner_customer_id:42 }, 'invalid', { grid_owner_customer_id: ' GRID' }, { grid_owner_customer_id:'X'.repeat(36) },
  { grid_owner_customer_id:'GRID', revoked_at:'2026-01-01' }])('holds malformed protection without ordinary fallback %j', protected_identity => {
  expect(() => resolveSwedishProdatCustomerIdentity({ ...kund, protected_identity })).toThrow()
})

it('does not replace protected identity with ordinary customer masterdata', () => {
  expect(() => resolveSwedishProdatEndUserExport({
    customer: { ...kund, protected_identity: { grid_owner_customer_id:'GRID-77' } },
    customerLifeEvent: null,
    customerMasterdata: {
      status:'authorized', companyId:'tenant', customerId:'person', environment:'test', asOf:'2026-06-01T00:00:00Z',
      sourceKind:'registered_customer_address', sourceReference:'ref', sourceDigest:'digest', sourceContextId:'context',
      customerIdentity:{id:kund.personal_number,qualifier:'SE2',agency:'260'},
      endUserMasterdata:{nameParts:['Synthetic'],streetParts:['Street'],postalCode:'12345',city:'City',country:'SE'}
    }
  })).toThrow('prodat_protected_identity_source_required')
})
