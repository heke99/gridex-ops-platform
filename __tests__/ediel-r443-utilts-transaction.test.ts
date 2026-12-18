import { expect, it } from 'vitest'
import { resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'
import { getUtiltsFieldRules } from '@/lib/ediel/utilts/utiltsFaltPlacering'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { evaluateUtiltsFieldMatrix, selectUtiltsFieldRules } from '@/lib/ediel/utilts/fieldMatrixProjection'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
// R44.3 bas/falt.jsonl U25 pp51–65. Printed row, field, profile requirement.
// Physical occurrence tests do not establish business applicability for D.
const rows: Record<string, string[]> = {
  S02: [
    '051-1-10:505:R',
    '051-1-11:209:R',
    '051-1-12:260a:R',
    '051-1-13:262:X',
    '051-1-14:510:X',
    '051-1-15:506:R',
    '051-1-16:511:X',
    '051-1-17:245:R',
    '051-1-18:532:R',
    '051-1-19:508:R',
    '052-1-03:223:R',
    '052-1-04:264:R',
    '052-1-05:226:O',
    '052-1-06:254:X',
    '052-1-07:513:X',
    '052-1-08:507a:X',
  ],
  S03: [
    '051-1-10:505:R',
    '051-1-11:209:X',
    '051-1-12:260a:R',
    '051-1-13:262:D',
    '051-1-14:510:D',
    '051-1-15:506:R',
    '051-1-16:511:R',
    '051-1-17:245:R',
    '051-1-18:532:R',
    '051-1-19:508:R',
    '052-1-03:223:R',
    '052-1-04:264:R',
    '052-1-05:226:X',
    '052-1-06:254:R',
    '052-1-07:513:R',
    '052-1-08:507a:D',
  ],
  E31: [
    '054-1-14:505:R',
    '054-1-15:209:X',
    '054-1-16:533:X',
    '054-1-17:260a:D',
    '055-1-04:260b:D',
    '055-1-05:260c:D',
    '055-1-06:262:D',
    '055-1-07:510:D',
    '056-1-03:524:X',
    '056-1-04:525:X',
    '056-1-05:526:X',
    '056-1-06:506:R',
    '056-1-07:511:R',
    '056-1-08:245:R',
    '056-1-09:512:X',
    '056-1-10:532:R',
    '056-1-11:508:R',
    '057-1-03:223:R',
    '057-1-04:264:R',
    '057-1-05:226:X',
    '057-1-06:254:R',
    '057-1-07:507a:D',
    '057-1-08:513:R',
  ],
  E66: [
    '054-1-14:505:R',
    '054-1-15:209:D',
    '054-1-16:533:D',
    '054-1-17:260a:D',
    '055-1-04:260b:D',
    '055-1-05:260c:D',
    '055-1-06:262:X',
    '055-1-07:510:X',
    '056-1-03:524:X',
    '056-1-04:525:X',
    '056-1-05:526:X',
    '056-1-06:506:R',
    '056-1-07:511:X',
    '056-1-08:245:D',
    '056-1-09:512:R',
    '056-1-10:532:X',
    '056-1-11:508:D',
    '057-1-03:223:R',
    '057-1-04:264:R',
    '057-1-05:226:D',
    '057-1-06:254:X',
    '057-1-07:507a:X',
    '057-1-08:513:R',
  ],
  S05: [
    '054-1-14:505:R',
    '054-1-15:209:X',
    '054-1-16:533:X',
    '054-1-17:260a:D',
    '055-1-04:260b:X',
    '055-1-05:260c:X',
    '055-1-06:262:D',
    '055-1-07:510:D',
    '056-1-03:524:D',
    '056-1-04:525:D',
    '056-1-05:526:D',
    '056-1-06:506:R',
    '056-1-07:511:R',
    '056-1-08:245:R',
    '056-1-09:512:X',
    '056-1-10:532:R',
    '056-1-11:508:R',
    '057-1-03:223:R',
    '057-1-04:264:D',
    '057-1-05:226:X',
    '057-1-06:254:D',
    '057-1-07:507a:D',
    '057-1-08:513:X',
  ],
  S07: [
    '054-1-14:505:R',
    '054-1-15:209:R',
    '054-1-16:533:X',
    '054-1-17:260a:D',
    '055-1-04:260b:D',
    '055-1-05:260c:D',
    '055-1-06:262:X',
    '055-1-07:510:X',
    '056-1-03:524:X',
    '056-1-04:525:X',
    '056-1-05:526:X',
    '056-1-06:506:R',
    '056-1-07:511:X',
    '056-1-08:245:R',
    '056-1-09:512:R',
    '056-1-10:532:X',
    '056-1-11:508:R',
    '057-1-03:223:R',
    '057-1-04:264:R',
    '057-1-05:226:X',
    '057-1-06:254:X',
    '057-1-07:507a:X',
    '057-1-08:513:R',
  ],
  E73: [
    '062-1-19:505:R',
    '063-1-04:209:D',
    '063-1-05:533:D',
    '063-1-06:260a:D',
    '063-1-07:260b:D',
    '063-1-08:260c:D',
    '064-1-04:262:X',
    '064-1-05:510:X',
    '064-1-06:524:X',
    '064-1-07:525:X',
    '064-1-08:526:X',
    '064-1-09:506:R',
    '064-1-10:511:X',
    '064-1-11:245:R',
    '064-1-12:223:R',
    '064-1-13:503:R',
    '064-1-14:254:X',
    '065-1-04:513:R',
  ],
  E74: [
    '062-1-19:505:R',
    '063-1-04:209:X',
    '063-1-05:533:X',
    '063-1-06:260a:D',
    '063-1-07:260b:D',
    '063-1-08:260c:D',
    '064-1-04:262:D',
    '064-1-05:510:D',
    '064-1-06:524:X',
    '064-1-07:525:X',
    '064-1-08:526:X',
    '064-1-09:506:X',
    '064-1-10:511:R',
    '064-1-11:245:R',
    '064-1-12:223:R',
    '064-1-13:503:R',
    '064-1-14:254:R',
    '065-1-04:513:R',
  ],
}
const samples: Record<string, [string, string]> = {
  505: ['IDE+24+OWN', 'OWN'],
  209: ['LOC+172+POINT::9', 'POINT'],
  533: ['LOC+175+GROUP::9', 'GROUP'],
  '260a': ['LOC+239+AAA:SVK:260', 'AAA'],
  '260b': ['LOC+232+BBB:SVK:260', 'BBB'],
  '260c': ['LOC+233+CCC:SVK:260', 'CCC'],
  262: ['NAD+DDK+21111:SVK:260', '21111'],
  510: ['NAD+DDQ+21112:SVK:260', '21112'],
  524: ['NAD+BY+21113:SVK:260', '21113'],
  525: ['NAD+SE+21114:SVK:260', '21114'],
  526: ['NAD+EZ+21115:SVK:260', '21115'],
  506: ['LIN+++8716867000030:::9', '8716867000030'],
  511: ['PIA+1+Z04:PC:SVK:260+U46:PT:SVK:260+Z02:OT:SVK:260+Z58:LOD:SVK:260+Z05:BAP:SVK:260', 'Z04'],
  245: ['DTM+324:202610010000202611010000:719', '202610010000202611010000'],
  512: ['DTM+597:202610010000:203', '202610010000'],
  532: ['DTM+368:202610230000:203', '202610230000'],
  508: ['DTM+354:15:806', '15'],
  223: ['STS+7++E23::260', 'E23'],
  264: ['MEA+AAZ++KWH', 'KWH'],
  226: ['RFF+TN:PRODAT', 'PRODAT'],
  254: ["CCI+++E02::260'CAV+E14::260", 'E14'],
  513: ["CCI+++E12::260'CAV+E17::260", 'E17'],
  '507a': ["CCI+++Z01:SVK:260'CAV+:::12", '12'],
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
    return { id: 'FK-U-F-' + key + '/' + code, field, requirement }
  })
  it.for(cases)('$id', ({ field, requirement }, { task }) => {
    const rule = rules.find((r) => r.scope === 'transaction' && r.fieldNo === field)!
    expect(rule.requirement).toBe(requirement)
    const requested = code === 'E73' ? 'S02' : 'S03'
    // F503 is only a direct physical check. It has no generic selector.
    const [segment, value] = field === '503' ? ['RFF+' + requested, requested] : samples[field]
    function check(present: boolean) {
      const body =
        field === '505'
          ? [present ? segment : 'IDE+24+', 'IDE+24+OTHER']
          : ['IDE+24+SAME', ...(present ? [segment] : []), 'IDE+24+SAME', segment]
      const rawPayload =
        [
          'UNH+1+UTILTS:D:02B:UN:E5SE5A',
          'BGM+' + code + (code.startsWith('S') ? ':SVK' : '') + (code.startsWith('S') ? ':260' : '::260') + '+D+9+AB',
          ...body,
          'UNT+' + (3 + body.join("'").split("'").length) + '+1',
        ].join("'") + "'"
      const scope = observeUtiltsFieldScopes(rawPayload)
      expect(scope.transactions).toHaveLength(2)
      const observed = scope.transactions.map((tx) =>
        field === '503'
          ? tx.segments.filter((s) => s.tag === 'RFF').map((s) => segmentComposite(s, 1, scope.una)[0])
          : readUtiltsFieldOccurrences(rule, tx, scope.una).map((o) => o.value),
      )
      const matrix = evaluateUtiltsFieldMatrix({ policy, rawPayload })
      expect(matrix.sourceQualified).toBe(true)
      const inbound = evaluateUtiltsFieldMatrix({ policy: { ...policy, direction: 'inbound' }, rawPayload })
      expect(inbound.sourceQualified).toBe(true)
      const inboundIssues = inbound.issues.filter((i) => i.ruleKey === rule.ruleKey)
      expect(inboundIssues).toEqual(requirement === 'X' ? [] : matrix.issues.filter((i) => i.ruleKey === rule.ruleKey))
      if (requirement !== 'X') {
        expect(inbound.unresolved.filter((i) => i.ruleKey === rule.ruleKey)).toEqual(
          matrix.unresolved.filter((i) => i.ruleKey === rule.ruleKey),
        )
      }
      const issues = matrix.issues.filter((i) => i.ruleKey === rule.ruleKey).map((i) => [i.transactionIndex, i.kind])
      const unresolved = matrix.unresolved.find((i) => i.ruleKey === rule.ruleKey)?.reason
      return { observed, issues, unresolved }
    }
    const full = check(true)
    const absent = check(false)
    Object.assign(task.meta, { directions: ['outbound', 'inbound'], code, field, requirement, full, absent })
    expect(full.observed).toEqual([[value], [field === '505' ? 'OTHER' : value]])
    expect(absent.observed).toEqual([field === '505' ? [''] : [], [field === '505' ? 'OTHER' : value]])
    if (requirement === 'X') {
      expect(full.issues).toEqual([
        [0, 'forbidden'],
        [1, 'forbidden'],
      ])
      expect(absent.issues).toEqual([[1, 'forbidden']])
    }
    const delegated = ['513', '264', '254', '209', '260a', '503'].includes(field)
    if (requirement === 'D') expect(absent.unresolved).toBe('dependent_condition')
    if (requirement === 'O') expect(absent.unresolved).toBe('optional_value_validation')
    if (requirement === 'R' && delegated)
      expect(absent.unresolved).toBe(field === '503' ? 'unsupported_selector' : 'existing_semantic_owner')
    if (requirement === 'R' && !delegated) {
      expect(absent.unresolved).toBeUndefined()
      expect(full.issues).toEqual([])
      expect(absent.issues).toEqual([[0, 'missing']])
    }
  })
}
