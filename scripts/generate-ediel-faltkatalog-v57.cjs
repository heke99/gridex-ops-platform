#!/usr/bin/env node
'use strict'

// Fältkatalogens luckor till regelmatris v57 (steg 6, ägarbeslut 2026-12-10).
//
// Ägarbeslutet: matrisen vinner och den gamla fältkatalogen fyller luckor.
// - Där regelmatrisen (de genererade fältreglerna ur v55) har en rad för
//   (familj, meddelande, fält) gäller matrisens R/D/O/X. Är varianterna oeniga
//   (till exempel Z06E O och Z06F R) gäller D: kravet beror på varianten.
// - Där matrisen har en rad men avviker från katalogen (skillnaderna) går matrisens värde
//   först i läget logg (rättningsplanen steg 6, utrullning): katalogens värde gäller tills
//   jämförelsen är gjord, och matrisens värde följer med i regeln (matrisRdo). Testet visade
//   att matrisens värde i dag bryter villkorsmotorns täckning för D-fält
//   (lib/ediel/prodat/prodatDependentConditionEngine.ts, ägs av steg 7/11).
// - Där matrisen saknar rad gäller katalogens värde. De cellerna blir registerregler
//   (scripts/generate-ediel-rules.cjs läser filen) med säkerheten HÄRLEDD och
//   källan "gammal fältkatalog <fil>", och listas här för matris v57.
//
// Filen är också karakteriseringen: varje cell har katalogens värde, matrisens
// värden och det värde som gäller. __tests__/ediel-faltkatalog-v57.test.ts
// prövar att registret ger det gällande värdet för varje cell och att bara de
// listade skillnaderna avviker från katalogen.
//
// Användning:
//   node scripts/generate-ediel-faltkatalog-v57.cjs --fran-katalog
//     Läser de gamla katalogerna (bara så länge de finns) och skriver filen.
//     Katalogerna är borttagna efter steg 6; filen är sedan fryst indata.
//   node scripts/generate-ediel-faltkatalog-v57.cjs --check
//     Kontrollerar filens schema och innehållshash.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const FIL = 'quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json'
const SCHEMA = 'gridex-ediel-faltkatalog-luckor-v57'
const GENERATED_DIR = 'lib/ediel/rules/generated'
const KATALOG_PREFIX = 'KAT-'
// Dagen då katalogens utgåva prövas mot matrisen: PRODAT 26.A och UTILTS 25.A-5.
const REFERENSDATUM = Object.freeze({ PRODAT: '2026-04-01', UTILTS: '2026-10-01' })
// Perioden för en katalogregel: samma utgåva som katalogen.
const PERIOD = Object.freeze({ PRODAT: { f: '2026-04-01', t: '2027-03-31' }, UTILTS: { f: '2026-10-01', t: null } })
const KATALOGER = Object.freeze({
  PRODAT: 'lib/ediel/prodat/prodat26AFieldMatrix.ts',
  UTILTS: 'lib/ediel/rulebook/utiltsFieldMatrix.ts',
})

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex')

