// ediel-rule: ACK-FRIST-30MIN, FK-PF-Z01L-240
// Genererade regler ur regelmatrisen (steg 6, spår A): scripts/generate-ediel-rules.cjs
// skriver lib/ediel/rules/generated/*.json med manifest, och registret läser dem.
// Prövar --check (genererat = incheckat), torrkörning med bara granskade overrides,
// att overrides utan granskare eller källa vägras, att UTANFÖR aldrig tas med,
// sammanslagningen av 26.A och 27.A, ID-schemat och att handskrivna regler vinner vid ID-krock.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(__dirname, '..')
const GENERATOR = path.join(ROOT, 'scripts', 'generate-ediel-rules.cjs')
const RULES = 'lib/ediel/rules'

type Regel = {
  id: string
  kategori: string
  steg: string
  alias?: string[]
  scope: { familj: string[]; meddelanden: string[]; varianter?: string[]; roller: string[]; riktning: string }
  perioder: Array<{ giltigFran: string | null; giltigTill: string | null; sakerhet: string; lage: string; matrisId: string[]; params: Record<string, unknown>; avvikelser?: unknown[] }>
}
type Resultat = { fel: string[]; varningar: string[]; filer?: Map<string, string>; manifest?: { regler: { antal: number; perKategori: Record<string, number>; sammanslagna26A27A: number } } }
const generator = require('../scripts/generate-ediel-rules.cjs') as {
  generate: (opts: { root?: string; exportArg?: string | null; overridesDir?: string }) => Resultat
  diffGenerated: (root: string, filer: Map<string, string>) => string[]
  UNLOCKED_EXPORT: string
}
const index = require('../scripts/generate-ediel-rule-index.cjs') as {
  generatedDataHashOf: (rules: readonly unknown[]) => string
  loadRules: (root: string) => { entries: Array<{ rule: Regel; genererad?: boolean; file: string }>; collisions: Array<{ id: string; handskriven: string; genererad: string }>; violations: string[] }
}
const { checkSources } = require('../scripts/check-ediel-rule-registry.cjs') as { checkSources: (root?: string) => string[] }

const registry = await import('@/lib/ediel/rules/registry')
const format = await import('@/lib/ediel/rules/generatedFormat')
const manifest = JSON.parse(readFileSync(path.join(ROOT, RULES, 'generated', 'manifest.json'), 'utf8')) as {
  kalla: { last: boolean; sha256: string; versionsId: string }
  regler: { antal: number; perKategori: Record<string, number> }
  tacktaAvHandskrivnaRegler: Array<{ matrisId: string; regel: string }>
}

const tmp: string[] = []
afterEach(() => {
  for (const dir of tmp.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'gridex-ediel-generated-'))
  tmp.push(dir)
  return dir
}

/** De genererade reglerna i ett resultat, expanderade ur den kompakta formen. */
function regler(resultat: Resultat): Regel[] {
  expect(resultat.fel).toEqual([])
  const idx = JSON.parse(resultat.filer!.get('index.json')!) as { kalla: { versionsId: string; sha256: string }; filer: Array<{ fil: string }> }
  return idx.filer.flatMap(({ fil }) => {
    const kompakt = JSON.parse(resultat.filer!.get(fil)!) as Parameters<typeof format.expandera>[1] & { regler: Parameters<typeof format.expandera>[0][] }
    return kompakt.regler.map((r) => format.expandera(r, kompakt, idx.kalla) as unknown as Regel)
  })
}

function kor(args: string[]) {
  return spawnSync(process.execPath, [GENERATOR, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 })
}

/** Rad i matrisexportens format med rimliga standardvärden. */
function rad(over: Record<string, unknown>): Record<string, unknown> {
  return {
    sakerhet: 'KÄLLA',
    sakerhet_grund: '',
    lucka: [],
    typ: 'regel',
    flik: 'Flöden och byggregler',
    meddelande: 'Z03L',
    variant: '',
    falt: '',
    giltig_fran: '',
    giltig_till: '',
    roll: 'DDQ tar emot (N → EH)',
    riktning: 'tar emot',
    regel: 'Regeltext',
    forvantat_beteende: 'Förväntat beteende',
    testfall: '',
    kalla_dokument: 'P 26.A r4',
    kalla_sida: 's. 1',
    kalla_citat: 'Citat',
    citat_typ: '',
    provar_regel: '',
    kolumner: {},
    utgava: '',
    ansvar: '',
    gridex_del: '',
    hantering: '',
    kallkategori: 'extern',
    andringar_v55: [],
    ...over,
  }
}

