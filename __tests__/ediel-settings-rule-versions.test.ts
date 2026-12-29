import { describe, expect, it, vi } from 'vitest'
import type { EdielMessageRuleRow } from '@/lib/ediel/types'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { settingsRuleVersions } from '@/lib/ediel/settingsRuleVersions'

const { outbound, inbound } = vi.hoisted(() => ({
  outbound: vi.fn(), inbound: vi.fn(),
}))
vi.mock('@/lib/ediel/config', () => ({
  resolveOutboundMessageVersionRuntime: outbound,
  resolveInboundAcceptedVersionsRuntime: inbound,
}))

function rule(version: string, id = version): EdielMessageRuleRow {
  return {
    id, message_family: 'APERAK', message_code: 'APERAK', version_code: version,
    message_standard: 'edifact', direction: 'both', requires_contrl: false,
    requires_aperak: false, supports_negative_response: false, is_active: true,
    valid_from: null, valid_to: null, notes: null, created_at: '', updated_at: '',
  }
}

describe('Versionsvisning i Ediel-inställningar', () => {
  const date = '2026-12-29'
  it('kräver fortfarande källa, skiljer registrerade APERAK-profiler åt och gissar aldrig från fritext', async () => {
    expect(() => selectRulebookVersion({ family: 'APERAK', referenceDate: date }))
      .toThrow('ediel_aperak_source_family_required:missing')
    const rows = [
      { ...rule('E2SE3B'), notes: 'PRODAT' },
      { ...rule('E5SE5A'), is_active: false },
      { ...rule('E2SE6A'), notes: 'UTILTS' },
      { ...rule('E2SE3B', 'another'), message_code: 'UTILTS' },
      { ...rule('E2SE6A', 'xml'), message_standard: 'xml' as const },
    ]
    const groups = await settingsRuleVersions(rows, date)
    expect(groups.map(g => [g.source, g.outbound?.selectedVersion, g.inbound?.acceptedVersions])).toEqual([
      [null, undefined, undefined], ['UTILTS', 'E5SE5A', ['E5SE5A']],
      ['PRODAT', 'E2SE6A', ['E2SE6A']], [null, undefined, undefined], [null, undefined, undefined],
    ])
    expect(groups.filter(g => g.error).map(g => g.rows[0].id)).toEqual(['E2SE3B', 'another', 'xml'])
    expect(outbound).not.toHaveBeenCalled()
    expect(inbound).not.toHaveBeenCalled()
  })

  it('använder registrets datum för sändning och mottagning även vid versionsbytet', async () => {
    const rows = [rule('E2SE6A'), rule('E5SE5A'), rule('E2SE7A')]
    const [prodat, utilts] = await settingsRuleVersions(rows, '2027-04-01')
    expect(prodat.rows.map(r => r.version_code)).toEqual(['E2SE6A', 'E2SE7A'])
    expect(prodat.outbound?.selectedVersion).toBe('E2SE7A')
    expect(prodat.inbound?.acceptedVersions).toEqual(['E2SE7A', 'E2SE6A'])
    expect(utilts.inbound?.acceptedVersions).toEqual(['E5SE5A'])
    const [later] = await settingsRuleVersions(rows, '2027-04-15')
    const policy = selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: 'PRODAT', referenceDate: '2027-04-15' })
    // BD-01 narrows the strict list. The runtime still reports the prior version in logging mode.
    expect(policy.inboundVersionRule?.striktaVersioner).toEqual(['E2SE7A'])
    expect(later.inbound?.acceptedVersions).toEqual(policy.acceptedVersions)
    expect(later.outbound?.selectedVersion).toBe('E2SE7A')
  })

  it.each(['inbound', 'outbound'])('isolerar ett fel vid %s utan att visa intern feltext', async direction => {
    const ok = { currentVersion: 'V1', acceptedVersions: ['V1'], previousVersion: null }
    outbound.mockResolvedValue(ok)
    inbound.mockResolvedValue(ok)
    const failing = direction === 'inbound' ? inbound : outbound
    failing.mockRejectedValueOnce(new Error('internt databasfel'))
    const other = { ...rule('V1'), message_family: 'AI_LIST', message_code: 'AI', message_standard: 'ai_list' as const }
    const [bad, good, ack] = await settingsRuleVersions([
      other, { ...other, id: 'BI', message_code: 'BI' }, rule('E2SE6A'),
    ], date)
    expect(bad).toMatchObject({ error: 'Det gick inte att läsa versionen för den här regeln.', outbound: null, inbound: null })
    expect(JSON.stringify(bad)).not.toContain('internt databasfel')
    expect(good).toMatchObject({ error: null, inbound: ok, outbound: ok })
    expect(ack).toMatchObject({ source: 'PRODAT', error: null })
  })
})
