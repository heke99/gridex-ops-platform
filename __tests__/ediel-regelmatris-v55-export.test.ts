// Den låsta exporten av regelmatris v55 (omgång 20, steg 5 i rättningsplanen).
// Prövar att exporten är låst och oförändrad, att "klart när"-villkoren i steg 5 håller i datat,
// och att ett ombygge med alla kontroller i v55_kontroller.py ger exakt de incheckade filerna.
// Regelregistrets jämförelse går fortfarande mot v54 (ediel-rule-registry-matrix.test.ts) och flyttas i steg 6.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

type Rad = {
  id: string
  sakerhet: string
  flik: string
  giltig_fran: string | null
  giltig_till: string | null
  utgava: string
  regel: string
  forvantat_beteende: string
  testfall: string
  kalla_dokument: string
  kalla_sida: string
  kalla_citat: string
  sakerhet_grund: string
  kolumner: Record<string, unknown> | null
}
type Fil = { sha256: string; byte: number; rader?: number }
type Export = {
  versions_id: string
  last: boolean
  status: string
  filer: Record<string, Fil>
  kontroller: Record<string, number>
  kontroller_ok: boolean
  facit: { fil: string; ta_med: string[]; ta_inte_med: string[] }
}

const ROOT = path.resolve(__dirname, '..')
const AUDIT = path.join(ROOT, 'quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55')
const SOURCES = path.join(ROOT, 'quality/sources/ediel-regelmatris-v55')

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const lasJsonl = <T>(file: string) =>
  gunzipSync(readFileSync(file))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T)

const exporten = JSON.parse(readFileSync(path.join(SOURCES, 'EXPORT_v55.json'), 'utf8')) as Export
const rader = lasJsonl<Rad>(path.join(SOURCES, 'regler_v55.jsonl.gz'))
const radtext = (rad: Rad) =>
  [rad.regel, rad.forvantat_beteende, rad.testfall, ...Object.values(rad.kolumner ?? {}).map(String)].join(' ')

describe('regelmatris v55: låst export', () => {
  it('är låst, och alla byggets kontroller är noll', () => {
    expect(exporten.last).toBe(true)
    expect(exporten.status).toBe('låst')
    expect(exporten.kontroller_ok).toBe(true)
    expect(Object.entries(exporten.kontroller).filter(([, antal]) => antal !== 0)).toEqual([])
    expect(Object.keys(exporten.kontroller).length).toBeGreaterThanOrEqual(24)
    expect(exporten.versions_id).toBe(`regelmatris-v55-omg20-${exporten.filer['regler_v55.jsonl.gz'].sha256.slice(0, 12)}`)
  })

  it('filerna i granskningskatalogen har exportens sha256 och storlek', () => {
    const avvikelser = Object.entries(exporten.filer).flatMap(([namn, fil]) => {
      const sokvag = path.join(AUDIT, namn)
      if (!existsSync(sokvag)) return [`${namn}: saknas`]
      return sha256(sokvag) === fil.sha256 && statSync(sokvag).size === fil.byte ? [] : [`${namn}: avviker`]
    })
    expect(avvikelser).toEqual([])
  })

  it('kopian under quality/sources är identisk med granskningskatalogens', () => {
    expect(readFileSync(path.join(SOURCES, 'EXPORT_v55.json'))).toEqual(readFileSync(path.join(AUDIT, 'EXPORT_v55.json')))
    for (const namn of ['regler_v55.jsonl.gz', 'regler_v55_meta.json']) {
      expect(sha256(path.join(SOURCES, namn)), namn).toBe(exporten.filer[namn].sha256)
    }
    expect(rader.length).toBe(exporten.filer['regler_v55.jsonl.gz'].rader)
  })

  it('utdraget för regelregistret är hämtat ordagrant ur den låsta exporten', () => {
    const utdrag = JSON.parse(readFileSync(path.join(SOURCES, 'regelregister-utdrag.json'), 'utf8')) as {
      export: { sha256: string; antal: number }
      falt: (keyof Rad)[]
      saknas_i_v55: string[]
      rader: Rad[]
    }
    const v54 = JSON.parse(
      readFileSync(path.join(ROOT, 'quality/sources/ediel-regelmatris-v54/regelregister-utdrag.json'), 'utf8'),
    ) as { rader: { id: string }[] }
    const perId = new Map(rader.map((rad) => [rad.id, rad]))
    expect(utdrag.export.sha256).toBe(exporten.filer['regler_v55.jsonl.gz'].sha256)
    expect(utdrag.export.antal).toBe(rader.length)
    expect([...utdrag.rader.map((rad) => rad.id), ...utdrag.saknas_i_v55].sort()).toEqual(v54.rader.map((rad) => rad.id).sort())
    expect(utdrag.saknas_i_v55.filter((id) => perId.has(id))).toEqual([])
    for (const rad of utdrag.rader) {
      const hel = perId.get(rad.id)
      expect(hel, rad.id).toBeDefined()
      for (const falt of utdrag.falt) expect(rad[falt], `${rad.id}.${falt}`).toEqual(hel?.[falt])
    }
  })
})

