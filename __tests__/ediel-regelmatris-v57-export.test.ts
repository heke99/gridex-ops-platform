// Regelmatris v57 (omgång 22): fältkatalogens 37 avvikande celler, ägarbesluten M-01, Z09B och G2-DGI-HOLD,
// beläggen för M-03–M-05 och de öppna frågorna till Svk/Ediel. Prövar exporten mot filerna, att ändringarna håller
// i datat och att ett ombygge med alla kontroller i bygg_v57.py ger exakt de incheckade filerna.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

type Rad = {
  id: string
  sakerhet: string
  sakerhet_grund: string
  regel: string
  hantering: string
  kalla_citat: string
  citat_typ: string
  kolumner: Record<string, unknown> | null
  andringar_v57: string[]
}
type Fil = { sha256: string; byte: number; rader?: number }
type Export = {
  versions_id: string
  last: boolean
  status: string
  kalla: { bas: { versions_id: string; sha256: string } }
  filer: Record<string, Fil>
  kontroller: Record<string, number>
  kontroller_ok: boolean
}
type Cell = { id?: string; kalla: string; katalog: string; matrisVarde?: string }

const ROOT = path.resolve(__dirname, '..')
const AUDIT = path.join(ROOT, 'quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57')
const SOURCES56 = path.join(ROOT, 'quality/sources/ediel-regelmatris-v56')
const SOURCES57 = path.join(ROOT, 'quality/sources/ediel-regelmatris-v57')
const LUCKOR = path.join(ROOT, 'quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json')

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const lasJsonl = <T>(file: string) =>
  gunzipSync(readFileSync(file))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T)

const exporten = JSON.parse(readFileSync(path.join(AUDIT, 'EXPORT_v57.json'), 'utf8')) as Export
const rader = lasJsonl<Rad>(path.join(AUDIT, 'regler_v57.jsonl.gz'))
const perId = new Map(rader.map((rad) => [rad.id, rad]))
const rad = (id: string) => {
  const hittad = perId.get(id)
  if (!hittad) throw new Error(`rad saknas: ${id}`)
  return hittad
}

describe('regelmatris v57: export', () => {
  it('bygger på den låsta v56, är låst och har alla kontroller noll', () => {
    const v56 = JSON.parse(readFileSync(path.join(SOURCES56, 'EXPORT_v56.json'), 'utf8')) as Export
    expect(exporten.kalla.bas.versions_id).toBe(v56.versions_id)
    expect(exporten.kalla.bas.sha256).toBe(v56.filer['regler_v56.jsonl.gz'].sha256)
    expect(exporten.kontroller_ok).toBe(true)
    expect(Object.entries(exporten.kontroller).filter(([, antal]) => antal !== 0)).toEqual([])
    expect(Object.keys(exporten.kontroller)).toContain('kat_37_celler')
    expect(exporten.versions_id).toBe(`regelmatris-v57-omg22-${exporten.filer['regler_v57.jsonl.gz'].sha256.slice(0, 12)}`)
    expect([exporten.last, exporten.status]).toEqual([true, 'låst'])
  })

  it('kopian under quality/sources är identisk med granskningskatalogens', () => {
    expect(readFileSync(path.join(SOURCES57, 'EXPORT_v57.json'))).toEqual(readFileSync(path.join(AUDIT, 'EXPORT_v57.json')))
    for (const namn of ['regler_v57.jsonl.gz', 'regler_v57_meta.json']) {
      expect(sha256(path.join(SOURCES57, namn)), namn).toBe(exporten.filer[namn].sha256)
    }
  })

  it('filerna i granskningskatalogen har exportens sha256 och storlek', () => {
    const avvikelser = Object.entries(exporten.filer).flatMap(([namn, fil]) => {
      const sokvag = path.join(AUDIT, namn)
      if (!existsSync(sokvag)) return [`${namn}: saknas`]
      return sha256(sokvag) === fil.sha256 && statSync(sokvag).size === fil.byte ? [] : [`${namn}: avviker`]
    })
    expect(avvikelser).toEqual([])
    expect(rader.length).toBe(exporten.filer['regler_v57.jsonl.gz'].rader)
    expect(new Set(rader.map((r) => r.id)).size).toBe(rader.length)
  })
})

