// Regelmatris v56 (omgång 21): ägarbesluten Ä4 och Ä12 och avvikelserna från spår 6a/6b.
// Prövar att exporten stämmer med filerna, att rättelserna i omgång 21 håller i datat,
// och att ett ombygge med alla kontroller i v56_kontroller.py ger exakt de incheckade filerna.
// Exporten är låst efter godkänd oberoende granskning och publicerad under quality/sources/ediel-regelmatris-v56/.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

type Rad = {
  id: string
  sakerhet: string
  giltig_fran: string
  giltig_till: string
  utgava: string
  regel: string
  forvantat_beteende: string
  testfall: string
  kalla_dokument: string
  kalla_sida: string
  kalla_citat: string
  sakerhet_grund: string
  falt: string | number
  kolumner: Record<string, unknown> | null
  andringar_v56: string[]
}
type Fil = { sha256: string; byte: number; rader?: number }
type Export = {
  versions_id: string
  last: boolean
  status: string
  kalla: { bas: { versions_id: string; sha256: string } }
  filer: Record<string, Fil>
  kontroller: Record<string, number>
  kontroller_v56: string[]
  kontroller_ok: boolean
}

const ROOT = path.resolve(__dirname, '..')
const AUDIT = path.join(ROOT, 'quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56')
const SOURCES55 = path.join(ROOT, 'quality/sources/ediel-regelmatris-v55')
const SOURCES56 = path.join(ROOT, 'quality/sources/ediel-regelmatris-v56')

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const lasJsonl = <T>(file: string) =>
  gunzipSync(readFileSync(file))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T)

const exporten = JSON.parse(readFileSync(path.join(AUDIT, 'EXPORT_v56.json'), 'utf8')) as Export
const rader = lasJsonl<Rad>(path.join(AUDIT, 'regler_v56.jsonl.gz'))
const perId = new Map(rader.map((rad) => [rad.id, rad]))
const rad = (id: string) => {
  const hittad = perId.get(id)
  if (!hittad) throw new Error(`rad saknas: ${id}`)
  return hittad
}
const radtext = (r: Rad) =>
  [r.regel, r.forvantat_beteende, r.testfall, ...Object.values(r.kolumner ?? {}).map(String)].join(' ')
const gallerNagonDag = (r: Rad, fran: string, till: string) =>
  (!r.giltig_fran || r.giltig_fran <= till) && (!r.giltig_till || r.giltig_till >= fran)

describe('regelmatris v56: export', () => {
  it('bygger på den låsta v55 och har alla kontroller noll', () => {
    const v55 = JSON.parse(readFileSync(path.join(SOURCES55, 'EXPORT_v55.json'), 'utf8')) as Export
    expect(exporten.kalla.bas.versions_id).toBe(v55.versions_id)
    expect(exporten.kalla.bas.sha256).toBe(v55.filer['regler_v55.jsonl.gz'].sha256)
    expect(exporten.kontroller_ok).toBe(true)
    expect(Object.entries(exporten.kontroller).filter(([, antal]) => antal !== 0)).toEqual([])
    expect(Object.keys(exporten.kontroller).length).toBeGreaterThanOrEqual(38)
    expect(exporten.kontroller_v56.length).toBeGreaterThanOrEqual(7)
    expect(exporten.versions_id).toBe(`regelmatris-v56-omg21-${exporten.filer['regler_v56.jsonl.gz'].sha256.slice(0, 12)}`)
    expect(exporten.last).toBe(true)
    expect(exporten.status).toBe('låst')
    expect(exporten.kontroller_v56).toContain('utilts_kodlista_513_309')
  })

  it('kopian under quality/sources är identisk med granskningskatalogens', () => {
    expect(readFileSync(path.join(SOURCES56, 'EXPORT_v56.json'))).toEqual(readFileSync(path.join(AUDIT, 'EXPORT_v56.json')))
    for (const namn of ['regler_v56.jsonl.gz', 'regler_v56_meta.json']) {
      expect(sha256(path.join(SOURCES56, namn)), namn).toBe(exporten.filer[namn].sha256)
    }
  })

  it('filerna i granskningskatalogen har exportens sha256 och storlek', () => {
    const avvikelser = Object.entries(exporten.filer).flatMap(([namn, fil]) => {
      const sokvag = path.join(AUDIT, namn)
      if (!existsSync(sokvag)) return [`${namn}: saknas`]
      return sha256(sokvag) === fil.sha256 && statSync(sokvag).size === fil.byte ? [] : [`${namn}: avviker`]
    })
    expect(avvikelser).toEqual([])
    expect(rader.length).toBe(exporten.filer['regler_v56.jsonl.gz'].rader)
    expect(new Set(rader.map((r) => r.id)).size).toBe(rader.length)
  })
})

