// r4456: J10, J11, V03 (4.2b). Källans utgåva och svarsutgåvan kan skilja sig åt.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { EDIFACT_UNUSED_HEADER_CONSTRAINTS, edifactUnusedHeaderObservations } from '@/lib/ediel/core/edifactHeaderConstraints'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { bindReceivedProdatIgnoredFields } from '@/lib/ediel/core/receivedProdatIgnoredFieldBinding'
import { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { resolveCanonicalEdielPolicy, resolveCanonicalInheritedAckPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { CANONICAL_ACK_GUIDE_CONSTRAINTS, validateCanonicalAckGuide } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { recordIgnoredProdatField, type ProdatIgnoredField } from '@/lib/ediel/rulebook/fieldMatrix'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { raw, line, characteristic } from './fixtures/prodat-register'

const original = (version: string) => raw([line('1','735999000000001',undefined,'9'), ...characteristic('Z14','L639Q',3)]).replace('E2SE6A',version)
it.each([['E2SE6A','PRODAT26A:P119'], ['E2SE7A','27.A:r1']])('binder ignorerade fält vid det egna originalet %s', (version, sourceRule) => {
  const wire = original(version), { segments, una } = tokenizeEdifact(wire)
  const fields: ProdatIgnoredField[] = []
  const own = prodatRegisterGroups(segments,una,'Z04').groups[0]
  recordIgnoredProdatField({ code:'Z04', direction:'inbound', rawSegments:segments.map(s=>s.raw), una, onIgnoredField: field=>fields.push(field) },
    '242', own.segments.map(s=>s.raw), 'object', 0)
  expect(fields).toMatchObject([{ fieldNumber:'242', sourceRule }])
  expect(bindReceivedProdatIgnoredFields(fields,wire)).toEqual(fields)
  expect(bindReceivedProdatIgnoredFields(fields,original(version==='E2SE6A'?'E2SE7A':'E2SE6A'))).toBeNull()
})

it.each(['PRODAT:D:97A','APERAK:D:96A'])('UNH för %s kontrolleras för båda utgåvorna', type => {
  for (const version of ['E2SE6A','E2SE7A']) {
    const wire = `UNH+1+${type}:UN:${version}+EXTRA'TXT+X'UNT+3+1'`
    expect(edifactUnusedHeaderObservations(wire,'inbound')).toMatchObject([{ field:'0068', ignored: type.startsWith('PRODAT') }])
    expect(edifactUnusedHeaderObservations(wire,'outbound')).toMatchObject([{ field:'0068', ignored:false }])
  }
})

it.each(['inbound','outbound'] as const)('APERAK %s i april använder 27.A för ett styrkt 26.A-original', direction => {
  const referenceDate = '2027-04-01'
  const { selectedVersion, messageTypeToken } = selectRulebookVersion({ family:'APERAK', sourceMessageFamily:'PRODAT', referenceDate })
  const policy = resolveCanonicalEdielPolicy({ family:'APERAK', messageCode:'APERAK', direction, referenceDate,
    associationAssignedCode:selectedVersion, applicationReference:'23-DDQ-PRODAT', mode:'parse' })
  const basis = { policy, originalFamily:'PRODAT', guideVersion:'26.A', guideRevision:'3', originalVersion:'26.A:r3', originalCode:'Z04' }
  const inherited = resolveCanonicalInheritedAckPolicy(basis)
  expect(inherited.guide.guideRevision).toBe('26-A')
  expect(inherited.associationAssignedCode).toBe('E2SE7A')
  const ack = EdifactEnvelopeCodec.encode({ sender:'41001',receiver:'41002',environment:'test',interchangeReference:'ACK',acknowledgementRequest:true,
    applicationReference:'23-DDQ-PRODAT',messages:[{ messageReference:'1',messageTypeToken,
      businessSegments:['BGM+++34','DTM+137:202704011100:203','RFF+ACW:ORIGINAL','NAD+FR+41001:160:SVK+++++++SE','NAD+DO+41002:160:SVK+++++++SE','ERC+100::260','FTX+AAO+++OK','RFF+Z07:735999000000001','RFF+LI:OWN'] }] })
  const issues = (wire:string) => validateCanonicalAckGuide({ policy:inherited, rawSegments:tokenizeEdifact(wire).segments.map(s=>s.raw) }).map(issue=>issue.code)
  expect(issues(ack)).toEqual([])
  expect(issues(ack.replace('E2SE7A','E2SE6A'))).toContain('ACK_APERAK_PROFILE_INVALID')
  expect(()=>resolveCanonicalInheritedAckPolicy({...basis,guideRevision:'1'})).toThrow('canonical_ack_original_guide_scope_unqualified')
})

it('marsutkastet kan läsas historiskt men får inte återanvändas som osänt aprilsvar', () => {
  const basis = { originalFamily:'PRODAT', guideVersion:'26.A', guideRevision:'3', originalVersion:'26.A:r3', originalCode:'Z04' }
  const policy = resolveCanonicalEdielPolicy({ family:'APERAK', messageCode:'APERAK', direction:'outbound', referenceDate:'2027-03-31',
    associationAssignedCode:'E2SE6A', applicationReference:'23-DDQ-PRODAT', mode:'parse' })
  const before = JSON.stringify(policy)
  expect(resolveCanonicalInheritedAckPolicy({ ...basis, policy }).associationAssignedCode).toBe('E2SE6A')
  expect(()=>resolveCanonicalInheritedAckPolicy({ ...basis, policy:{ ...policy, referenceDate:'2027-04-01' } })).toThrow()
  expect(JSON.stringify(policy)).toBe(before)
})

it('bibehåller publicerade villkor för 26.A vid tillägg av nya UNH-profiler', () => {
  const previous = readFileSync('supabase/migrations/20261001053253_ediel_source_owned_unused_unh_elements.sql','utf8')
  const header = /-- BEGIN CANONICAL UNUSED UNH PROJECTION\n-- (.+)\n-- END CANONICAL UNUSED UNH PROJECTION/.exec(previous)![1]
  expect(EDIFACT_UNUSED_HEADER_CONSTRAINTS).toEqual(JSON.parse(header).projection)
  const ack = readFileSync('supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql','utf8')
  const published = /-- BEGIN CANONICAL ACK GUIDE PROJECTION[\s\S]*?FROM \(SELECT '((?:[^']|'')*)'::jsonb value\) edition;/.exec(ack)![1]
  expect(CANONICAL_ACK_GUIDE_CONSTRAINTS.PRODAT).toEqual(JSON.parse(published.replaceAll("''","'")).projection.constraints.PRODAT)
})
