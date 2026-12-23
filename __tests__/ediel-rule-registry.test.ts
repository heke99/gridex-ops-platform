// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { instant, stockholmDatum, toInstant } from '@/lib/ediel/rules/tid'

const require = createRequire(import.meta.url)
const { checkEdielRuleRegistry, checkSources } = require('../scripts/check-ediel-rule-registry.cjs') as {
  checkEdielRuleRegistry: (root?: string) => string[]
  checkSources: (root?: string) => string[]
}
const { editionHashOf, loadRules } = require('../scripts/generate-ediel-rule-index.cjs') as {
  editionHashOf: (rules: readonly unknown[], sources: unknown) => string
  loadRules: (root: string) => { sources: unknown; entries: Array<{ rule: { id: string }; genererad?: boolean }> }
}

const ROOT = path.resolve(__dirname, '..')
const RULES = 'lib/ediel/rules'
const ACK = 'ACK-FRIST-30MIN'
const Z04L = 'Z04L-FRIST'
const AKTIV = { utlosandeVariant: 'Z03L', z03lStatus: 'aktiv' } as const

// Laddordning: registret (och därmed regelfilerna) importeras först när
// registerkontrollen är grön, så att underkänd regelkod aldrig körs.
const forhandskontroll = checkEdielRuleRegistry(ROOT)
if (forhandskontroll.length) throw new Error(`Registerkontrollen är röd:\n${forhandskontroll.join('\n')}`)
const { editionHash, evaluateRule, explainRule, getRule, param, rulesForStage } = await import('@/lib/ediel/rules/registry')
const { ALL_RULES } = await import('@/lib/ediel/rules/index.generated')
const { KATEGORIER, STEG } = await import('@/lib/ediel/rules/defineRule')
const { beraknaFrist, fristUtfall, utvardera } = await import('@/lib/ediel/rules/utvarderare/frist')

afterEach(() => {
  vi.useRealTimers()
})