describe('regelmatris v56: ägarbesluten Ä4 och Ä12', () => {
  it('Ä4: Z04A-BILAT-CLARIFICATION är delad i anvisning t.o.m. 2027-06-30 och sistahand från 2027-07-01', () => {
    const a = rad('Z04A-BILAT-CLARIFICATION')
    const b = rad('Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01')
    expect([a.giltig_fran, a.giltig_till]).toEqual(['', '2027-06-30'])
    expect([b.giltig_fran, b.giltig_till]).toEqual(['2027-07-01', ''])
    expect(a.regel).not.toMatch(/sistahandsleverantören tar över/)
    expect(a.regel).toMatch(/anvisad leverantör, och fel ger ERC 42 med A904 260/)
    expect(b.regel).toMatch(/sistahandsleverantören tar över/)
    expect(b.kalla_citat).toMatch(/s\.15/)
  })

  it('Ä12: ingen rad säger att Z04A "tas alltid emot" april–juni 2027, och prövningen av fält 260 står i de delade raderna', () => {
    const alltid = rader.filter(
      (r) =>
        r.sakerhet !== 'INFO' &&
        gallerNagonDag(r, '2027-04-01', '2027-06-30') &&
        radtext(r).includes('Z04A') &&
        /tas alltid emot|alltid tas emot|Rollbristen i 260 ger ingen avvisning/.test(radtext(r)),
    )
    expect(alltid.map((r) => r.id)).toEqual([])
    for (const id of [
      'MSG-P-Z04A',
      'Z04AZ25-R-A-BIL',
      'Z04AZ25-K-F260-A-ROLE',
      'Z04A-BILATERAL',
      'V32-AK-Z04A-OTHER-BILAT',
      'Svk5',
      'V32-WIRE-SYN-P26-Z04A',
    ]) {
      const r = rad(id)
      expect(r.giltig_till, id).toBe('2027-06-30')
      expect(radtext(r), id).toMatch(/mottagaren är anvisad leverantör/)
      expect(radtext(r), id).toMatch(/ERC 42 med A904 260/)
      expect(r.andringar_v56, id).toContain('Ä12')
    }
    const roll = rad('Z04AZ25-K-F260-A-ROLE')
    expect(roll.kolumner?.ERC).toBe('42')
    expect(roll.forvantat_beteende).toMatch(/⇒ ERC 42 med A904 260/)
  })

  it('Ä12: B4-grunden är ändrad och perioderna för fält 260 i Z04A ansluter', () => {
    for (const id of ['P27-PF-Z04A-260', 'P27-PF-Z04A-260-LUCKA', 'V32-S-01-LUCKA', 'Z04A-P27-ACK']) {
      expect(rad(id).sakerhet_grund, id).toMatch(/ändrat 2026-12-10 \(Ä12\)/)
    }
    expect(rader.filter((r) => r.sakerhet_grund.includes('fält 260 från 2027-07-01') && !r.sakerhet_grund.includes('Ä12'))).toEqual([])
    const tom = rad('P27-PF-Z04A-260-TOM-2027-06-30')
    const fran = rad('P27-PF-Z04A-260')
    expect([tom.giltig_fran, tom.giltig_till, fran.giltig_fran]).toEqual(['2027-04-01', '2027-06-30', '2027-07-01'])
  })
})

