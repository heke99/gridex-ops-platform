import { expect, it } from 'vitest'
import { resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'
import { getUtiltsFieldRules } from '@/lib/ediel/utilts/utiltsFaltPlacering'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { resolveUtiltsFieldConditions } from '@/lib/ediel/utilts/fieldMatrixConditions'
import { selectUtiltsFieldRules } from '@/lib/ediel/utilts/fieldMatrixProjection'
// R44.3 U25 pp52,57–61. Printed row, field, profile requirement.
const rows: Record<string, string[]> = {
  S02: ['052-1-10:514:R', '052-1-12:515:R', '052-1-13:520:D', '052-1-14:507b:X'],
  S03: ['052-1-10:514:R', '052-1-12:515:R', '052-1-13:520:X', '052-1-14:507b:D'],
  E31: [
    '057-1-10:514:R',
    '057-1-11:527:X',
    '058-1-04:224:X',
    '058-1-05:522:X',
    '058-1-06:269a:X',
    '058-1-07:523:X',
    '058-1-08:269b:X',
    '061-1-06:516:R',
    '061-1-07:520:D',
    '061-1-08:507b:D',
  ],
  E66: [
    '057-1-10:514:R',
    '057-1-11:527:D',
    '058-1-04:224:D',
    '058-1-05:522:X',
    '058-1-06:269a:X',
    '058-1-07:523:X',
    '058-1-08:269b:X',
    '059-2-05:517:D',
    '059-2-06:530a:D',
    '059-2-07:520:X',
    '059-2-08:309:D',
    '059-3-05:516:D',
    '059-3-06:520:D',
    '060-1-05:521:D',
    '060-1-06:530b:D',
    '060-1-07:520:D',
    '060-1-08:259:D',
  ],
  S05: [
    '057-1-10:514:R',
    '057-1-11:527:X',
    '058-1-04:224:X',
    '058-1-05:522:D',
    '058-1-06:269a:D',
    '058-1-07:523:D',
    '058-1-08:269b:D',
    '061-1-06:516:R',
    '061-1-07:520:D',
    '061-1-08:507b:D',
  ],
  S07: [
    '057-1-10:514:R',
    '057-1-11:527:D',
    '058-1-04:224:O',
    '058-1-05:522:X',
    '058-1-06:269a:X',
    '058-1-07:523:X',
    '058-1-08:269b:X',
    '059-2-05:517:D',
    '059-2-06:530a:D',
    '059-2-07:520:X',
    '059-2-08:309:D',
    '059-3-05:516:D',
    '059-3-06:520:D',
    '060-1-05:521:X',
    '060-1-06:530b:X',
    '060-1-07:520:X',
    '060-1-08:259:X',
  ],
}
const samples: Record<string, [string, string, string]> = {
  514: ['', 'SEQ++1', '1'],
  515: ['', 'QTY+135:0', '0'],
  516: ['', 'QTY+136:0', '0'],
  517: ['', 'QTY+220:0', '0'],
  521: ['', 'QTY+42:0', '0'],
  '507b': ['', "CCI+++Z01:SVK:260'CAV+:::12", '12'],
  527: ['', 'RFF+AES:REG', 'REG'],
  224: ['', 'RFF+MG:METER', 'METER'],
  522: ['', 'MOA+9:12:SEK', '12'],
  '269a': ['', 'MOA+9:12:SEK', 'SEK'],
  523: ['', 'PRI+CAL:14', '14'],
  '269b': ['PRI+CAL:14', 'CUX+2:SEK', 'SEK'],
  '530a': ['QTY+220:0', 'DTM+597:202611011200:203', '202611011200'],
  '530b': ['QTY+42:0', 'DTM+597:202611011200:203', '202611011200'],
  309: ['QTY+220:NULL', "CCI+++E22::260'CAV+E27::260", 'E27'],
  259: ['QTY+42:0', "CCI+++E07::260'CAV+E17::260", 'E17'],
}
const quality: Record<string, [string, string]> = {
  '052': ['135', 'planned_quantity_quality'],
  '059-2': ['220', 'meter_reading_quality'],
  '059-3': ['136', 'quantity_quality'],
  '060': ['42', 'maximum_power_quality'],
  '061': ['136', 'quantity_quality'],
}
const referenceDate = '2026-12-13'
for (const [code, cells] of Object.entries(rows)) {
  const policy = {
    direction: 'outbound',
    family: 'UTILTS',
    code,
    referenceDate,
    guide: resolveAuthoritativeEdielGuide({ family: 'UTILTS', referenceDate, associationAssignedCode: 'E5SE5A' }),
    fieldRules: getUtiltsFieldRules(code),
  }
  const rules = selectUtiltsFieldRules(policy)
  const cases = cells.map((cell) => {
    const [key, field, requirement] = cell.split(':')
    return { id: 'FK-U-F-' + key + '/' + code, key, field, requirement }
  })
  it.for(cases)('$id', ({ key, field, requirement }, { task }) => {
    const branch = quality[key.slice(0, 5)] ?? quality[key.slice(0, 3)]
    const rule = rules.find(
      (r) => r.scope === 'observation' && r.fieldNo === field && (field !== '520' || r.semanticKey === branch[1]),
    )!
    expect(rule.requirement).toBe(requirement)
    const [parent, segment, value] = field === '520' ? ['QTY+' + branch[0] + ':0', 'STS+8+21', '21'] : samples[field]
    function check(present: boolean, mixed = false, mode: 'normal' | 'noParent' | 'wrongOrigin' = 'normal') {
      const first =
        field === '514'
          ? present
            ? 'SEQ++1'
            : 'SEQ++'
          : ['SEQ++1', parent, present ? segment : field === '269a' && requirement === 'D' ? 'MOA+9:12' : '']
              .filter(Boolean)
              .join("'")
      const second = field === '514' ? 'SEQ++2' : ['SEQ++2', parent, segment].filter(Boolean).join("'")
      const pia =
        code === 'E31'
          ? mixed
            ? 'PIA+1+Z02:PC:SVK:260+U70:PT:SVK:260+X07:OT:SVK:260+Z54:LOD:SVK:260+Z04:BAP:SVK:260'
            : 'PIA+1+Z01:PC:SVK:260+U65:PT:SVK:260+Z06:OT:SVK:260+Z54:LOD:SVK:260+Z04:BAP:SVK:260'
          : ''
      const parts = [
        'UNH+1+UTILTS:D:02B:UN:E5SE5A',
        'BGM+' + code + (code.startsWith('S') ? ':SVK:260' : '::260') + '+D+9+AB',
        'IDE+24+OWN',
        pia,
        mode === 'noParent' ? 'SEQ++1' : mode === 'wrongOrigin' ? first.replace('E27', 'E28') : first,
        second,
      ]
        .filter(Boolean)
        .join("'")
      const rawPayload = parts + "'UNT+" + (parts.split("'").length + 1) + "+1'"
      const scope = observeUtiltsFieldScopes(rawPayload)
      const observed = scope.transactions[0].observations.map((o) =>
        readUtiltsFieldOccurrences(rule, o, scope.una).map((x) => x.value),
      )
      const decision = resolveUtiltsFieldConditions({ policy, rawPayload })
      expect(decision.sourceQualified).toBe(true)
      const inbound = resolveUtiltsFieldConditions({ policy: { ...policy, direction: 'inbound' }, rawPayload })
      expect(inbound.sourceQualified).toBe(true)
      const inboundIssues = inbound.issues.filter((i) => i.ruleKey === rule.ruleKey)
      expect(inboundIssues).toEqual(requirement === 'X' ? [] : decision.issues.filter((i) => i.ruleKey === rule.ruleKey))
      expect(inbound.decisions.filter((i) => i.ruleKey === rule.ruleKey)).toEqual(
        requirement === 'X' ? [] : decision.decisions.filter((i) => i.ruleKey === rule.ruleKey),
      )
      if (requirement !== 'X') {
        expect(inbound.unresolved.filter((i) => i.ruleKey === rule.ruleKey)).toEqual(
          decision.unresolved.filter((i) => i.ruleKey === rule.ruleKey),
        )
      }
      return {
        observed,
        issues: decision.issues.filter((i) => i.ruleKey === rule.ruleKey).map((i) => [i.observationIndex, i.kind]),
        decisions: decision.decisions
          .filter((i) => i.ruleKey === rule.ruleKey)
          .map((i) => [i.observationIndex, i.requirement]),
        unresolved: decision.unresolved.filter((i) => i.fieldNo === field).map((i) => i.reason),
      }
    }
    const full = check(true)
    const absent = check(false)
    Object.assign(task.meta, { directions: ['outbound', 'inbound'], code, field, requirement, semantic: rule.semanticKey, full, absent })
    const other = field === '514' ? '2' : value
    expect(full.observed).toEqual([[value], [other]])
    expect(absent.observed).toEqual([field === '514' || (field === '269a' && requirement === 'D') ? [''] : [], [other]])
    if (requirement === 'X') {
      expect(full.issues).toEqual([
        [0, 'forbidden'],
        [1, 'forbidden'],
      ])
      expect(absent.issues).toEqual([[1, 'forbidden']])
    }
    if (
      ['514', '515'].includes(field) ||
      (code === 'E31' && field === '516') ||
      (code === 'E66' && ['530a', '309'].includes(field)) ||
      (code === 'S05' && ['269a', '269b'].includes(field))
    ) {
      expect(full.decisions).toEqual([
        [0, 'required'],
        [1, 'required'],
      ])
      expect(full.issues).toEqual([])
      expect(absent.issues).toEqual([[0, 'missing']])
      if (requirement === 'D') {
        const off = check(false, false, 'noParent')
        expect(off.decisions).toEqual([[1, 'required']])
        expect(off.issues).toEqual([])
        Object.assign(task.meta, { off })
        if (field === '309') expect(check(true, false, 'wrongOrigin').issues).toEqual([[0, 'invalid']])
      }
    }
    if (code === 'E31' && field === '516') {
      // TSP rows 7 and 8 share a tuple but describe different fields.
      const ambiguous = check(false, true)
      expect(ambiguous.unresolved).toContain('mixed_product_value_mode_unqualified')
      Object.assign(task.meta, { ambiguous })
    }
    if (code === 'S07' && field === '530a') expect(absent.unresolved).toContain('source_conflict')
  })
}