// Varje fixtur kör hela kontrollen, också de cirka 35 000 genererade reglerna.
describe('registerkontrollen (scripts/check-ediel-rule-registry.cjs)', { timeout: 60_000 }, () => {
  it('är grön för registret på grenen', () => {
    expect(forhandskontroll).toEqual([])
    expect(checkSources(ROOT)).toEqual([])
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
  const medId = (ack: string, id: string) => ack.replace(`id: '${ACK}'`, `id: '${id}'`)

  it('hittar dubbla id och inaktuellt index', () => {
    const violations = withFixture((root, ack) => write(root, `frist/${ACK}.ts`, ack))
    expect(violations).toContain(`${RULES}/kvittens/${ACK}.ts: id ${ACK} finns redan i ${RULES}/frist/${ACK}.ts`)
    expect(violations).toContain(`${RULES}/frist/${ACK}.ts: katalogen ska vara lika med kategori kvittens`)
    expect(violations).toContain(`${RULES}/index.generated.ts: inte aktuell, kör node scripts/generate-ediel-rule-index.cjs`)
  })

  it('godtar bara infrastrukturfiler och <kategori>/<ID>.ts', () => {
    const violations = withFixture((root, ack) => {
      write(root, `kvittens/nested/${ACK}.ts`, ack)
      write(root, 'ACK-I-ROTEN.ts', ack)
      write(root, 'calendar/HELG-REGEL.ts', ack)
      write(root, 'utvarderare/EGEN.ts', ack)
      write(root, 'kvittens/hjalp.ts', ack)
    })
    for (const relative of [
      `kvittens/nested/${ACK}.ts`,
      'ACK-I-ROTEN.ts',
      'calendar/HELG-REGEL.ts',
      'utvarderare/EGEN.ts',
      'kvittens/hjalp.ts',
    ]) {
      expect(violations).toContain(notAllowed(relative))
    }
  })

  it('kräver id lika med filnamnet och en känd utvärderare', () => {
    const violations = withFixture((root, ack) => {
      write(root, 'kvittens/ANNAT-ID.ts', medId(ack, 'ETT-TREDJE-ID'))
      write(root, 'kvittens/OKAND-UTV.ts', medId(ack, 'OKAND-UTV').replace("typ: 'frist'", "typ: 'finns-inte'"))
    })
    expect(violations).toContain(`${RULES}/kvittens/ANNAT-ID.ts: filnamnet ska vara lika med id ETT-TREDJE-ID`)
    expect(violations.join('\n')).toContain('OKAND-UTV: okänd utvärderare finns-inte')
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

  it('kräver källor för varje avvikelse', () => {
    const violations = withFixture((root, ack) => {
      write(
        root,
        'kvittens/AVVIKELSE-UTAN-KALLA.ts',
        medId(ack, 'AVVIKELSE-UTAN-KALLA').replace(
          "lage: 'logg',",
          "avvikelser: [{ vad: 'x', sakerhet: 'BESLUT', beslut: 'y', motivering: 'z', kallor: [] }],\n      lage: 'logg',",
        ),
      )
    })
    expect(violations.join('\n')).toContain('period 1 har en avvikelse utan källor')
  })

  it('hittar importer av registret och importer utanför lib/ediel/rules i infrastrukturen', () => {
    const violations = withFixture((root) => {
      const file = path.join(root, RULES, 'tid.ts')
      writeFileSync(file, `import './registry'\nimport '@/lib/ediel/specRegistry'\n${readFileSync(file, 'utf8')}`)
    })
    expect(violations).toContain(`${RULES}/tid.ts:1: importerar registret (cirkulärt beroende)`)
    expect(violations).toContain(`${RULES}/tid.ts:2: importerar @/lib/ediel/specRegistry utanför ${RULES}`)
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
    expect(violations).toContain(`${RULES}/okand/${ACK}.ts: katalogen ska vara lika med kategori kvittens`)
  })

  it('godtar en ny regelfil som bara är data', () => {
    const file = 'kvittens/NY-REGEL.ts'
    const violations = withFixture((root, ack) => write(root, file, medId(ack, 'NY-REGEL')))
    expect(violations.filter((v) => v.startsWith(`${RULES}/${file}:`))).toEqual([])
  })

  // Regelfiler är data. Varje tidigare kringgående, och några nya, stoppas av
  // regeln "bara literaler" eller av kravet på exakt import och export.
  const IMPORT = "import { defineRule } from '../defineRule'\n"
  const iRegel = (uttryck: string) => `${IMPORT}export default defineRule({ id: 'X', x: ${uttryck} })\n`
  const sats = (kod: string) => `${IMPORT}${kod}\nexport default defineRule({ id: 'X' })\n`
  const kringgaenden: ReadonlyArray<readonly [string, string]> = [
    // Runda 1–3: klocka, konstruktorer och globala namn.
    ['DATE-NOW', iRegel('Date.now()')],
    ['NEW-DATE', iRegel('new Date()')],
    ['NEW-DATE-UTAN-PARENTESER', iRegel('new Date')],
    ['DATE-ANROP', iRegel('Date()')],
    ['DATE-ELEMENT', iRegel("Date['now']()")],
    ['DATE-FLERA-ARGUMENT', iRegel('new Date(2026, 0, 1)')],
    ['REFLECT-CONSTRUCT', iRegel('Reflect.construct(Date, [])')],
    ['ALIAS', sats('const D = Date')],
    ['EXTENDS-DATE', sats('class K extends Date {}')],
    ['KONSTRUKTOR', iRegel('new Date(0).constructor.now()')],
    ['FUNCTION-KONSTRUKTOR', iRegel("''.constructor.constructor('return 1')()")],
    ['PROTOTYP', iRegel('Number.prototype')],
    ['GET-PROTOTYPE-OF', iRegel('Object.getPrototypeOf(1)')],
    ['MATH-RANDOM', iRegel('Math.random()')],
    ['INTL', iRegel('Intl.DateTimeFormat().format()')],
    ['GLOBALTHIS', iRegel('globalThis')],
    ['PERFORMANCE', iRegel('performance.now()')],
    ['PROCESS-UPTIME', iRegel('process.uptime()')],
    ['CRYPTO', iRegel('crypto.randomUUID()')],
    ['LAT-IMPORT', iRegel("import('node:fs')")],
    ['REQUIRE', iRegel("require('node:fs')")],
    ['IMPORT-META', iRegel('import.meta')],
    ['NEW-TARGET', sats('function f() { return new.target }')],
    ['STOCKHOLM-IMPORT', `import { stockholmDateForInstant } from '@/lib/time/stockholm'\n${iRegel('1')}`],
    ['TOINSTANT-IMPORT', `import { toInstant } from '../tid'\n${iRegel('1')}`],
    ['REGEL-IMPORTERAR-REGEL', `import z from '../frist/Z04L-FRIST'\n${iRegel('1')}`],
    ['NAMESPACE-IMPORT', "import * as d from '../defineRule'\nexport default d.defineRule({ id: 'X' })\n"],
    ['IMPORT-ALIAS', "import { defineRule as Object } from '../defineRule'\nexport default Object({ id: 'X' })\n"],
    // Runda 4: skuggning, tilldelning, getters och strängomvandling.
    ['SKUGGAD-MATH', sats('function s(Math: number) { return Math }')],
    ['SKUGGAD-CATCH', sats('try { void 0 } catch (Math) { void Math }')],
    ['MALLSTRANG', iRegel('`${new Date(0)}`')],
    ['STRING-AV-DATE', iRegel('String(new Date(0))')],
    ['ZONLOS-NEW-DATE', iRegel("new Date('2026-12-30T23:30')")],
    ['OBJECT-ENTRIES-TILLDELNING', sats('Object.entries = () => []')],
    ['GETTER', iRegel('{ get y() { return 1 } }')],
    ['SETTER', iRegel('{ set y(v: number) { void v } }')],
    ['LOCALECOMPARE', iRegel("'a'.localeCompare('b')")],
    ['STACK', iRegel("new Error('x').stack")],
    // Runda 5: destrukturering, alias-tilldelning och fler källor.
    ['FUNCTION-VIA-DESTRUKTURERING', sats('let F: unknown\n;({ constructor: F } = () => 0)')],
    ['ALIAS-TILLDELNING', sats('const N = Number\nN.isInteger = () => true')],
    // Nya former som regeln "bara literaler" stoppar.
    ['PILFUNKTION', iRegel('() => 1')],
    ['FUNKTION', iRegel('function () { return 1 }')],
    ['METOD', iRegel('{ m() { return 1 } }')],
    ['SPRIDNING-OBJEKT', iRegel('{ ...{ a: 1 } }')],
    ['SPRIDNING-LISTA', iRegel('[...[1]]')],
    ['BERAKNAD-NYCKEL', iRegel("{ ['a' + 'b']: 1 }")],
    ['KORTFORM', sats('const a = 1').replace("{ id: 'X' }", "{ id: 'X', a }")],
    ['IDENTIFIERARE', iRegel('NaN')],
    ['MALL-MED-UTTRYCK', iRegel('`${1}`')],
    ['PROTO-NYCKEL', iRegel('{ __proto__: { a: 1 } }')],
    ['AS-UTTRYCK', iRegel("'a' as const")],
    ['BINART-UTTRYCK', iRegel('1 + 1')],
    ['VILLKOR', iRegel('true ? 1 : 2')],
    ['TYPARGUMENT', `${IMPORT}export default defineRule<never>({ id: 'X' })\n`],
    ['TVA-EXPORTER', `${IMPORT}export default defineRule({ id: 'X' })\nexport const y = 1\n`],
    ['INGEN-EXPORT', IMPORT],
    ['EXPORT-AV-VARIABEL', `${IMPORT}const r = defineRule({ id: 'X' })\nexport default r\n`],
    ['IMPORTATTRIBUT', `import { defineRule } from '../defineRule' with { type: 'json' }\nexport default defineRule({ id: 'X' })\n`],
    ['TVA-IMPORTER', `${IMPORT}${IMPORT}export default defineRule({ id: 'X' })\n`],
  ]

  it('avvisar en regelfil med syntaxfel', () => {
    const file = 'kvittens/SYNTAXFEL.ts'
    const violations = withFixture((root) => write(root, file, `${IMPORT}export default defineRule({ id: 'X', x: [1, }) )\n`))
    expect(violations.some((v) => v.startsWith(`${RULES}/${file}: regelfilen kan inte tolkas`))).toBe(true)
  })

  it.each([
    ['helgflytt', "helgflytt: 'ingen'", "helgflytt: 'alltid'", 'okänd helgflytt alltid'],
    ['säkerhet', "sakerhet: 'KÄLLA'", "sakerhet: 'GISSNING'", 'har okänd säkerhet GISSNING'],
    ['läge', "lage: 'logg'", "lage: 'tyst'", 'har okänt läge tyst'],
    ['riktning', "riktning: 'bada'", "riktning: 'runt'", 'okänd riktning runt'],
    ['enhet', "enhet: 'minuter'", "enhet: 'veckor'", 'okänd enhet veckor'],
    ['langd', 'langd: 30', 'langd: 10001', 'langd ska vara ett heltal mellan 0 och 10000 minuter'],
  ])('validerar %s vid körning', (_namn, fran, till, fel) => {
    const violations = withFixture((root, ack) => write(root, `kvittens/${ACK}.ts`, ack.replace(fran, till)))
    expect(violations.join('\n')).toContain(fel)
  })

  it.each(kringgaenden)('stoppar regelfilen %s', (namn, kod) => {
    const file = `kvittens/${namn}.ts`
    const violations = withFixture((root) => write(root, file, kod))
    const traffar = violations.filter((v) => v.startsWith(`${RULES}/${file}:`))
    expect(traffar.length, violations.join('\n')).toBeGreaterThan(0)
    expect(traffar.every((v) => /bara literaler|regelfilen får bara|nyckeln __proto__/.test(v)), traffar.join('\n')).toBe(true)
  })
})

describe('låst infrastruktur', () => {
  it('KATEGORIER och STEG är frysta', () => {
    expect(Object.isFrozen(KATEGORIER)).toBe(true)
    expect(Object.isFrozen(STEG)).toBe(true)
  })

  it('reglerna är frysta data utan funktioner', () => {
    for (const rule of ALL_RULES) {
      expect(Object.isFrozen(rule)).toBe(true)
      expect(Object.isFrozen(rule.perioder[0].params)).toBe(true)
      expect(JSON.parse(JSON.stringify(rule))).toEqual(rule)
    }
  })

  it('fristUtfall godtar bara en Instant som infrastrukturen har skapat', () => {
    const fejk = { epochMs: 0, iso: '1970-01-01T00:00:00.000Z' } as never
    expect(() => fristUtfall(fejk, null, null)).toThrow('ediel_rule_invalid_instant')
    expect(fristUtfall(instant('2026-12-31T00:00:00Z'), '2026-12-30T23:00:00Z', null)).toMatchObject({ status: 'pass' })
  })

  it('frist kastar för okänd enhet och för lång frist', () => {
    const at = instant('2026-12-31T00:00:00Z')
    expect(() => beraknaFrist(at, 1, 'veckor' as never, 'ingen')).toThrow('ediel_rule_invalid_deadline:okänd enhet veckor')
    expect(() => beraknaFrist(at, 401, 'kalenderdagar', 'ingen')).toThrow('ediel_rule_invalid_deadline:')
    expect(() => beraknaFrist(at, 10_001, 'minuter', 'ingen')).toThrow('ediel_rule_invalid_deadline:')
    expect(beraknaFrist(at, 10_000, 'minuter', 'ingen').iso).toBe('2027-01-06T22:40:00.000Z')
  })

  it('frist läser bara egna faktafält, aldrig via prototypen', () => {
    const rule = getRule(ACK)
    const at = instant('2026-12-31T09:00:00+01:00')
    const arvd = Object.create({ kvitteradAt: '2026-12-31T08:10:00Z' }) as Record<string, unknown>
    expect(utvardera(rule, arvd, rule.perioder[0].params, at).status).toBe('pending')
    const utanPrototyp = Object.assign(Object.create(null) as Record<string, unknown>, { kvitteradAt: '2026-12-31T08:10:00Z' })
    expect(evaluateRule(ACK, utanPrototyp, '2026-12-31T09:00:00+01:00').utfall.status).toBe('pass')
  })

  it('kopierar fakta: Date blir Instant, indata ändras inte och funktioner avvisas', () => {
    const at = '2026-12-31T09:00:00+01:00'
    const fakta = { kvitteradAt: new Date('2026-12-31T08:20:00Z') as unknown, extra: { lista: [1] } }
    expect(evaluateRule(ACK, fakta, at).utfall.status).toBe('pass')
    expect(Object.isFrozen(fakta)).toBe(false)
    expect(Object.isFrozen(fakta.extra)).toBe(false)
    expect(() => evaluateRule(ACK, { kvitteradAt: () => '2026-12-31T08:20:00Z' }, at)).toThrow('ediel_rule_invalid_facts:ACK-FRIST-30MIN')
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
  const { sources, entries } = loadRules(ROOT)
  // Utgåvan omfattar handskrivna och genererade regler (lib/ediel/rules/generated).
  const genererade = entries.filter((entry) => entry.genererad).map((entry) => entry.rule)
  const alla = [...ALL_RULES, ...genererade]

  it('täcker regler, perioder och källkod och är deterministisk', () => {
    expect(editionHash()).toMatch(/^[0-9a-f]{64}$/)
    expect(editionHashOf(alla, sources)).toBe(editionHash())
    expect(editionHashOf([...alla].reverse(), sources)).toBe(editionHash())
    // De genererade reglerna ingår genom generated/manifest.json (sha256 per fil) i källtexten.
    const annatManifest = (sources as [string, string][]).map(([file, hash]) => [file, file.endsWith('generated/manifest.json') ? '1'.repeat(64) : hash])
    expect(editionHashOf(alla, annatManifest)).not.toBe(editionHash())
    const changed = alla.map((rule) =>
      rule.id === ACK ? { ...rule, perioder: [{ ...(rule as (typeof ALL_RULES)[number]).perioder[0], params: { langd: 31, enhet: 'minuter' } }] } : rule,
    )
    expect(editionHashOf(changed, sources)).not.toBe(editionHash())
    const files = sources as [string, string][]
    expect(files.map(([file]) => file)).toEqual(
      expect.arrayContaining([
        `${RULES}/tid.ts`,
        `${RULES}/utvarderare/frist.ts`,
        `${RULES}/calendar/sfs1930_173.ts`,
        `${RULES}/frist/${Z04L}.ts`,
        `${RULES}/kvittens/${ACK}.ts`,
      ]),
    )
    const evaluateChanged = files.map(([file, hash]) => [file, file.endsWith(`${Z04L}.ts`) ? '0'.repeat(64) : hash])
    expect(editionHashOf(alla, evaluateChanged)).not.toBe(editionHash())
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

  // De handskrivna reglerna (ursprung: handskriven); de genererade prövas i ediel-rules-generated.test.ts.
  it('väljer regler efter steg, scope och giltighet', () => {
    const ids = (rules: readonly { id: string }[]) => rules.map((rule) => rule.id)
    const h = { ursprung: 'handskriven' } as const
    expect(ids(rulesForStage('bevakning', { ...h, familj: 'PRODAT', variant: 'Z04L', roll: 'DDQ', riktning: 'tar_emot' }, at))).toEqual([Z04L])
    expect(ids(rulesForStage('bevakning', { ...h, familj: 'PRODAT', roll: 'DGI' }, at))).toEqual(['AGT-OMTEST-FRIST', 'KVITTENS-PATAL-FRIST', 'Z14-SVAR-FRIST'])
    expect(ids(rulesForStage('bevakning', { ...h, riktning: 'skickar' }, at))).toEqual(['AGT-OMTEST-FRIST', 'E73-INTERN-SVARSFRIST', 'KVITTENS-PATAL-FRIST'])
    // Frister utan datumgräns (steg 6, spår 6a) gäller också före 2026.
    expect(ids(rulesForStage('bevakning', h, '2025-06-01T12:00:00+02:00'))).toEqual(['AGT-OMTEST-FRIST', 'AI-LISTA-TACKNING', 'E73-INTERN-SVARSFRIST', 'E73-SVAR-DATA', 'KVITTENS-PATAL-FRIST', 'Z02-SVAR-FRIST', 'Z06F-MATMETOD-FRIST', 'Z10M-FRIST', 'Z14-SVAR-FRIST'])
    expect(ids(rulesForStage('kvittens', { ...h, familj: 'APERAK', riktning: 'skickar', roll: 'OMBUD' }, at))).toEqual([ACK])
    // Spår 6a (version och sändfönster) och spår 6c (kodlistekontroller när Gridex bygger Z03, Z09 och Z13, läge logg).
    expect(ids(rulesForStage('sandning', h, at))).toEqual([
      'E73-TIDIGAST-FRIST', 'PRODAT-SAND-226-ENTYDIG', 'PRODAT-SAND-Z03-217-KOD', 'PRODAT-SAND-Z09-217-KOD', 'PRODAT-SAND-Z13-222-KOD', 'PRODAT-SAND-Z13-506-KOD',
      'PRODAT-VERSION-SAND', 'Z03C-SANDFONSTER-L', 'Z03C-SANDFONSTER-LK', 'Z03L-SANDFONSTER', 'Z03LK-SANDFONSTER', 'Z08H-SANDFONSTER', 'Z09FG-SANDFONSTER', 'Z13-UPPREPNING-FRIST', 'Z13V-STARTFONSTER', 'Z13VH-PERIODFONSTER',
    ])
    expect(ids(rulesForStage('sandning', { ...h, familj: 'PRODAT', variant: 'Z13VH', roll: 'DGI' }, at))).toEqual(['PRODAT-SAND-Z13-222-KOD', 'PRODAT-SAND-Z13-506-KOD', 'PRODAT-VERSION-SAND', 'Z13-UPPREPNING-FRIST', 'Z13VH-PERIODFONSTER'])
  })

  it('tar med genererade regler utan filter, i id-ordning', () => {
    const ids = (rules: readonly { id: string }[]) => rules.map((rule) => rule.id)
    const alla = ids(rulesForStage('bevakning', { familj: 'PRODAT', variant: 'Z04L', roll: 'DDQ', riktning: 'tar_emot' }, at))
    expect(alla).toContain(Z04L)
    expect(alla.length).toBeGreaterThan(1)
    expect(alla).toEqual([...alla].sort())
    const genererade = ids(rulesForStage('bevakning', { ursprung: 'genererad', familj: 'PRODAT', variant: 'Z04L', roll: 'DDQ', riktning: 'tar_emot' }, at))
    expect(genererade).not.toContain(Z04L)
    expect([...genererade, Z04L].sort()).toEqual(alla)
  })
})

describe('explainRule', () => {
  it('förklarar Z04L efter periodbytet på svenska', () => {
    const text = explainRule(Z04L, '2026-12-31T12:00:00+01:00')
    expect(text).toContain('Regel Z04L-FRIST: Frist för Z04L efter Z03L')
    expect(text).toContain('Vad regeln är: Om leverantörsbytet godkänns ')
    expect(text).toContain('Vad den gör: ')
    expect(text).toContain('När den gäller 2026-12-31: perioden från och med 2026-12-31 tills vidare, läge aktiv')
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