describe('regelmatris v57: innehåll', () => {
  it('KAT: alla 37 avvikande celler har en rad; 33 källbelagda och 4 härledda', () => {
    const celler = (JSON.parse(readFileSync(LUCKOR, 'utf8')) as { celler: Cell[] }).celler.filter((c) => c.kalla === 'matris-logg')
    expect(celler).toHaveLength(37)
    const status = celler.map((c) => [rad(c.id ?? '').sakerhet, rad(c.id ?? '').kolumner?.['Status v57']].join('/'))
    expect(status.filter((s) => s === 'KÄLLA/KÄLLBELAGD')).toHaveLength(33)
    expect(status.filter((s) => s === 'HÄRLEDD/HÄRLEDD')).toHaveLength(4)
    for (const c of celler) {
      const r = rad(c.id ?? '')
      expect(r.kolumner?.Katalogvärde, c.id).toBe(c.katalog)
      expect(r.kolumner?.Matrisvärde, c.id).toBe(c.matrisVarde)
    }
    expect(rad('KAT-PRODAT-Z14-209').kalla_citat).toContain('"209 Object Id Anläggnings-id R R R R R R R R R - D R R"')
    expect(rad('KAT-UTILTS-S07-520-MAXIMUM-POWER-QUALITY').kolumner?.['Källans värde']).toBe('-')
    expect(rad('KAT-UTILTS-E31-520-METER-READING-QUALITY').sakerhet).toBe('HÄRLEDD')
  })

  it('ägarbesluten är rader med datum', () => {
    expect(rad('M01-APERAK-RFF-ORDNING').sakerhet).toBe('BESLUT')
    expect(rad('M01-APERAK-RFF-ORDNING').sakerhet_grund).toMatch(/2026-12-11/)
    expect(rad('R-ALLM-X-043-UNDANTAG').regel).toMatch(/återställning av balansansvar och i fallet efter sen Z04/)
    expect(rad('G2-DGI-HOLD-E50').regel).toMatch(/E50/)
    expect(rad('G2-DGI-HOLD-E50').regel).not.toMatch(/väntar på godkännande täcker inte/)
    expect(rad('G2-DGI-VANTANDE-HALLNING').sakerhet).toBe('BESLUT')
    expect(rad('G2-DGI-VANTANDE-HALLNING').regel).toMatch(/hålls internt/)
    expect(rad('G2-DGI-VANTANDE-HALLNING').sakerhet_grund).toMatch(/2026-12-11/)
    expect(rad('CTRL-APERAK-ORDER-P26-B5-05').sakerhet_grund).toMatch(/Ägarbeslut 2026-12-11 \(M-01, v57\)/)
  })

  it('öppna frågor till Svk/Ediel har frågetext och inget svar', () => {
    const oppna = rader.filter((r) => r.andringar_v57.includes('ÖPPEN') || r.id === 'M01-APERAK-RFF-ORDNING-FRAGA')
    expect(oppna.map((r) => r.id).sort()).toEqual(
      [
        'M01-APERAK-RFF-ORDNING-FRAGA',
        'M08-327-PERIOD',
        'M08-DUBBEL-LI',
        'M08-E22',
        'M08-E47-210',
        'M08-KVITTENS-PER-IDE',
        'M08-S02-DYGN',
        'M08-S05-VALUTA',
        'M08-SKYDDAD-ID',
        'M08-Z06E-ICKEDOD',
      ].sort(),
    )
    for (const r of oppna) {
      expect(r.sakerhet, r.id).toBe('LUCKA')
      expect(r.regel, r.id).toMatch(/^ÖPPEN fråga till Svk\/Ediel: .*\?/)
      expect(r.hantering, r.id).toMatch(/^ÖPPEN/)
    }
  })

  it('M-03, M-04 och M-05 är belagda i raderna', () => {
    expect(rad('Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01').sakerhet_grund).toMatch(/M-03 \(v57/)
    expect(rad('Svk31').kalla_citat).toMatch(/tolv kommande kalendermånader/)
    expect(rad('Svk31').citat_typ).toBe('manuellt utdrag')
    expect(rad('P-29').kalla_citat).toMatch(/avvisas anläggningen/)
    for (const id of ['E31', 'E40', 'U-07-B71058C']) expect(rad(id).sakerhet_grund, id).toMatch(/Gridex-krav/)
    for (const id of ['FK-PF-Z02L-209', 'FK-PF-Z02LK-209', 'FK-P27-PF-Z02L-209', 'FK-P27-PF-Z02LK-209']) {
      expect(rad(id).sakerhet_grund, id).toMatch(/Saknat 209 ger ERC 41/)
    }
  })
})

describe('regelmatris v57: ombygge med alla kontroller', () => {
  const python = spawnSync('python3', ['--version'], { encoding: 'utf8' })
  const harPython = python.status === 0
  const iCi = process.env.CI === 'true' || process.env.CI === '1'

  it.skipIf(!harPython && !iCi)(
    'bygg_v57.py --kontrollera ger exakt de incheckade filerna',
    () => {
      expect(harPython, 'python3 saknas i CI').toBe(true)
      const korning = spawnSync('python3', ['-I', path.join(AUDIT, 'bygg_v57.py'), '--kontrollera'], {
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