/** Skriver en liten export (EXPORT_v57.json + datafil med sha256) och returnerar katalogen. */
function fixtureExport(rader: Record<string, unknown>[], { last = true } = {}): string {
  const dir = tempDir()
  const gz = gzipSync(Buffer.from(rader.map((r) => JSON.stringify(r)).join('\n') + '\n'))
  writeFileSync(path.join(dir, 'data.jsonl.gz'), gz)
  writeFileSync(
    path.join(dir, 'EXPORT_v57.json'),
    JSON.stringify({
      versions_id: 'test',
      last,
      status: last ? 'låst' : 'väntar på granskning',
      filer: { 'data.jsonl.gz': { sha256: createHash('sha256').update(gz).digest('hex'), rader: rader.length } },
      facit: { fil: 'data.jsonl.gz', ta_med: ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA'], ta_inte_med: ['INFO', 'PROV', 'UTANFÖR'] },
    }),
  )
  return dir
}

function overrides(lista: unknown[]): string {
  const dir = tempDir()
  writeFileSync(path.join(dir, 'test.json'), JSON.stringify({ overrides: lista }))
  return dir
}

const granskad = {
  granskare: ['Granskare A'],
  kalla: { dokument: 'P 27.A r1', avsnitt: '§2.2 s. 17', citat: 'Ordagrant citat.' },
  motivering: 'Prövad mot källan.',
}

describe('generatorn mot incheckat (scripts/generate-ediel-rules.cjs)', () => {
  it('--check: generated/ är exakt vad generatorn ger', { timeout: 120_000 }, () => {
    const result = kor(['--check'])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('är aktuell')
  })

  it('torrkörning med bara granskade overrides går grönt och skriver inget', { timeout: 120_000 }, () => {
    const result = kor(['--torr'])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('Torrkörning OK')
    expect(result.stdout).toContain('Inget skrevs')
  })

  it('manifestet anger källans sha256, olåst export och antal per kategori', () => {
    expect(manifest.kalla.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(typeof manifest.kalla.last).toBe('boolean')
    const summa = Object.values(manifest.regler.perKategori).reduce((a, b) => a + b, 0)
    expect(summa).toBe(manifest.regler.antal)
    expect(registry.allGeneratedRuleIds()).toHaveLength(manifest.regler.antal - registry.ruleIdCollisions().length)
  })

  it('en ändrad genererad fil fångas av --check-jämförelsen', { timeout: 120_000 }, () => {
    const resultat = generator.generate({ root: ROOT })
    expect(resultat.fel).toEqual([])
    const filer = new Map(resultat.filer!)
    const [namn, text] = [...filer.entries()].find(([n]) => n !== 'manifest.json' && n !== 'index.json')!
    filer.set(namn, text.replace('"s":"', '"s":"x'))
    expect(generator.diffGenerated(ROOT, filer)).toEqual([`${RULES}/generated/${namn}: inte aktuell`])
  })
})

// Every generator.generate() call transpiles and loads all handwritten rule files to
// find their matrix IDs (scripts/generate-ediel-rules.cjs handskrivnaMatrisrader); the
// rule tree grew to 136 files in steg 6-13. Locally 0.2-0.7 s per test, but under the
// coverage E2E run two tests with 3-4 generate() calls exceeded vitest's default 5 s.
describe('urval, sammanslagning och ID-schema', { timeout: 60_000 }, () => {
  // Den lilla provmatrisen har inga kopplingar till raderna i den låsta v57-exporten.
  const generateFixture = (exportArg: string) => generator.generate({ root: ROOT, exportArg, overridesDir: tempDir() })
  const X26 = rad({ id: 'P26-X-01', befintligt_id: 'P26-X-01', flik: 'PRODAT per undertyp', rad: 10, utgava: '26.A r4', giltig_fran: '2026-04-01', giltig_till: '2027-03-31' })
  const X27 = rad({ id: 'P27-X-01', befintligt_id: 'P27-X-01', flik: 'PRODAT 27A per undertyp', rad: 11, utgava: '27.A r1', giltig_fran: '2027-04-01', kalla_dokument: 'P 27.A r1' })

  it('slår ihop likadana 26.A- och 27.A-rader till en regel med två perioder', () => {
    const [regel] = regler(generateFixture(fixtureExport([X26, X27])))
    expect(regel.id).toBe('P26-X-01')
    expect(regel.perioder.map((p) => [p.giltigFran, p.giltigTill, p.matrisId])).toEqual([
      ['2026-04-01', '2027-03-31', ['P26-X-01']],
      ['2027-04-01', null, ['P27-X-01']],
    ])
    expect(regel.alias).toEqual(['befintligt:P26-X-01', 'befintligt:P27-X-01'])
  })

  it('parar luckrader för energidelning (Z1nV, 26.A) med sina 27.A-rader (Z1nS)', () => {
    const ed = { flik: 'Fält vid energidelning', falt: '311', roll: 'DDQ och DGI (nämns i raden)', riktning: 'ej angiven' }
    const v = rad({ ...ed, id: 'P26-E2SE6A-Z13V-311-MEDD-ED', befintligt_id: 'P26-E2SE6A-Z13V-311-MEDD-ED', rad: 7, meddelande: 'Z13V', utgava: '26.A r4', giltig_fran: '2027-01-01', giltig_till: '2027-03-31', lucka: ['L-V55-27A-09'], regel: 'Fält 311 i Z13V', forvantat_beteende: 'S17' })
    const s = rad({ ...ed, id: 'P27-E2SE7A-Z13S-311-MEDD', befintligt_id: 'P27-E2SE7A-Z13S-311-MEDD', rad: 575, meddelande: 'Z13S', utgava: '27.A r1', giltig_fran: '2027-04-01', regel: 'Fält 311 i Z13S', forvantat_beteende: 'S19' })
    const resultat = generateFixture(fixtureExport([v, s]))
    const [regel, ...ovriga] = regler(resultat)
    expect(ovriga).toEqual([])
    expect(regel.id).toBe('P26-E2SE6A-Z13V-311-MEDD-ED')
    expect(regel.scope.meddelanden).toEqual(['Z13S', 'Z13V'])
    expect(regel.perioder.map((p) => p.matrisId[0])).toEqual(['P26-E2SE6A-Z13V-311-MEDD-ED', 'P27-E2SE7A-Z13S-311-MEDD'])
    expect(resultat.manifest!.regler).toMatchObject({ parade26A27AEnergidelning: 1 })
    // Utan lucka paras raden inte; saknas 27.A-raden varnar generatorn.
    expect(regler(generateFixture(fixtureExport([{ ...v, lucka: [] }, s])))).toHaveLength(2)
    expect(generateFixture(fixtureExport([v])).varningar.join()).toContain('saknar en 27.A-rad')
  })

  it('slår inte ihop olika regeltext eller överlappande perioder', () => {
    const annan = regler(generateFixture(fixtureExport([X26, { ...X27, regel: 'Annan text' }])))
    expect(annan.map((r) => r.id).sort()).toEqual(['P26-X-01', 'P27-X-01'])
    const overlapp = regler(generateFixture(fixtureExport([{ ...X26, giltig_till: '2027-04-14' }, X27])))
    expect(overlapp).toHaveLength(2)
  })

  it('tar bara med facit.ta_med och vägrar en UTANFÖR-rad i datafilen', () => {
    const urval = regler(generateFixture(fixtureExport([X26, rad({ id: 'INFO-1', befintligt_id: 'INFO-1', sakerhet: 'INFO', rad: 2 }), rad({ id: 'PROV-1', befintligt_id: 'PROV-1', sakerhet: 'PROV', rad: 3 })])))
    expect(urval.map((r) => r.id)).toEqual(['P26-X-01'])
    const utanfor = generateFixture(fixtureExport([X26, rad({ id: 'U-1', befintligt_id: 'U-1', sakerhet: 'UTANFÖR', rad: 4 })]))
    expect(utanfor.fel).toEqual(['matrisraden U-1 är UTANFÖR men ligger i datafilen'])
    const okand = generateFixture(fixtureExport([rad({ id: 'Q-1', befintligt_id: 'Q-1', sakerhet: 'TROLIG', rad: 5 })]))
    expect(okand.fel).toEqual(['matrisraden Q-1 har okänd säkerhet TROLIG'])
  })

  it('vägrar en export vars datafil inte har exportens sha256', () => {
    const dir = fixtureExport([X26])
    writeFileSync(path.join(dir, 'data.jsonl.gz'), gzipSync(Buffer.from(JSON.stringify(X27) + '\n')))
    expect(() => generateFixture(dir)).toThrow('ediel_rules_export_sha256')
  })

  it('varnar "olåst" när exporten inte är låst', () => {
    expect(generateFixture(fixtureExport([X26], { last: false })).varningar.join()).toContain('olåst')
    expect(generateFixture(fixtureExport([X26])).varningar).toEqual([])
  })

  it('ID: unikt och giltigt befintligt_id, annars ankare ur flik och rad', () => {
    const ids = regler(
      generator.generate({
        root: ROOT,
        overridesDir: tempDir(),
        exportArg: fixtureExport([
          rad({ id: 'A-1', befintligt_id: 'DUBBEL', flik: 'Kvittens och fel', rad: 7, regel: 'Ett' }),
          rad({ id: 'A-2', befintligt_id: 'DUBBEL', flik: 'Kvittens och fel', rad: 8, regel: 'Två' }),
          rad({ id: 'FK-U/S02', befintligt_id: 'FK-U/S02', flik: 'Fältkatalog DDQ DGI', rad: 9, typ: 'fält' }),
          rad({ id: 'R-ALLM-X-001', befintligt_id: 'OM, SYS-01', flik: 'Beslut 2026-12-05', rad: 3, sakerhet: 'GRIDEX', kalla_citat: '', kalla_dokument: '', kallkategori: 'gridex', sakerhet_grund: 'Gridex val.' }),
          rad({ id: 'B-1', befintligt_id: 'Ö-ÄNDRAD', flik: 'Ändringar v55', rad: 1, regel: 'Tre' }),
          rad({ id: 'B-2', befintligt_id: '', flik: 'Ändringar v55', rad: 1, regel: 'Fyra' }),
        ]),
      }),
    )
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((r) => [r.id, r.kategori, r.alias ?? []])
    const ankare = (rowId: string) => createHash('sha256').update(rowId).digest('hex').slice(0, 8).toUpperCase()
    expect(ids).toEqual(
      [
        ['MX-KVITTENS-OCH-FEL-R7', 'kvittens', ['befintligt:DUBBEL']],
        ['MX-KVITTENS-OCH-FEL-R8', 'kvittens', ['befintligt:DUBBEL']],
        ['MX-FALTKATALOG-DDQ-DGI-R9', 'falt', ['befintligt:FK-U/S02']],
        ['MX-BESLUT-2026-12-05-R3', 'process', []],
        [`MX-ANDRINGAR-V55-R1-${ankare('B-1')}`, 'process', ['befintligt:Ö-ÄNDRAD']],
        [`MX-ANDRINGAR-V55-R1-${ankare('B-2')}`, 'process', []],
      ].sort(),
    )
  })
})

describe('overrides', { timeout: 60_000 }, () => {
  const rader = [rad({ id: 'O-1', befintligt_id: 'O-1', rad: 1 }), rad({ id: 'O-2', befintligt_id: 'O-2', rad: 2, regel: 'Annan' })]

  it.each([
    ['med ofullständig regeltext', { ...granskad, andring: { regeltext: { beskrivning: 'Ny text', gor: ' ' } } }, 'regeltext kräver'],
    ['utan granskare', { ...granskad, granskare: [] }, 'granskare saknas'],
    ['utan källa', { ...granskad, kalla: { dokument: 'P', avsnitt: '', citat: 'x' } }, 'källa saknas'],
    ['utan motivering', { ...granskad, motivering: ' ' }, 'motivering saknas'],
    ['med okänd ändring', { ...granskad, andring: { okand: 1 } }, 'okänd ändring okand'],
    ['med alias utan namnrymd', { ...granskad, andring: { alias: ['P-05'] } }, 'alias ska ha namnrymden'],
  ])('vägrar en override %s', (_namn, override, fel) => {
    const resultat = generator.generate({ root: ROOT, exportArg: fixtureExport(rader), overridesDir: overrides([{ matrisId: 'O-1', andring: { lage: 'aktiv' }, ...override }]) })
    expect(resultat.fel.join('\n')).toContain(fel)
    expect(resultat.filer).toBeUndefined()
  })

  it('vägrar en override för en matrisrad som inte finns', () => {
    const resultat = generator.generate({ root: ROOT, exportArg: fixtureExport(rader), overridesDir: overrides([{ matrisId: 'FINNS-INTE', andring: { lage: 'aktiv' }, ...granskad }]) })
    expect(resultat.fel.join('\n')).toContain('matrisraden finns inte i exporten')
  })

  it('binder det nya ägarbeslutet till enbart nätägare och behåller den granskade källan', () => {
    const rule = registry.getRule('V55-BESLUT-UTILTS-SMIME')
    expect(rule.beskrivning).toContain('UTILTS till nätägare kräver alltid TLS')
    expect(rule.beskrivning).toContain('endast vid registrerad bilateral överenskommelse')
    expect(rule.beskrivning).toContain('PRODAT kräver fortsatt TLS och certifikat')
    expect(rule.gor).toContain('Stoppa utskicket utan TLS')
    expect(rule.gor).toContain('giltigt mottagarcertifikat')
    expect(rule.perioder[0].kalla.dokument).toContain('2026-12-28')
    expect(JSON.stringify(rule.perioder[0].avvikelser)).toContain('3.1, s. 20–21')
    const result = generator.generate({ root: ROOT, exportArg: fixtureExport(rader) })
    expect(result.fel.join()).toContain('override för V55-BESLUT-UTILTS-SMIME')
  })

  it('tillämpar en granskad override och belägger den i perioden', () => {
    const resultat = generator.generate({
      root: ROOT,
      exportArg: fixtureExport(rader),
      overridesDir: overrides([
        { matrisId: 'O-1', andring: { lage: 'aktiv', alias: ['mp:P-05'], vidFel: { typ: 'ERC', kod: '41', beskrivning: 'ERC 41.' } }, ...granskad },
        { matrisId: 'O-2', andring: { utelamna: true }, ...granskad },
      ]),
    })
    const [regel] = regler(resultat)
    expect(regel.id).toBe('O-1')
    expect(regel.perioder[0].lage).toBe('aktiv')
    expect(regel.alias).toEqual(['befintligt:O-1', 'mp:P-05'])
    expect(regel.perioder[0].avvikelser).toHaveLength(1)
    expect(JSON.stringify(regel.perioder[0].avvikelser)).toContain('Granskare A')
  })
})

describe('registret läser de genererade reglerna', () => {
  const at = '2027-06-01T12:00:00+02:00'

  it('getRule, explainRule och evaluateRule täcker en genererad regel med två perioder', () => {
    const regel = registry.getRule('FK-PF-Z01L-240')
    expect(registry.ruleOrigin('FK-PF-Z01L-240')).toBe('genererad')
    expect(regel.perioder).toHaveLength(2)
    expect(Object.isFrozen(regel.perioder[0])).toBe(true)
    expect(registry.periodAt('FK-PF-Z01L-240', '2027-03-31T12:00:00+02:00').matrisId).toEqual(['FK-PF-Z01L-240'])
    expect(registry.periodAt('FK-PF-Z01L-240', at).matrisId).toEqual(['FK-P27-PF-Z01L-240'])
    const text = registry.explainRule('FK-PF-Z01L-240', at)
    expect(text).toContain('Regel FK-PF-Z01L-240:')
    expect(text).toContain('Ursprung: genererad ur regelmatrisen')
    expect(text).toContain('Matris-ID: FK-P27-PF-Z01L-240.')
    expect(registry.explainRule('FK-PF-Z01L-240', at)).toBe(text)
    const resultat = registry.evaluateRule('FK-PF-Z01L-240', {}, at)
    expect(resultat.utfall).toEqual({ status: 'pending', detalj: { orsak: 'matrisrad_utan_korbar_kontroll' } })
    expect(resultat.period.lage).toBe('logg')
    expect(resultat.editionHash).toBe(registry.editionHash())
  })

  it('alias med namnrymd: matris: och befintligt:', () => {
    expect(registry.resolveRuleAlias('matris:FK-P27-PF-Z01L-240')).toEqual(['FK-PF-Z01L-240'])
    expect(registry.resolveRuleAlias('befintligt:FK-P27-PF-Z01L-240')).toEqual(['FK-PF-Z01L-240'])
    expect(registry.resolveRuleAlias('matris:EIFS-D-01-04-002')).toEqual(['ACK-FRIST-30MIN'])
    expect(registry.resolveRuleAlias('FK-PF-Z01L-240')).toEqual([])
  })

  it('matrisrader som en handskriven regel anger genereras inte och står i manifestet', () => {
    const tackta = manifest.tacktaAvHandskrivnaRegler
    expect(tackta.map((t) => t.matrisId)).toEqual(expect.arrayContaining(['EIFS-D-01-04-002']))
    expect(tackta.find((t) => t.matrisId === 'EIFS-D-01-04-002')?.regel).toBe('ACK-FRIST-30MIN')
    // Undantaget: fältkrav som behålls fast en handskriven regel anger alla radens celler
    // (fältkatalogen v57, "inget fältkrav försvinner"). De raderna finns både handskrivet och genererat.
    const behallna = new Set(((manifest as { faltkravBehallnaTrotsHandskrivenRegel?: { matrisId: string }[] }).faltkravBehallnaTrotsHandskrivenRegel ?? []).map((t) => t.matrisId))
    for (const { matrisId } of tackta) {
      const ursprung = registry.resolveRuleAlias(`matris:${matrisId}`).map((id) => registry.ruleOrigin(id))
      if (behallna.has(matrisId)) expect([...new Set(ursprung)].sort(), matrisId).toEqual(['genererad', 'handskriven'])
      else expect(ursprung.every((u) => u === 'handskriven'), matrisId).toBe(true)
    }
    expect([...behallna].every((id) => tackta.some((t) => t.matrisId === id))).toBe(true)
    // UTILTS fält 206 (steg 10:s offsetregel) och fälten 262, 510 och 507b som steg 10:s loggregler anger. Steg 8: fält 203 (UTILTS-MOTT-203-UNIK).
    expect([...behallna].sort()).toEqual(['FK-U-F-050-1-07/S02', 'FK-U-F-050-1-07/S03', 'FK-U-F-050-1-11/S02', 'FK-U-F-050-1-11/S03', 'FK-U-F-051-1-13/S03', 'FK-U-F-051-1-14/S03', 'FK-U-F-052-1-14/S03', 'FK-U-F-053-1-07/E31', 'FK-U-F-053-1-07/E66', 'FK-U-F-053-1-07/S05', 'FK-U-F-054-1-06/E31', 'FK-U-F-054-1-06/E66', 'FK-U-F-054-1-06/S05', 'FK-U-F-054-1-06/S07', 'FK-U-F-055-1-06/E31', 'FK-U-F-055-1-06/S05', 'FK-U-F-055-1-07/E31', 'FK-U-F-055-1-07/S05'])
  })

  it('genererade regler importeras inte statiskt: indexet och registret läser inga JSON-filer', () => {
    const indexText = readFileSync(path.join(ROOT, RULES, 'index.generated.ts'), 'utf8')
    expect(indexText).not.toMatch(/require\(|import [^\n]*\.json/)
    const registerText = readFileSync(path.join(ROOT, RULES, 'registry.ts'), 'utf8')
    expect(registerText).not.toMatch(/from '[^']*\.json'|require\(/)
    const fsText = readFileSync(path.join(ROOT, RULES, 'generatedFs.ts'), 'utf8')
    expect(fsText).toContain("process.getBuiltinModule('node:fs')")
  })

  it('handskrivna regler ligger kvar som handskrivna; okända id kastar', () => {
    expect(registry.ruleOrigin('ACK-FRIST-30MIN')).toBe('handskriven')
    expect(registry.allGeneratedRuleIds()).not.toContain('ACK-FRIST-30MIN')
    expect(() => registry.getRule('FINNS-INTE-I-REGISTRET')).toThrow('ediel_rule_unknown')
    expect(() => registry.ruleOrigin('FINNS-INTE-I-REGISTRET')).toThrow('ediel_rule_unknown')
  })

  it('inga genererade regler ur INFO, PROV eller UTANFÖR', () => {
    const sakerheter = new Set<string>()
    for (const id of registry.allGeneratedRuleIds()) for (const period of registry.getRule(id).perioder) sakerheter.add(period.sakerhet)
    expect([...sakerheter].sort()).toEqual(['BESLUT', 'GRIDEX', 'HÄRLEDD', 'KÄLLA', 'LUCKA'])
  })
})

describe('ID-krock: den handskrivna regeln vinner och krocken rapporteras', () => {
  it('loadRules hoppar över den genererade regeln och returnerar krocken', () => {
    const root = tempDir()
    cpSync(path.join(ROOT, RULES), path.join(root, RULES), { recursive: true, filter: (src) => !src.includes(`${path.sep}generated${path.sep}`) })
    mkdirSync(path.join(root, 'lib/time'), { recursive: true })
    cpSync(path.join(ROOT, 'lib/time/stockholm.ts'), path.join(root, 'lib/time/stockholm.ts'))
    const mall = registry.getRule('FK-PF-Z01L-240')
    const kalla = { versionsId: 'test', sha256: 'a'.repeat(64) }
    const fil = { kategori: 'falt' as const, familj: ['PRODAT' as const] }
    const regler = ['ACK-FRIST-30MIN', 'EGEN-GENERERAD'].map((id) => format.kompaktera({ ...mall, id, alias: [`befintligt:${id}`] }, fil.familj))
    const text = JSON.stringify({ ...fil, schema: format.KOMPAKT_SCHEMA, regler })
    const expanderade = regler.map((r) => format.expandera(r, fil, kalla))
    const indexText = JSON.stringify({
      schema: format.INDEX_SCHEMA,
      kalla,
      generatedDataHash: index.generatedDataHashOf(expanderade),
      filer: [{ fil: 'test.01.json', kategori: 'falt', steg: [mall.steg], ids: ['ACK-FRIST-30MIN', 'EGEN-GENERERAD'] }],
    })
    writeFileSync(path.join(root, RULES, 'generated', 'test.01.json'), text)
    writeFileSync(path.join(root, RULES, 'generated', 'index.json'), indexText)
    const sha = (t: string) => createHash('sha256').update(t).digest('hex')
    writeFileSync(
      path.join(root, RULES, 'generated', 'manifest.json'),
      JSON.stringify({ filer: [{ fil: 'test.01.json', regler: 2, sha256: sha(text) }, { fil: 'index.json', regler: 0, sha256: sha(indexText) }] }),
    )
    const { entries, collisions, violations } = index.loadRules(root)
    expect(violations).toEqual([])
    expect(collisions).toEqual([{ id: 'ACK-FRIST-30MIN', handskriven: `${RULES}/kvittens/ACK-FRIST-30MIN.ts`, genererad: `${RULES}/generated/test.01.json` }])
    expect(entries.filter((e) => e.rule.id === 'ACK-FRIST-30MIN').map((e) => e.genererad ?? false)).toEqual([false])
    expect(entries.filter((e) => e.genererad).map((e) => e.rule.id)).toEqual(['EGEN-GENERERAD'])
  })

  it('registerkontrollen förbjuder require() och filläsning utanför generatedFs.ts', () => {
    const root = tempDir()
    cpSync(path.join(ROOT, RULES), path.join(root, RULES), { recursive: true, filter: (src) => !src.includes(`${path.sep}generated${path.sep}`) })
    mkdirSync(path.join(root, 'lib/time'), { recursive: true })
    cpSync(path.join(ROOT, 'lib/time/stockholm.ts'), path.join(root, 'lib/time/stockholm.ts'))
    expect(checkSources(root)).toEqual([])
    const tid = path.join(root, RULES, 'tid.ts')
    writeFileSync(tid, `${readFileSync(tid, 'utf8')}\nexport const x = require('./generated/a.json')\nexport const y = process.getBuiltinModule('node:fs')\n`)
    const fel = checkSources(root).join('\n')
    expect(fel).toContain('require() är inte tillåtet i rules/')
    expect(fel).toContain('bara generatedFs.ts får läsa filsystemet')
  })
})
