// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  editionHash,
  evaluateRule,
  explainRule,
  getRule,
  param,
  rulesForStage,
} from '@/lib/ediel/rules/registry'
import { ALL_RULES } from '@/lib/ediel/rules/index.generated'

const require = createRequire(import.meta.url)
const { checkEdielRuleRegistry } = require('../scripts/check-ediel-rule-registry.cjs') as {
  checkEdielRuleRegistry: (root?: string) => string[]
}
const { editionHashOf, loadRules } = require('../scripts/generate-ediel-rule-index.cjs') as {
  editionHashOf: (rules: readonly unknown[], sources: unknown) => string
  loadRules: (root: string) => { sources: unknown }
}

const ROOT = path.resolve(__dirname, '..')
const RULES = 'lib/ediel/rules'
const ACK = 'ACK-FRIST-30MIN'
const Z04L = 'Z04L-FRIST'
const AKTIV = { utlosandeVariant: 'Z03L', z03lStatus: 'aktiv' } as const

afterEach(() => {
  vi.useRealTimers()
})

describe('registerkontrollen (scripts/check-ediel-rule-registry.cjs)', () => {
  it('är grön för registret på grenen', () => {
    expect(checkEdielRuleRegistry(ROOT)).toEqual([])
  })

  function withFixture(mutate: (root: string, ackSource: string) => void): string[] {
    const root = mkdtempSync(path.join(tmpdir(), 'gridex-ediel-rules-'))
    try {
      cpSync(path.join(ROOT, RULES), path.join(root, RULES), { recursive: true })
      mkdirSync(path.join(root, 'lib/time'), { recursive: true })
      cpSync(path.join(ROOT, 'lib/time/stockholm.ts'), path.join(root, 'lib/time/stockholm.ts'))
      mutate(root, readFileSync(path.join(root, RULES, 'kvittens', `${ACK}.ts`), 'utf8'))
      return checkEdielRuleRegistry(root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  const write = (root: string, relative: string, source: string) => {
    mkdirSync(path.dirname(path.join(root, RULES, relative)), { recursive: true })
    writeFileSync(path.join(root, RULES, relative), source)
  }
  const notAllowed = (relative: string) =>
    `${RULES}/${relative}: varken infrastrukturfil eller regelfil på <kategori>/<ID>.ts`

  it('hittar dubbla id och inaktuellt index', () => {
    const violations = withFixture((root, ack) => write(root, `frist/${ACK}.ts`, ack))
    expect(violations).toContain(`${RULES}/kvittens/${ACK}.ts: id ${ACK} finns redan i ${RULES}/frist/${ACK}.ts`)
    expect(violations).toContain(`${RULES}/frist/${ACK}.ts: katalogen ska vara lika med kategori kvittens`)
    expect(violations).toContain(`${RULES}/index.generated.ts: inte aktuell, kör node scripts/generate-ediel-rule-index.cjs`)
  })

  it('godtar bara infrastrukturfiler och <kategori>/<ID>.ts', () => {
    const fixed = (ack: string) => ack.replaceAll("'../", "'../../")
    const violations = withFixture((root, ack) => {
      write(root, `kvittens/nested/${ACK}.ts`, fixed(ack))
      write(root, 'ACK-I-ROTEN.ts', ack)
      write(root, 'calendar/HELG-REGEL.ts', ack)
      write(root, 'generated/GEN-REGEL.ts', ack)
      write(root, 'kvittens/hjalp.ts', 'export const x = 1\n')
    })
    for (const relative of [`kvittens/nested/${ACK}.ts`, 'ACK-I-ROTEN.ts', 'calendar/HELG-REGEL.ts', 'generated/GEN-REGEL.ts', 'kvittens/hjalp.ts']) {
      expect(violations).toContain(notAllowed(relative))
    }
  })

  it('kräver defineRule, default-export och id lika med filnamnet', () => {
    const violations = withFixture((root, ack) => {
      write(root, 'kvittens/HJALP.ts', 'export const hjalp = 1\n')
      write(root, 'kvittens/OMARKT.ts', "export default { id: 'OMARKT', kategori: 'kvittens' }\n")
      write(root, 'kvittens/ANNAT-ID.ts', ack.replaceAll(`'${ACK}'`, "'ETT-TREDJE-ID'"))
    })
    expect(violations).toContain(`${RULES}/kvittens/HJALP.ts: default-export saknas eller är inte skapad med defineRule`)
    expect(violations).toContain(`${RULES}/kvittens/OMARKT.ts: default-export saknas eller är inte skapad med defineRule`)
    expect(violations).toContain(`${RULES}/kvittens/ANNAT-ID.ts: filnamnet ska vara lika med id ETT-TREDJE-ID`)
  })

  it('hittar överlappande perioder', () => {
    const violations = withFixture((root) => {
      const file = path.join(root, RULES, 'frist', `${Z04L}.ts`)
      writeFileSync(file, readFileSync(file, 'utf8').replace("giltigFran: '2026-12-31'", "giltigFran: '2026-12-30'"))
    })
    expect(violations.join('\n')).toContain('period 1 och 2 överlappar')
  })

  it('hittar en period utan källa', () => {
    const violations = withFixture((root, ack) => {
      write(root, `kvittens/${ACK}.ts`, ack.replace(/citat:\s*\n?\s*'[^']+'/, "citat: ''"))
    })
    expect(violations.join('\n')).toContain('period 1 saknar källa')
  })

  it('hittar importer av registret, importer utanför lib/ediel/rules och klockläsning', () => {
    const violations = withFixture((root, ack) => {
      write(
        root,
        `kvittens/${ACK}.ts`,
        `import '../registry'\nimport '@/lib/ediel/specRegistry'\nexport const t = () => [Date.now(), new Date()]\n${ack}`,
      )
    })
    const file = `${RULES}/kvittens/${ACK}.ts`
    expect(violations).toContain(`${file}: importerar registret (cirkulärt beroende)`)
    expect(violations).toContain(`${file}: importerar @/lib/ediel/specRegistry utanför ${RULES}`)
    expect(violations).toContain(`${file}: läser klockan (Date.now())`)
    expect(violations).toContain(`${file}: läser klockan (new Date() utan argument)`)
  })
})

describe('editionHash', () => {
  const sources = loadRules(ROOT).sources

  it('täcker regler, perioder och källkod och är deterministisk', () => {
    expect(editionHash()).toMatch(/^[0-9a-f]{64}$/)
    expect(editionHashOf(ALL_RULES, sources)).toBe(editionHash())
    expect(editionHashOf([...ALL_RULES].reverse(), sources)).toBe(editionHash())
    const changed = ALL_RULES.map((rule) =>
      rule.id === ACK ? { ...rule, perioder: [{ ...rule.perioder[0], params: { langd: 31, enhet: 'minuter' } }] } : rule,
    )
    expect(editionHashOf(changed, sources)).not.toBe(editionHash())
    const files = sources as [string, string][]
    expect(files.map(([file]) => file)).toEqual(
      expect.arrayContaining([
        `${RULES}/fristberakning.ts`,
        `${RULES}/calendar/sfs1930_173.ts`,
        `${RULES}/frist/${Z04L}.ts`,
        `${RULES}/kvittens/${ACK}.ts`,
      ]),
    )
    const evaluateChanged = files.map(([file, hash]) => [file, file.endsWith(`${Z04L}.ts`) ? '0'.repeat(64) : hash])
    expect(editionHashOf(ALL_RULES, evaluateChanged)).not.toBe(editionHash())
  })
})

describe('param och periodval i Stockholms tidszon', () => {
  it('Z04L: 3 kalenderdagar till och med 2026-12-30, 24 timmar från 2026-12-31', () => {
    expect(param(Z04L, 'langd', '2026-12-30T12:00:00+01:00')).toBe(3)
    expect(param(Z04L, 'enhet', '2026-12-30T12:00:00+01:00')).toBe('kalenderdagar')
    expect(param(Z04L, 'langd', '2026-12-31T12:00:00+01:00')).toBe(24)
    expect(param(Z04L, 'enhet', '2026-12-31T12:00:00+01:00')).toBe('timmar')
    expect(param(Z04L, 'utlosandeVarianter', '2027-01-04T12:00:00+01:00')).toEqual(['Z03L'])
  })

  it('växlar vid midnatt i Stockholm, inte i UTC', () => {
    expect(param(Z04L, 'langd', '2026-12-30T22:59:59.999Z')).toBe(3) // 23:59:59 i Stockholm
    expect(param(Z04L, 'langd', '2026-12-30T23:00:00.000Z')).toBe(24) // 00:00 i Stockholm
    expect(param(Z04L, 'langd', new Date('2026-12-31T00:30:00+01:00'))).toBe(24)
  })

  it.each(['UTC', 'America/New_York', 'Europe/Stockholm'])('ger samma svar med värdens tidszon %s', (tz) => {
    const previous = process.env.TZ
    process.env.TZ = tz
    try {
      expect(param(Z04L, 'langd', '2026-12-30T23:30:00+01:00')).toBe(3)
      expect(param(Z04L, 'langd', '2026-12-30T23:30:00Z')).toBe(24)
      // Utan zon skulle tiden tolkas i värdens tidszon; den avvisas därför.
      expect(() => param(Z04L, 'langd', '2026-12-30T23:30')).toThrow('ediel_rule_invalid_instant:2026-12-30T23:30')
      expect(() => param(Z04L, 'langd', '2026-12-30')).toThrow('ediel_rule_invalid_instant')
      expect(evaluateRule(Z04L, AKTIV, '2026-12-30T10:00:00+01:00').utfall.detalj?.fristTill).toBe('2027-01-04T22:59:59.999Z')
    } finally {
      if (previous === undefined) delete process.env.TZ
      else process.env.TZ = previous
    }
  })

  it('kvittensfristen är 30 minuter oavsett datum', () => {
    expect(param(ACK, 'langd', '2026-12-30T12:00:00+01:00')).toBe(30)
    expect(param(ACK, 'enhet', '2027-04-01T12:00:00+02:00')).toBe('minuter')
  })

  it('fail closed för okänt id, okänd parameter, datum utan period och ogiltig tidpunkt', () => {
    expect(() => getRule('FINNS-INTE' as never)).toThrow('ediel_rule_unknown:FINNS-INTE')
    expect(() => param(ACK, 'saknas' as never, '2026-12-30T12:00:00Z')).toThrow('ediel_rule_param_unknown:ACK-FRIST-30MIN:saknas')
    expect(() => param(ACK, 'langd', 'inte-ett-datum')).toThrow('ediel_rule_invalid_instant')
    expect(() => param(Z04L, 'langd', '2025-12-31T12:00:00+01:00')).toThrow('ediel_rule_not_valid:Z04L-FRIST:2025-12-31')
  })
})

describe('evaluateRule', () => {
  it.each([
    '2026-12-28T10:00:00+01:00',
    '2026-12-29T10:00:00+01:00',
    '2026-12-30T23:59:00+01:00',
  ])('Z03L levererad %s har Z04L-frist till och med 2027-01-04', (at) => {
    const result = evaluateRule(Z04L, AKTIV, at)
    expect(result.utfall).toEqual({ status: 'pending', detalj: { fristTill: '2027-01-04T22:59:59.999Z' } })
    expect(result.period.giltigTill).toBe('2026-12-30')
    expect(result.period.sakerhet).toBe('HÄRLEDD')
  })

  it('Z03L levererad 2026-12-31 00:30 i Stockholm har 24 timmar löpande frist (BESLUT)', () => {
    const result = evaluateRule(Z04L, AKTIV, '2026-12-30T23:30:00Z')
    expect(result.datum).toBe('2026-12-31')
    expect(result.utfall.detalj?.fristTill).toBe('2026-12-31T23:30:00.000Z')
    expect(result.period).toMatchObject({ giltigFran: '2026-12-31', sakerhet: 'BESLUT' })
    expect(result.period.matrisId).toEqual(['P-05-LUCKA', 'VD01-CAL', 'BD-03-LUCKA'])
  })

  it.each(['Z03LK', 'Z03C'])('%s bevakas inte', (variant) => {
    for (const at of ['2026-12-29T10:00:00+01:00', '2027-01-02T10:00:00+01:00']) {
      expect(evaluateRule(Z04L, { ...AKTIV, utlosandeVariant: variant }, at).utfall).toEqual({ status: 'not_applicable' })
    }
  })

  it.each(['avvisad', 'aterkallad'] as const)('Z03L som är %s bevakas inte (bytet godkänns inte)', (z03lStatus) => {
    const fakta = { ...AKTIV, z03lStatus, kontrolleradAt: '2027-02-01T10:00:00+01:00' }
    expect(evaluateRule(Z04L, fakta, '2027-01-02T10:00:00+01:00').utfall).toEqual({ status: 'not_applicable' })
  })

  it('pass, fail och pending för Z04L', () => {
    const at = '2027-01-02T10:00:00+01:00'
    const fakta = (extra: object) => ({ ...AKTIV, ...extra })
    expect(evaluateRule(Z04L, fakta({ z04lMottagenAt: '2027-01-03T10:00:00+01:00' }), at).utfall.status).toBe('pass')
    expect(evaluateRule(Z04L, fakta({ z04lMottagenAt: '2027-01-03T10:00:00.001+01:00' }), at).utfall.status).toBe('fail')
    expect(evaluateRule(Z04L, fakta({ kontrolleradAt: '2027-01-03T10:00:01+01:00' }), at).utfall.status).toBe('fail')
    expect(evaluateRule(Z04L, fakta({ kontrolleradAt: '2027-01-03T09:00:00+01:00' }), at).utfall.status).toBe('pending')
  })

  it('kvittens inom 30 minuter, med ruleId, editionHash och vidFel', () => {
    const at = '2026-12-31T09:00:00+01:00'
    const inTime = evaluateRule(ACK, { kvitteradAt: '2026-12-31T09:30:00+01:00' }, at)
    expect(inTime).toMatchObject({
      ruleId: ACK,
      editionHash: editionHash(),
      utfall: { status: 'pass', detalj: { fristTill: '2026-12-31T08:30:00.000Z' } },
      vidFel: { typ: 'IGNORE' },
      period: { sakerhet: 'KÄLLA', lage: 'logg', matrisId: ['EIFS-D-01-04-002'] },
    })
    expect(evaluateRule(ACK, { kvitteradAt: '2026-12-31T09:30:00.001+01:00' }, at).utfall.status).toBe('fail')
  })

  it('avvisar tom tidpunkt och saknade fakta med ediel-fel', () => {
    const at = '2026-12-31T09:00:00+01:00'
    expect(() => evaluateRule(ACK, { kvitteradAt: '' }, at)).toThrow('ediel_rule_invalid_instant:')
    expect(() => evaluateRule(ACK, undefined as never, at)).toThrow('ediel_rule_invalid_facts:ACK-FRIST-30MIN')
    expect(() => evaluateRule(Z04L, null as never, at)).toThrow('ediel_rule_invalid_facts:Z04L-FRIST')
  })

  it('är ren: resultatet beror inte på systemklockan', () => {
    const run = () => evaluateRule(Z04L, AKTIV, '2026-12-29T10:00:00+01:00')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2020-01-01T00:00:00Z'))
    const first = run()
    vi.setSystemTime(new Date('2035-06-01T00:00:00Z'))
    expect(run()).toEqual(first)
  })
})

describe('rulesForStage', () => {
  const at = '2026-12-31T12:00:00+01:00'

  it('väljer regler efter steg, scope och giltighet', () => {
    const ids = (rules: readonly { id: string }[]) => rules.map((rule) => rule.id)
    expect(ids(rulesForStage('bevakning', { familj: 'PRODAT', variant: 'Z04L', roll: 'DDQ', riktning: 'tar_emot' }, at))).toEqual([Z04L])
    expect(ids(rulesForStage('bevakning', { familj: 'PRODAT', roll: 'DGI' }, at))).toEqual([])
    expect(ids(rulesForStage('bevakning', { riktning: 'skickar' }, at))).toEqual([])
    expect(ids(rulesForStage('bevakning', {}, '2025-06-01T12:00:00+02:00'))).toEqual([])
    expect(ids(rulesForStage('kvittens', { familj: 'APERAK', riktning: 'skickar', roll: 'OMBUD' }, at))).toEqual([ACK])
    expect(ids(rulesForStage('sandning', {}, at))).toEqual([])
  })
})

describe('explainRule', () => {
  it('förklarar Z04L efter periodbytet på svenska', () => {
    const text = explainRule(Z04L, '2026-12-31T12:00:00+01:00')
    expect(text).toContain('Regel Z04L-FRIST: Frist för Z04L efter Z03L')
    expect(text).toContain('Vad regeln är: Om leverantörsbytet godkänns ')
    expect(text).toContain('Vad den gör: ')
    expect(text).toContain('När den gäller 2026-12-31: perioden från och med 2026-12-31 tills vidare, läge logg')
    expect(text).toContain('säkerhet BESLUT.')
    expect(text).toContain('langd = 24; enhet = timmar; ankare = Z03L_LEVERANSTID; ankareSakerhet = HÄRLEDD')
    expect(text).toContain('Helgflytt: ingen (löpande tid).')
    expect(text).not.toContain('lag (1930:173) 2 §')
    expect(text).toContain('Det innebär att Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns.')
    expect(text).toContain('Övrig källa: Elmarknadsutveckling')
    expect(text).toContain('matrisrad BD-03-LUCKA')
    expect(text).toContain('Medveten avvikelse (BESLUT): Bara Z03L startar fristen; Z03LK bevakas inte.')
    expect(text).toContain('Matris-ID: P-05-LUCKA, VD01-CAL, BD-03-LUCKA.')
    expect(text).toContain('Vid fel: IGNORE. Ingen kvittenskod. Uteblivet Z04L efter fristen: kontakta nätet omgående')
    expect(text).toContain(`Utgåva: ${editionHash()}.`)
  })

  it('förklarar Z04L före periodbytet med helgflytt, källa och avvikelse', () => {
    const text = explainRule(Z04L, '2026-12-30T12:00:00+01:00')
    expect(text).toContain('perioden från och med 2026-01-01 till och med 2026-12-30')
    expect(text).toContain('langd = 3; enhet = kalenderdagar')
    expect(text).toContain('Helgflytt: sista dagen flyttas enligt lag (1930:173) 2 §')
    expect(text).toContain('Källa: Lag (1930:173); EIFS 2025:1 (avsnitt: Lag (1930:173) 2 §; EIFS 2025:1 s. 21 (11 kap. 6 §); matrisrad P-05-SVAR)')
    expect(text).toContain('Avviker från: Z04L-Z04LK-CONFIRM-3D, EIFS-D-11-06-001.')
    expect(text).toContain('Motivering: En bevakad Z03LK ger falsk fail.')
  })

  it('förklarar ett datum utan period i stället för att kasta', () => {
    expect(explainRule(Z04L, '2025-12-31T12:00:00+01:00')).toContain(
      'När den gäller 2025-12-31: ingen period gäller detta datum, så regeln kan inte tillämpas (fail closed).',
    )
  })

  it('förklarar kvittensfristen med ordagrant citat', () => {
    const text = explainRule(ACK, '2027-01-04T08:00:00+01:00')
    expect(text).toContain('Omfattning: CONTRL, APERAK, UTILTS ERR; roller DDQ, DGI, OMBUD; både när Gridex skickar och tar emot')
    expect(text).toContain(
      'Citat: Mottagaren av Ediel-meddelanden ska kvittera mottagna meddelanden inom 30 minuter efter att rapporter och underrättelser har kommit mottagaren tillhanda.',
    )
    expect(text).toContain('Helgflytt: ingen (löpande tid).')
  })

  it('fungerar för varje regel i indexet', () => {
    for (const rule of ALL_RULES) {
      expect(explainRule(rule.id, '2026-12-31T12:00:00+01:00')).toContain(`Regel ${rule.id}:`)
    }
  })
})
