// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
import { instant, stockholmDatum, toInstant } from '@/lib/ediel/rules/defineRule'
import { ALL_RULES } from '@/lib/ediel/rules/index.generated'

const require = createRequire(import.meta.url)
const { checkEdielRuleRegistry, checkSources } = require('../scripts/check-ediel-rule-registry.cjs') as {
  checkEdielRuleRegistry: (root?: string) => string[]
  checkSources: (root?: string) => string[]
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

  // Violations från AST-kontrollen har formen <fil>:<rad>: <text>.
  const hit = (violations: string[], file: string, text: string) =>
    violations.some((v) => v.startsWith(`${RULES}/${file}:`) && v.includes(text))

  it('hittar importer av registret och importer utanför lib/ediel/rules', () => {
    const violations = withFixture((root, ack) => {
      write(root, `kvittens/${ACK}.ts`, `import '../registry'\nimport '@/lib/ediel/specRegistry'\n${ack}`)
    })
    expect(hit(violations, `kvittens/${ACK}.ts`, 'importerar registret (cirkulärt beroende)')).toBe(true)
    expect(hit(violations, `kvittens/${ACK}.ts`, `importerar @/lib/ediel/specRegistry utanför ${RULES}`)).toBe(true)
  })

  // Varje kringgående av renhetsspärren som granskningarna hittade, ett per fil:
  // [namn, källkod, förväntat fel].
  const DATE_FEL = 'Date är inte tillåtet i regelfiler; använd Instant och infrastrukturens hjälpfunktioner'
  const INFRA_FEL = 'regelfiler får bara importera betrodd infrastruktur, inte @/lib/time/stockholm'
  const bypasses: ReadonlyArray<readonly [string, string, string]> = [
    ['DATE-NOW', 'export const t = () => Date.now()', DATE_FEL],
    ['NEW-DATE-PARENS', 'export const t = () => new Date()', DATE_FEL],
    ['NEW-DATE-UTAN-PARENTESER', 'export const t = () => new Date', DATE_FEL],
    ['DATE-ANROP', 'export const t = () => Date()', DATE_FEL],
    ['DATE-ELEMENT', "export const t = () => Date['now']()", DATE_FEL],
    ['DATE-FLERA-ARGUMENT', 'export const t = () => new Date(2026, 0, 1)', DATE_FEL],
    ['DATE-SPRIDNING', 'export const t = () => new Date(...[0])', DATE_FEL],
    ['REFLECT-CONSTRUCT', 'export const t = () => Reflect.construct(Date, [])', DATE_FEL],
    ['ALIAS', 'const D = Date\nexport const t = () => new D()', DATE_FEL],
    ['EXTENDS-DATE', 'class K extends Date {}\nexport const t = () => new K()', DATE_FEL],
    ['KONSTRUKTOR-NOW', 'export const t = () => (new Date(0).constructor as never as { now(): number }).now()', 'egenskapen constructor är inte tillåten'],
    ['KONSTRUKTOR-HAKPARENTES', "export const t = () => new Date(0)['constructor']", 'egenskapen constructor är inte tillåten'],
    ['FUNCTION-KONSTRUKTOR', "export const t = () => ''.constructor.constructor('return Date.now()')()", 'egenskapen constructor är inte tillåten'],
    ['PROTO', 'export const t = (x: { __proto__: unknown }) => x.__proto__', 'egenskapen __proto__ är inte tillåten'],
    ['PROTOTYP', 'export const t = () => Number.prototype', 'egenskapen prototype är inte tillåten'],
    ['DESTRUKTURERING', 'export const t = () => {\n  const { constructor: c } = new Date(0)\n  return c\n}', 'egenskapen constructor är inte tillåten'],
    ['BERAKNAD-NYCKEL', "const k = 'construct' + 'or'\nexport const t = (x: object) => (x as never)[k]", 'beräknad egenskapsåtkomst får bara ha en sträng- eller talliteral'],
    ['GET-PROTOTYPE-OF', 'export const t = () => Object.getPrototypeOf(new Date(0))', 'Object.getPrototypeOf är inte tillåtet'],
    ['OBJECT-SOM-VARDE', 'export const t = () => Object', 'Object är inte tillåtet'],
    ['MATH-RANDOM', 'export const t = () => Math.random()', 'Math.random är inte tillåtet'],
    ['MATH-ALIAS', 'const M = Math\nexport const t = () => M.random()', 'Math är inte tillåtet'],
    ['SYMBOL-ITERATOR', 'export const t = () => Symbol.iterator', 'Symbol.iterator är inte tillåtet'],
    ['INTL', 'export const t = () => Intl.DateTimeFormat().format()', 'Intl är inte en tillåten global'],
    ['GETHOURS', 'export const t = (d: { getHours(): number }) => d.getHours()', 'egenskapen getHours är inte tillåten'],
    ['GETTIMEZONEOFFSET', 'export const t = (d: { getTimezoneOffset(): number }) => d.getTimezoneOffset()', 'egenskapen getTimezoneOffset är inte tillåten'],
    ['TOLOCALESTRING', 'export const t = (d: { toLocaleString(): string }) => d.toLocaleString()', 'egenskapen toLocaleString är inte tillåten'],
    ['TOSTRING', 'export const t = (d: object) => d.toString()', 'egenskapen toString är inte tillåten'],
    ['SKUGGAD-GLOBAL', 'export const t = (Intl: unknown) => Intl', 'Intl: lokal deklaration döljer en global'],
    ['GLOBALTHIS', 'export const t = () => new globalThis.Date()', 'globalThis är inte en tillåten global'],
    ['PERFORMANCE', 'export const t = () => performance.now()', 'performance är inte en tillåten global'],
    ['PROCESS', 'export const t = () => process.hrtime()', 'process är inte en tillåten global'],
    ['CRYPTO', 'export const t = () => crypto.randomUUID()', 'crypto är inte en tillåten global'],
    ['SETTIMEOUT', 'export const t = () => setTimeout(() => 0, 1)', 'setTimeout är inte en tillåten global'],
    ['FETCH', "export const t = () => fetch('https://example.invalid')", 'fetch är inte en tillåten global'],
    ['WEAKREF', 'export const t = () => new WeakRef({})', 'WeakRef är inte en tillåten global'],
    ['LAT-IMPORT', "export const t = () => import('@/lib/time/stockholm')", 'dynamisk import() är inte tillåten'],
    ['REQUIRE', "export const t = () => require('@/lib/time/stockholm')", 'require är inte en tillåten global'],
    ['STOCKHOLM-NOW', "import { currentStockholmCalendarDate } from '@/lib/time/stockholm'\nexport const t = () => currentStockholmCalendarDate()", INFRA_FEL],
    ['STOCKHOLM-NAMESPACE', "import * as tid from '@/lib/time/stockholm'\nexport const t = () => tid.addCalendarDays('2026-01-01', 1)", INFRA_FEL],
    ['STOCKHOLM-REEXPORT', "export * from '@/lib/time/stockholm'", INFRA_FEL],
    // Runda 4.
    ['SKUGGAD-MATH', 'export function s(Math: number) {\n  return Math\n}', 'Math: lokal deklaration döljer en global'],
    ['SKUGGAD-OBJECT', "import { toInstant as Object } from '../defineRule'\nexport const t = Object", 'Object: lokal deklaration döljer en global'],
    ['SKUGGAD-CATCH', 'export const t = () => {\n  try {\n    return 1\n  } catch (Math) {\n    return Math\n  }\n}', 'Math: lokal deklaration döljer en global'],
    ['SKUGGAD-DESTRUKTURERING', 'const { a: JSON } = { a: 1 }\nexport const t = JSON', 'JSON: lokal deklaration döljer en global'],
    ['MALLSTRANG', 'export const t = () => `${new Date(0)}`', DATE_FEL],
    ['STRING-AV-DATE', 'export const t = (d: Date) => String(d)', DATE_FEL],
    ['ZONLOS-NEW-DATE', "export const t = () => new Date('2026-12-30T23:30')", DATE_FEL],
    ['STOCKHOLM-ZONLOS', "import { stockholmDateForInstant } from '@/lib/time/stockholm'\nexport const t = () => stockholmDateForInstant('2026-12-30T23:30')", INFRA_FEL],
    ['OBJECT-ENTRIES-TILLDELNING', 'Object.entries = () => []', 'tilldelning till en egenskap på det globala objektet Object är inte tillåten'],
    ['DELETE-GLOBAL', 'export const t = () => delete (Math as never as { PI?: number }).PI', 'tilldelning till en egenskap på det globala objektet Math är inte tillåten'],
    ['GETTER', 'export const o = {\n  get x() {\n    return 1\n  },\n}', 'getters och setters är inte tillåtna i regelfiler'],
    ['SETTER', 'export const o = {\n  set x(v: number) {},\n}', 'getters och setters är inte tillåtna i regelfiler'],
    ['LOCALECOMPARE', "export const t = () => 'a'.localeCompare('b')", 'egenskapen localeCompare är inte tillåten'],
    ['TOLOCALEUPPERCASE', "export const t = () => 'a'.toLocaleUpperCase()", 'egenskapen toLocaleUpperCase är inte tillåten'],
    ['STACK', "export const t = () => new Error('x').stack", 'egenskapen stack är inte tillåten'],
    ['NEW-TARGET', 'export function f() {\n  return new.target\n}', 'new.target är inte tillåtet'],
    ['IMPORT-META', 'export const t = () => import.meta', 'import.meta är inte tillåtet'],
    ['REGEL-IMPORTERAR-REGEL', "import z from '../frist/Z04L-FRIST'\nexport const t = z", 'regelfiler får bara importera betrodd infrastruktur, inte ../frist/Z04L-FRIST'],
  ]

  it.each(bypasses)('nekar kringgående av renhetsspärren: %s', (namn, kod, fel) => {
    const file = `kvittens/HJALP-${namn}.ts`
    const violations = withFixture((root) => write(root, file, `${kod}\n`))
    expect(hit(violations, file, fel), violations.join('\n')).toBe(true)
  })

  it('godtar de befintliga reglerna, fristberäkningen och registret', () => {
    expect(checkSources(ROOT)).toEqual([])
  })

  it('godtar infrastrukturens hjälpfunktioner, Instant och tillåtna globala namn i en regelfil', () => {
    const file = 'kvittens/HJALP-RENT.ts'
    const violations = withFixture((root) =>
      write(
        root,
        file,
        "import { instant, type Instant } from '../defineRule'\nimport { beraknaFrist } from '../fristberakning'\nexport const t = (at: Instant): Instant => beraknaFrist(at, 3, 'kalenderdagar', 'sfs1930_173')\nexport const d = instant('2026-01-01T00:00:00Z').epochMs + Math.max(1, 2)\n",
      ),
    )
    // Bara AST-fel (<fil>:<rad>:) räknas; filen är ingen regel och ger därför ett annat fel.
    expect(violations.filter((v) => /^\S+:\d+: /.test(v) && v.startsWith(`${RULES}/${file}:`))).toEqual([])
    expect(violations).toContain(`${RULES}/${file}: default-export saknas eller är inte skapad med defineRule`)
  })

  it('nekar andra filtyper, symlänkar och okänd kategori', () => {
    const violations = withFixture((root, ack) => {
      write(root, 'kvittens/REGEL.tsx', ack)
      write(root, 'kvittens/REGEL.js', 'module.exports = {}\n')
      write(root, 'kvittens/REGEL.mts', ack)
      symlinkSync(path.join(root, RULES, 'kvittens', `${ACK}.ts`), path.join(root, RULES, 'kvittens', 'LANK.ts'))
      write(root, `okand/${ACK}.ts`, ack)
    })
    for (const file of ['REGEL.tsx', 'REGEL.js', 'REGEL.mts']) {
      expect(violations).toContain(`${RULES}/kvittens/${file}: bara .ts-filer är tillåtna`)
    }
    expect(violations).toContain(`${RULES}/kvittens/LANK.ts: symlänkar är inte tillåtna`)
    expect(violations).toContain(`${RULES}/okand/${ACK}.ts: okänd kategori okand`)
  })

  it('kräver källor för varje avvikelse', () => {
    const violations = withFixture((root) => {
      const file = path.join(root, RULES, 'frist', `${Z04L}.ts`)
      writeFileSync(file, readFileSync(file, 'utf8').replace('avvikelser: [avvikelse24Timmar]', 'avvikelser: [{ ...BARA_Z03L, kallor: [] }]'))
    })
    expect(violations.join('\n')).toContain('period 2 har en avvikelse utan källor')
  })
})