describe('regelmatris v55: "klart när" i steg 5', () => {
  it('har unika id och ingen rad med nivån UTANFÖR', () => {
    expect(new Set(rader.map((rad) => rad.id)).size).toBe(rader.length)
    expect(rader.filter((rad) => rad.sakerhet === 'UTANFÖR').map((rad) => rad.id)).toEqual([])
    const nivaer = new Set([...exporten.facit.ta_med, ...exporten.facit.ta_inte_med])
    expect(rader.filter((rad) => !nivaer.has(rad.sakerhet)).map((rad) => rad.id)).toEqual([])
  })

  it('har inga omöjliga intervall och inga null-datum', () => {
    expect(rader.filter((rad) => rad.giltig_fran === null || rad.giltig_till === null).map((rad) => rad.id)).toEqual([])
    expect(
      rader.filter((rad) => rad.giltig_fran && rad.giltig_till && rad.giltig_fran > rad.giltig_till).map((rad) => rad.id),
    ).toEqual([])
  })

  it('har inga 26.A-rader utan slutdatum', () => {
    expect(
      rader
        .filter((rad) => rad.utgava === '26.A r4' && !(rad.giltig_till && rad.giltig_till <= '2027-03-31'))
        .map((rad) => rad.id),
    ).toEqual([])
  })

  it('har ingen rad med både "ingen kontroll" och krav på ERC 41/42', () => {
    // Samma negationsfilter som positiv_41_42 i v55_gemensamt.py.
    const negation = /(utan|inte|ingen|aldrig|ej|förbjud)[^.;|]{0,40}$/i
    const kraver = (text: string) =>
      [...text.matchAll(/ERC\s*(?:=\s*)?4[12]\b|\b4[12]\/(?:\d{3}|<)/g)].some(
        (m) => !negation.test(text.slice(Math.max(0, (m.index ?? 0) - 60), m.index)),
      )
    const ingenKontroll = rader.filter((rad) => /ingen kontroll/i.test(radtext(rad)))
    expect(ingenKontroll.filter((rad) => kraver(radtext(rad))).map((rad) => rad.id)).toEqual([])
    // De rader filtret undantar nämner ERC 41 bara som förbud (fält 237); ett nytt slags undantag ska synas här.
    const undantagna = ingenKontroll.filter((rad) => /ERC\s*(?:=\s*)?4[12]\b|\b4[12]\/(?:\d{3}|<)/.test(radtext(rad)))
    expect(undantagna.length).toBe(25)
    expect(undantagna.filter((rad) => !/^PF-Z\d\d[A-Z]{0,2}(-Z25)?-237$/.test(rad.id)).map((rad) => rad.id)).toEqual([])
  })

  it('daterar S19-varianten från 2027-04-01 och källbelägger varje KÄLLA- och HÄRLEDD-rad', () => {
    expect(
      rader
        .filter((rad) => rad.flik === 'Marknadsfält energidelning' && !((rad.giltig_fran ?? '') >= '2027-04-01'))
        .map((rad) => rad.id),
    ).toEqual([])
    expect(
      rader
        .filter((rad) => ['KÄLLA', 'HÄRLEDD'].includes(rad.sakerhet))
        .filter((rad) => !(rad.kalla_dokument.trim() && String(rad.kalla_sida).trim() && rad.kalla_citat.trim()))
        .map((rad) => rad.id),
    ).toEqual([])
  })
})

describe('regelmatris v55: ombygge med alla kontroller', () => {
  const python = spawnSync('python3', ['--version'], { encoding: 'utf8' })
  const harPython = python.status === 0
  const iCi = process.env.CI === 'true' || process.env.CI === '1'

  // Lokalt utan python3 hoppas ombygget över; i CI krävs det.
  it.skipIf(!harPython && !iCi)(
    'bygg_v55.py --kontrollera ger exakt de incheckade filerna och alla kontroller OK',
    () => {
      expect(harPython, 'python3 saknas i CI').toBe(true)
      const korning = spawnSync('python3', ['-I', path.join(AUDIT, 'bygg_v55.py'), '--kontrollera'], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      })
      expect(korning.status, `${korning.stdout}\n${korning.stderr}`).toBe(0)
      const kontroller = [...korning.stdout.matchAll(/^kontroll (\S+) (.+)$/gm)]
      expect(kontroller.map(([, namn]) => namn).sort()).toEqual(Object.keys(exporten.kontroller).sort())
      expect(kontroller.filter(([, , utfall]) => utfall !== 'OK')).toEqual([])
      expect(korning.stdout).toContain('ombygget är identiskt med de incheckade filerna (last: true)')
    },
    600_000,
  )
})
