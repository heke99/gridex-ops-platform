// r4456: J10, J11, V03 (4.2b). Regression vid midnatt svensk tid.
import { getEdielInstructionSpec } from '@/lib/ediel/specRegistry'
import { afterEach, expect, it, vi } from 'vitest'
import { resolveCanonicalProdatRuntimeProfile, listCanonicalProdatRuntimeProfiles } from '@/lib/ediel/rulebook/prodatRuntimeProfileRegistry'
import { getCanonicalProdatProfile } from '@/lib/ediel/rulebook/prodatRulebook'
import { canonicalRegisteredEdielGuideScopes } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { resolveCancellationBirthProfile } from '@/lib/inbound-mail/cancellationBirthProfile'
import { raw, line, characteristic } from './fixtures/prodat-register'

const catalog = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', () => ({ resolveCanonicalRulePack: catalog }))
const march = '2027-03-31T21:59:59.999Z', april = '2027-03-31T22:00:00.000Z'
afterEach(() => { vi.useRealTimers(); catalog.mockReset() })

it.each(['Z08:H', 'Z05:L', 'Z08:LK'])('väljer rätt utgåva varje gång för %s', spec => {
  const [code, subtypeOrReasonCode] = spec.split(':')
  vi.useFakeTimers()
  for (const [clock, version, guideVersion, guideRevision, associationAssignedCode, wrong] of [
    [march, '26A', '26.A', '3', 'E2SE6A', '27A'], [april, '27A', '27.A', '1', 'E2SE7A', '26A'],
  ]) {
    vi.setSystemTime(new Date(clock))
    const input = { code, subtypeOrReasonCode, bilateralCapabilityVerified: true }
    const runtime = resolveCanonicalProdatRuntimeProfile(input)
    expect(runtime).toMatchObject({ version, associationAssignedCode, key: `prodat_${version.toLowerCase()}_${spec.toLowerCase().replace(':','_')}` })
    expect(resolveCanonicalProdatRuntimeProfile({ ...input, version: wrong })).toBeNull()
    expect(resolveCanonicalProdatRuntimeProfile({ ...input, version: associationAssignedCode })).toEqual(runtime)
    expect(listCanonicalProdatRuntimeProfiles()).toContainEqual(runtime)
    const profile = getCanonicalProdatProfile(code)
    expect(getEdielInstructionSpec({ family: 'PRODAT', code })).toMatchObject({ currentVersion: guideVersion, sourceVersion: guideVersion })
    expect(profile).toMatchObject({ guideVersion, guideRevision, associationAssignedCode })
    expect(profile?.subtypeRules.find(rule => rule.subtype === subtypeOrReasonCode)?.source).toMatchObject({ version: guideVersion, revision: guideRevision })
  }
  expect(canonicalRegisteredEdielGuideScopes().filter(scope => scope.family === 'PRODAT').map(scope => scope.version)).toEqual(['26.A:r3','27.A:r1'])
})

it.each(['41001','41002','41003'])('läser mottagningsdagen och behåller den fysiska utgåvan för %s', async receiver => {
  const payload = raw([line('1','735999000000001',undefined,'9'), ...characteristic('Z13','Z24'), ['RFF',['LI',receiver]]], 'Z04')
    .replace('+S+R+', `+S+${receiver}+`)
  const run = (receivedAt: string, version: string) => resolveCancellationBirthProfile({ receivedAt, messageCode: 'Z04', rawPayload: payload.replace('E2SE6A',version) })
  catalog.mockImplementation(({ businessDate }) => {
    const current = businessDate >= '2027-04-01'
    const originalVersion = current ? '27.A:r1' : '26.A:r3'
    return { originalVersion, unhAssociationCode: current ? 'E2SE7A' : 'E2SE6A', databaseProfileKey: 'PRODAT:Z04:C:'+originalVersion }
  })
  expect(await run(march,'E2SE7A')).toBeNull()
  expect(catalog).not.toHaveBeenCalled()
  expect(await run(march,'E2SE6A')).toMatchObject({ rule_profile_version:'26.A:r3' })
  expect(await run(april,'E2SE7A')).toMatchObject({ rule_profile_version:'27.A:r1' })
  expect(await run(april,'E2SE6A')).toMatchObject({ rule_profile_version:'26.A:r3' })
  // Vid loggning tillämpas även tidigare tillåtna versioner.
  expect(await run('2027-04-14T22:00:00Z','E2SE6A')).toMatchObject({ rule_profile_version:'26.A:r3' })
})