describe('infrastrukturens tidshantering', () => {
  it('stockholmDatum är strikt och avvisar zonlösa strängar', () => {
    expect(stockholmDatum('2026-12-30T23:30:00Z')).toBe('2026-12-31')
    expect(stockholmDatum(new Date('2026-12-30T22:59:59.999Z'))).toBe('2026-12-30')
    expect(stockholmDatum(instant('2026-12-30T23:00:00Z'))).toBe('2026-12-31')
    expect(() => stockholmDatum('2026-12-30T23:30')).toThrow('ediel_rule_invalid_instant:2026-12-30T23:30')
  })

  it('instant ger en fryst Instant som toInstant godtar, men inte en efterlikning', () => {
    const tid = instant('2026-12-31T00:30:00.123456+01:00')
    expect(tid).toEqual({ epochMs: Date.parse('2026-12-30T23:30:00.123Z'), iso: '2026-12-30T23:30:00.123Z' })
    expect(Object.isFrozen(tid)).toBe(true)
    expect(toInstant(tid).toISOString()).toBe('2026-12-30T23:30:00.123Z')
    expect(() => toInstant({ epochMs: 0, iso: '1970-01-01T00:00:00.000Z' })).toThrow('ediel_rule_invalid_instant')
  })
})

describe('toInstant', () => {
  it.each([
    ['2026-12-30T23:30:00Z', '2026-12-30T23:30:00.000Z'],
    ['2026-12-30T23:30Z', '2026-12-30T23:30:00.000Z'],
    ['2026-12-31T00:30:00+01:00', '2026-12-30T23:30:00.000Z'],
    ['2026-12-30T23:30:00.5Z', '2026-12-30T23:30:00.500Z'],
    ['2026-12-30T23:30:00.123456+00:00', '2026-12-30T23:30:00.123Z'], // mikrosekunder från PostgREST
    ['2028-02-29T12:00:00Z', '2028-02-29T12:00:00.000Z'],
    ['2026-12-31T12:00:00+14:00', '2026-12-30T22:00:00.000Z'],
    ['2026-12-30T12:00:00-12:00', '2026-12-31T00:00:00.000Z'],
  ])('godtar %s', (value, expected) => {
    expect(toInstant(value).toISOString()).toBe(expected)
  })

  it('godtar en giltig Date och returnerar en kopia', () => {
    const date = new Date('2026-12-30T23:30:00Z')
    const copy = toInstant(date)
    expect(copy).toEqual(date)
    expect(copy).not.toBe(date)
  })

  it.each([
    '2026-02-30T12:00:00Z',
    '2027-02-29T12:00:00Z',
    '2026-04-31T12:00:00Z',
    '2026-13-01T12:00:00Z',
    '2026-00-10T12:00:00Z',
    '2026-12-30T24:00:00Z',
    '2026-12-30T23:60:00Z',
    '2026-12-30T23:30:60Z',
    '2026-12-30T23:30:00.1234567Z',
    '2026-12-30T23:30:00.Z',
    '2026-12-30T23:30:00+24:00',
    '2026-12-30T23:30:00+14:01',
    '2026-12-30T23:30:00+15:00',
    '2026-12-30T23:30:00-12:01',
    '2026-12-30T23:30:00-13:00',
    '2026-12-30T23:30:00+01:60',
    '2026-12-30T23:30',
    '2026-12-30',
    '2026-12-30 23:30:00Z',
    '',
  ])('avvisar strängen %j', (value) => {
    expect(() => toInstant(value)).toThrow('ediel_rule_invalid_instant')
  })

  // Värdena skapas i testet: vitest kan inte formatera Object.create(Date.prototype) som testnamn.
  const ickeTidpunkter: ReadonlyArray<readonly [string, () => unknown]> = [
    ['null', () => null],
    ['undefined', () => undefined],
    ['0', () => 0],
    ['ett tal i millisekunder', () => 1_700_000_000_000],
    ['true', () => true],
    ['false', () => false],
    ['ett tomt objekt', () => ({})],
    ['en tom lista', () => []],
    ['en ogiltig Date', () => new Date('ogiltig')],
    ['ett objekt med Symbol.toStringTag Date', () => ({ [Symbol.toStringTag]: 'Date', getTime: () => 0 })],
    ['Object.create(Date.prototype)', () => Object.create(Date.prototype)],
  ]

  it.each(ickeTidpunkter)('avvisar %s', (_namn, skapa) => {
    expect(() => toInstant(skapa())).toThrow('ediel_rule_invalid_instant')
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
    expect(text).toContain('Källor: P-05-LUCKA, VD01-CAL, Rättnings- och byggplan')
    expect(text).toContain('Övrig källa: Rättnings- och byggplan för Gridex OPS som Ediel-ombud (godkänd av ägaren 2026-12-07)')
    expect(text).toContain('Citat: Z04L: 24 h för bara Z03L, från 2026-12-31.')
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
    expect(text).toContain('Källor: Z04L-Z04LK-CONFIRM-3D, EIFS-D-11-06-001.')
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