/** Katalogernas celler, lästa ur TypeScript-källan med tsx. */
function lasKataloger(root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridex-faltkatalog-'))
  const fil = path.join(dir, 'dump.ts')
  fs.writeFileSync(fil, [
    "import { PRODAT_26A_FIELD_MATRIX, PRODAT_26A_MESSAGE_CODES } from '@/lib/ediel/prodat/prodat26AFieldMatrix'",
    "import { UTILTS_25_A_3_FIELD_RULES } from '@/lib/ediel/rulebook/utiltsFieldMatrix'",
    'console.log(JSON.stringify({ koder: PRODAT_26A_MESSAGE_CODES, prodat: PRODAT_26A_FIELD_MATRIX, utilts: UTILTS_25_A_3_FIELD_RULES }))',
  ].join('\n'))
  try {
    const out = spawnSync('npx', ['tsx', '--tsconfig', path.join(root, 'tsconfig.json'), fil], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (out.status !== 0) throw new Error(`katalogerna kunde inte läsas: ${out.stderr}`)
    const data = JSON.parse(out.stdout)
    const celler = []
    for (const rad of data.prodat) {
      data.koder.forEach((kod, i) => celler.push({ familj: 'PRODAT', meddelande: kod, falt: rad.fieldNumber, katalog: rad.requirements[i] }))
    }
    for (const rad of data.utilts) {
      for (const [kod, krav] of Object.entries(rad.requirements)) {
        celler.push({ familj: 'UTILTS', meddelande: kod, falt: rad.fieldNo, semantik: rad.semanticKey, katalog: krav })
      }
    }
    return celler
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Matrisens fältregler (ur v55, utan katalogregler): "FAMILJ KOD|fält" → [{ rdo, id }]. */
function matrisensFalt(root) {
  const index = JSON.parse(fs.readFileSync(path.join(root, GENERATED_DIR, 'index.json'), 'utf8'))
  const karta = new Map()
  for (const post of index.filer) {
    if (post.kategori !== 'falt') continue
    const fil = JSON.parse(fs.readFileSync(path.join(root, GENERATED_DIR, post.fil), 'utf8'))
    for (const regel of fil.regler) {
      if (regel.i.startsWith(KATALOG_PREFIX)) continue
      const familjer = regel.f ?? fil.familj
      for (const familj of Object.keys(REFERENSDATUM)) {
        if (!familjer.includes(familj)) continue
        const dag = REFERENSDATUM[familj]
        for (const period of regel.p) {
          const rdo = period.a?.rdo
          if (typeof rdo !== 'string' || typeof period.a?.falt !== 'string') continue
          if ((period.f && period.f > dag) || (period.t && period.t < dag)) continue
          for (const meddelande of regel.m) {
            const [fam, kod] = meddelande.split(' ')
            if (fam !== familj || !kod) continue
            const nyckel = `${familj} ${kod}|${period.a.falt}`
            if (!karta.has(nyckel)) karta.set(nyckel, [])
            karta.get(nyckel).push({ rdo, id: regel.i })
          }
        }
      }
    }
  }
  return karta
}

/** Ett värde för basmeddelandet: matrisens om varianterna är eniga, annars D. */
function matrisvarde(rader) {
  const varden = [...new Set(rader.map((r) => r.rdo))]
  return varden.length === 1 ? varden[0] : 'D'
}

const slug = (text) => String(text).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')

function katalogId(cell) {
  return [KATALOG_PREFIX + cell.familj, cell.meddelande, slug(cell.falt), ...(cell.semantik ? [slug(cell.semantik)] : [])].join('-')
}

function bygg(root) {
  const matris = matrisensFalt(root)
  const celler = lasKataloger(root).map((cell) => {
    const rader = matris.get(`${cell.familj} ${cell.meddelande}|${cell.falt}`) ?? null
    const matrisVarde = rader ? matrisvarde(rader) : null
    // PRODAT '-' utan matrisrad: fältet används inte, och ingen regel behövs.
    const avviker = matrisVarde !== null && matrisVarde !== cell.katalog
    const kalla = avviker ? 'matris-logg' : rader ? 'matris' : cell.katalog === '-' ? 'ingen' : 'katalog'
    return {
      ...cell,
      matris: rader ? [...new Set(rader.map((r) => r.rdo))].sort() : null,
      ...(matrisVarde !== null ? { matrisVarde } : {}),
      galler: avviker ? cell.katalog : matrisVarde ?? cell.katalog,
      kalla,
      ...(kalla === 'katalog' || kalla === 'matris-logg' ? { id: katalogId(cell) } : {}),
    }
  })
  const luckor = celler.filter((c) => c.kalla === 'katalog').length
  const skillnader = celler.filter((c) => c.kalla === 'matris-logg').length
  const innehall = { celler, kataloger: KATALOGER, period: PERIOD, referensdatum: REFERENSDATUM }
  return {
    schema: SCHEMA,
    beslut: 'Ägarbeslut 2026-12-10: matrisen vinner, katalogen fyller luckor. Luckorna läggs in i regelmatris v57.',
    underlag: { matris: 'regelmatris v55 (271b3b3921d6), genererade fältregler i lib/ediel/rules/generated' },
    sammanfattning: { celler: celler.length, luckor, skillnader, sammaSomKatalogen: celler.length - skillnader },
    innehallSha256: sha256(JSON.stringify(innehall)),
    ...innehall,
  }
}

/** Fel som en lista; tom lista = filen är hel. */
function check(root = ROOT) {
  const file = path.join(root, FIL)
  if (!fs.existsSync(file)) return [`${FIL} saknas`]
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const fel = []
  if (data.schema !== SCHEMA) fel.push(`${FIL}: schema ${data.schema}`)
  const { celler, kataloger, period, referensdatum } = data
  if (sha256(JSON.stringify({ celler, kataloger, period, referensdatum })) !== data.innehallSha256) fel.push(`${FIL}: innehållshashen stämmer inte`)
  return fel
}

/** Katalogens luckor som registerregler (läses av scripts/generate-ediel-rules.cjs). */
function katalogregler(root = ROOT) {
  const fel = check(root)
  if (fel.length) throw new Error(`ediel_faltkatalog_v57_invalid:${fel.join('; ')}`)
  const data = JSON.parse(fs.readFileSync(path.join(root, FIL), 'utf8'))
  return data.celler.filter((c) => c.kalla === 'katalog' || c.kalla === 'matris-logg').map((cell) => {
    const p = data.period[cell.familj]
    const logg = cell.kalla === 'matris-logg'
    const amne = `${cell.familj} ${cell.meddelande} fält ${cell.falt}${cell.semantik ? ` (${cell.semantik})` : ''}`
    return {
      id: cell.id,
      beskrivning: logg
        ? `${amne}: ${cell.galler} tills vidare. Matris v55 säger ${cell.matrisVarde}; matrisens värde körs i läget logg tills jämförelsen är gjord (gammal fältkatalog ${data.kataloger[cell.familj]}).`
        : `${amne}: ${cell.galler}. Matris v55 saknar raden; värdet kommer ur den gamla fältkatalogen ${data.kataloger[cell.familj]} och läggs in i matris v57.`,
      gor: `${amne} har kravet ${cell.galler} enligt den gamla fältkatalogen.`,
      kategori: 'falt',
      steg: 'validering',
      scope: { familj: [cell.familj], meddelanden: [`${cell.familj} ${cell.meddelande}`], roller: ['DDQ', 'DGI'], riktning: 'bada' },
      perioder: [{
        giltigFran: p.f,
        giltigTill: p.t,
        params: { falt: cell.falt, rdo: cell.galler, ...(cell.semantik ? { semantik: cell.semantik } : {}), ...(logg ? { matrisRdo: cell.matrisVarde } : {}) },
        sakerhet: 'HÄRLEDD',
        dokument: `gammal fältkatalog ${data.kataloger[cell.familj]}`,
        matrisId: [cell.id],
        lage: 'logg',
      }],
    }
  })
}

module.exports = { FIL, KATALOG_PREFIX, REFERENSDATUM, check, katalogregler }

if (require.main === module) {
  if (process.argv.includes('--fran-katalog')) {
    const data = bygg(ROOT)
    fs.mkdirSync(path.dirname(path.join(ROOT, FIL)), { recursive: true })
    fs.writeFileSync(path.join(ROOT, FIL), `${JSON.stringify(data, null, 1)}\n`)
    console.log(`${FIL}: ${JSON.stringify(data.sammanfattning)}`)
  } else {
    const fel = check(ROOT)
    if (fel.length) {
      for (const f of fel) console.error(`- ${f}`)
      process.exit(1)
    }
    console.log(`${FIL} är hel.`)
  }
}
