// r4456: NY.20, NY.25, NY.23, NY.24. Syntetiska fältprov genom båda ingångarna.
// Övriga, oberoende profilkrav och underlag för sändning ligger kvar.
import { describe, expect, it, vi } from 'vitest'
import { preflightEdielMessageRow, preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import type { EdielMessageRow } from '@/lib/ediel/types'

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: new Proxy({}, { get() { throw new Error('Oväntad databasåtkomst') } }),
}))

const samples = [
  ['Z03', 'Z22', '217', 'CCI++Z04\'CAV+Z03', 'CCI++Z04\'CAV+Z02'],
  ['Z09', 'E64', '217', 'CCI++Z04\'CAV+Z04', 'CCI++Z04\'CAV+Z03'],
  ['Z09', 'E32', '217', 'CCI++Z04\'CAV+Z03', 'CCI++Z04\'CAV+Z04'],
  ['Z04', 'Z22', '214', 'CCI++Z02\'CAV+:::1', 'CCI++Z02\'CAV+:::0'],
  ['Z10', 'E58', '218', 'CCI++Z05\'CAV+:::7', 'CCI++Z05\'CAV+:::ABC'],
  ['Z03', 'Z22', '233', 'NAD+IT+735000000000000012::9', 'NAD+IT+735000000000000029::9'],
  ['Z13', 'S18', '302', 'DTM+90:202601010000:203\'DTM+91:202602010000:203', 'DTM+90:209801010000:203\'DTM+91:209802010000:203'],
  ['Z13', 'S18', '321', 'DTM+90:202601010000:203\'DTM+91:202602010000:203', 'DTM+90:202601010000:203\'DTM+91:209802010000:203'],
  ['Z13', 'S18', '321', "DTM+90:202601010000:203'DTM+91:202602010000:203", "DTM+90:202602010000:203'DTM+91:202601010000:203"],
] as const

function payload(code: string, reason: string, sample: string) {
  const role = code === 'Z13' ? 'DGI' : 'DDQ'
  const body = [
    'UNH+1+PRODAT:D:97A:UN:E2SE6A', `BGM+${code}+TEST42+9+AB`,
    'DTM+137:202609221200:203', 'DTM+ZZZ:1:805',
    'NAD+FR+11001:160:SVK+++++++SE', 'NAD+DO+11002:160:SVK+++++++SE',
    code === 'Z13' ? 'LIN+1' : 'LIN+1++735000000000000012:::9',
    ...(sample.startsWith('DTM') ? sample.split("'") : []),
    ...(reason ? ['CCI++Z13', 'CAV+' + reason] : []),
    ...(sample.startsWith('CCI') ? sample.split("'") : []),
    'RFF+LI:TEST42',
    ...(sample.startsWith('NAD') ? [sample] : []),
  ]
  return ["UNA:+.? ", `UNB+UNOC:3+11001:14+11002:14+260922:1200+T42++23-${role}-PRODAT`,
    ...body, `UNT+${body.length + 1}+1`, 'UNZ+1+T42'].join("'") + "'"
}

function check(code: string, rawPayload: string, companyId: string, mode: 'send' | 'parse') {
  const message = {
    id: '00000000-0000-4000-8000-000000000099', company_id: companyId, environment: 'test',
    direction: mode === 'send' ? 'outbound' : 'inbound', status: mode === 'send' ? 'sent' : 'received',
    created_at: '2026-09-22T10:00:00Z', message_sent_at: mode === 'send' ? '2026-09-22T11:00:00Z' : null,
    message_received_at: mode === 'parse' ? '2026-09-22T11:00:00Z' : null,
    message_standard: 'edifact', message_family: 'PRODAT', message_code: code, message_version: '26A',
    raw_payload: rawPayload, mime_type: 'application/EDIFACT', parsed_payload: {},
  } as EdielMessageRow
  const original = structuredClone(message)
  const prepared = preflightEdielPayload({ rawPayload, companyId, messageStandard: 'edifact', mode })
  const persisted = preflightEdielMessageRow(message, mode)
  expect(message).toStrictEqual(original)
  for (const result of [prepared, persisted]) {
    expect(result.family).toBe('PRODAT')
    expect(result.code).toBe(code)
    expect(result.payloadSizeBytes).toBe(Buffer.byteLength(original.raw_payload!))
  }
  return [prepared, persisted]
}

for (const suffix of ['01', '02']) {
  const company = '00000000-0000-4000-8000-0000000000' + suffix
  describe('Förberedelse och omsändning hos provbolag ' + suffix, () => {
    it.each(samples)('%s %s fält %s, fall %#', (code, reason, field, good, bad) => {
      const prefix = 'PRODAT_VALUE_' + field
      for (const result of check(code, payload(code, reason, good), company, 'send')) {
        expect(result.issues.filter(issue => issue.code.startsWith(prefix))).toEqual([])
      }
      const invalid = payload(code, reason, bad)
      for (const result of check(code, invalid, company, 'parse')) {
        expect(result.issues.filter(issue => issue.code.startsWith('PRODAT_VALUE_') && issue.severity === 'error')).toEqual([])
      }
      for (const result of check(code, invalid, company, 'send')) {
        expect(result.issues.find(issue => issue.code.startsWith(prefix))).toMatchObject({
          severity: 'error', title: expect.stringMatching(/\S/), description: expect.stringMatching(/\S/),
        })
        expect(result.blocking).toBe(true)
        expect(result.ok).toBe(false)
      }
    })
    it('Z09 utan undertyp ger uppgift för osäkert värde och fel för felaktig elmätmetod', () => {
      for (const [value, severity] of [['Z03', 'warning'], ['Z04', 'warning'], ['Z02', 'error']]) {
        for (const result of check('Z09', payload('Z09', '', "CCI++Z04'CAV+" + value), company, 'send')) {
          expect(result.issues.find(issue => issue.code.startsWith('PRODAT_VALUE_217'))?.severity).toBe(severity)
        }
      }
    })
  })
}

it.each([
  ['207','NAD+FR+11001:160:SVK+++++++SE','NAD+FR+11001:160:SVK+++++++DK'],
  ['208','NAD+DO+11002:160:SVK+++++++SE','NAD+DO+11002:160:SVK'],
  ['210','DTM+92:202707120000:203','DTM+92:202707122300:203'],
  ['211','DTM+93:202707120000:203','DTM+93:202707122300:203'],
  ['216','DTM+157:202707120000:203','DTM+157:202707122300:203'],
  ['302','DTM+90:202707120000:203','DTM+90:202707122300:203'],
])('NY.20 och NY.25 stopp för egen %s utan ny inkommande avvisning',(field,valid,wrong)=>{
  const company='00000000-0000-4000-8000-000000000001'
  const original=payload('Z03','Z22',valid.startsWith('DTM') ? valid : '')
  const invalid=original.replace(valid,wrong)
  const code='PRODAT_VALUE_'+field
  for(const result of check('Z03',original,company,'send')) expect(result.issues.some(i=>i.code===code)).toBe(false)
  for(const result of check('Z03',invalid,company,'parse')) expect(result.issues.some(i=>i.code===code)).toBe(false)
  for(const result of check('Z03',invalid,company,'send')) {
    expect(result.issues.find(i=>i.code===code)).toMatchObject({severity:'error'})
    expect(result.blocking).toBe(true)
  }
})