describe('regelmatris v56: spår 6a/6b och granskarnas punkter', () => {
  it('6B-01: saknat fält 313 i UTILTS ger ingen avvisning', () => {
    const fel = rader.filter((r) => r.id.startsWith('FK-U-') && radtext(r).includes('Saknas: negativt APERAK, A902=41, A904 313'))
    expect(fel.map((r) => r.id)).toEqual([])
    expect(String(rad('FK-U-F-054-1-04/E31').kolumner?.Felkod)).toMatch(/^Saknas: inget fel; ingen avvisning och ingen 41\/313/)
  })

  it('6B-02, 6B-03: citaten avser fält 502 respektive 312', () => {
    for (const id of ['FK-U-F-051-1-04/S02', 'FK-U-F-054-1-08/E31']) {
      expect(rad(id).kalla_citat, id).toMatch(/502 Phase\/Domain Skede/)
      expect(rad(id).kalla_citat, id).not.toMatch(/BGM\/C002\/1001 202/)
    }
    expect(rad('FK-U-F-053-1-05/E31').kalla_citat).toBe(
      'UNH/S009/0057 312 Version E5SE5A Aktuell samt föregående version (under en övergångstid på två veckor) är tillåtet.',
    )
  })

  it('6B-04, 6B-05: kodlistorna för 513 och 309 ur Bilaga 1', () => {
    expect(String(rad('FK-U-F-057-1-08/E31').kolumner?.['Tillåtna kodvärden'])).toMatch(/E17, E18, E19, E20/)
    expect(String(rad('FK-U-F-059-2-08/E66').kolumner?.['Tillåtna kodvärden'])).toMatch(/E26, E27, E28/)
  })

  it('6B-06, 6B-07, 6A: citat och källdokument', () => {
    expect(rad('V33-AK-HEAD-313-WRONG').kalla_citat).toMatch(/BGM\/4343 313 Kvittensbegäran AB, NA/)
    expect(rad('E14').kalla_citat).toMatch(/E10 Metering point not identifiable/)
    expect(rad('BD-01').kalla_dokument).toBe('T 24.A r7')
    expect(rad('Svk13').kalla_dokument).toBe('T 24.A r7; P 26.A r4')
    expect(radtext(rad('R-Z13V-X-001'))).not.toMatch(/deadlineSource/)
  })

  it('C-1, C-4, C-5, D-5, D-9', () => {
    for (const id of ['AP-PRODAT-UNH0057-MOTTAG-2027-04-14', 'FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14']) {
      expect(radtext(rad(id)), id).not.toMatch(/i aktuell profil/)
    }
    expect([rad('VE-02').giltig_till, rad('VE-02-FRAN-2027-01-01').giltig_fran]).toEqual(['2026-12-31', '2027-01-01'])
    expect(rad('DGI-PROFILE').forvantat_beteende).toMatch(/Från 1 april 2027 används E2SE7A/)
    expect(rad('FK-AP-PRODAT-UNH0057').utgava).toBe('26.A r4')
    expect(rad('V48-U02').sakerhet_grund).toMatch(/Ä13/)
  })

  it('varje ändrad rad har ändringsposter med samma fynd-id', () => {
    const tsv = readFileSync(path.join(AUDIT, 'ANDRINGAR_v56.tsv'), 'utf8').trim().split('\n').slice(1)
    const poster = new Map<string, Set<string>>()
    for (const line of tsv) {
      const [, radId, fynd] = line.split('\t')
      poster.set(radId, (poster.get(radId) ?? new Set()).add(fynd))
    }
    const avvikelser = rader.filter((r) => {
      const fynd = poster.get(r.id) ?? new Set<string>()
      return r.andringar_v56.length !== fynd.size || r.andringar_v56.some((f) => !fynd.has(f))
    })
    expect(avvikelser.map((r) => r.id)).toEqual([])
  })
})

describe('regelmatris v56: ombygge med alla kontroller', () => {
  const python = spawnSync('python3', ['--version'], { encoding: 'utf8' })
  const harPython = python.status === 0
  const iCi = process.env.CI === 'true' || process.env.CI === '1'

  // Lokalt utan python3 hoppas ombygget över; i CI krävs det.
  it.skipIf(!harPython && !iCi)(
    'bygg_v56.py --kontrollera ger exakt de incheckade filerna och alla kontroller OK',
    () => {
      expect(harPython, 'python3 saknas i CI').toBe(true)
      const korning = spawnSync('python3', ['-I', path.join(AUDIT, 'bygg_v56.py'), '--kontrollera'], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      })
      expect(korning.status, `${korning.stdout}\n${korning.stderr}`).toBe(0)
      const kontroller = [...korning.stdout.matchAll(/^kontroll (\S+) (.+)$/gm)]
      expect(kontroller.map(([, namn]) => namn).sort()).toEqual(Object.keys(exporten.kontroller).sort())
      expect(kontroller.filter(([, , utfall]) => utfall !== 'OK')).toEqual([])
      expect(korning.stdout).toContain(
        `ombygget är identiskt med de incheckade filerna (last: ${exporten.last ? 'true' : 'false'})`,
      )
    },
    600_000,
  )
})
