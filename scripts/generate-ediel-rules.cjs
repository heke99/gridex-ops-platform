#!/usr/bin/env node
'use strict'

// Genererar regeldata ur regelmatrisens export till lib/ediel/rules/generated/*.json
// med manifest.json, och skriver sedan om lib/ediel/rules/index.generated.ts.
// Steg 6 i rättningsplanen (quality/audits/ediel-regelgranskning-2026-12-03/
// rattningsplan-2026-12-07/RATTNINGSPLAN.md, "Genererade data").
//
// Användning:
//   node scripts/generate-ediel-rules.cjs [<export>] [--overrides <katalog>] [--check | --torr]
//     <export>  EXPORT_v57.json eller katalogen som innehåller den. Standard: den låsta
//               exporten i quality/sources/ediel-regelmatris-v57/ om den finns, annars
//               matrisen i quality/audits/.../regelmatris-v57/ (med varningen "olåst").
//               Miljövariabeln EDIEL_RULES_EXPORT ersätter standardvalet (lokal verifiering).
//     --check   Skriver inget. Fel om generated/ inte är exakt vad generatorn ger.
//     --torr    Torrkörning: generera i minnet, skriv inget och skriv ut en sammanfattning.
//
// Regler:
// - sha256 och radantal för datafilen kontrolleras mot exporten före läsning.
// - Bara rader vars säkerhet står i exportens facit.ta_med tas med. UTANFÖR tas
//   aldrig med (arkivfilen läses inte; en UTANFÖR-rad i datafilen stoppar körningen).
// - Likadana rader i 26.A och 27.A slås ihop till en regel med två perioder.
//   Luckraderna för energidelning (L-V55-27A-*) paras med sina 27.A-rader (Z1nV → Z1nS).
// - ID: unikt befintligt_id, annars ett ankare ur flik och rad (MX-<FLIK>-R<rad>).
//   Befintliga ID blir alias med namnrymden befintligt:; registret härleder matris:<id>
//   ur perioderna. Overrides kan lägga till mp:, key: och err:.
// - Matrisrader som en handskriven regel redan anger som matris-ID genereras inte
//   (de listas i manifestet under tacktaAvHandskrivnaRegler).
// - Utdata är kompakt (lib/ediel/rules/generatedFormat.ts): korta nycklar, inga
//   standardvärden och inga citat; perioden refererar matrisraden i den låsta exporten.
//   generated/index.json listar filer, steg och id för registrets lata läsning.
// - Overrides i lib/ediel/rules/overrides/*.json måste ha granskare, källa och
//   motivering; annars vägrar generatorn. Filer som börjar med _ (schemat) läses inte.
// - Genererade regler går i läge logg (LUCKA och manuella rader i läge manuell)
//   med utvärderaren matrisrad; de styr ingen kvittens förrän en handskriven
//   regel eller en granskad override säger annat.

const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const crypto = require('node:crypto')

const GENERATOR_VERSION = 3
const ROOT = path.resolve(__dirname, '..')
const RULES_DIR = 'lib/ediel/rules'
const GENERATED_DIR = `${RULES_DIR}/generated`
const OVERRIDES_DIR = `${RULES_DIR}/overrides`
const MANIFEST = 'manifest.json'
const LOCKED_EXPORT = 'quality/sources/ediel-regelmatris-v57/EXPORT_v57.json'
const UNLOCKED_EXPORT = 'quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/EXPORT_v57.json'
const MAX_FILE_BYTES = 1_000_000
const ID_MONSTER = /^[A-Z0-9][A-Z0-9-]*$/
const DATUM = /^\d{4}-\d{2}-\d{2}$/
const ALLA_FAMILJER = ['PRODAT', 'UTILTS', 'UTILTS_ERR', 'APERAK', 'CONTRL']
const UTGAVA_26A = '26.A r4'
const UTGAVA_27A = '27.A r1'

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const rel = (root, file) => path.relative(root, file).replaceAll('\\', '/')

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue
      out[key] = canonical(value[key])
    }
    return out
  }
  return value
}

// ---------------------------------------------------------------------------
// Källan

/**
 * Väljer exporten: argument, annars miljövariabeln EDIEL_RULES_EXPORT (för lokal
 * verifiering mot en export utanför repot), annars den låsta, annars den olåsta (med varning).
 */
function resolveExport(root, argIn) {
  const arg = argIn || process.env.EDIEL_RULES_EXPORT || null
  if (arg) {
    const absolute = path.resolve(arg)
    const file = fs.existsSync(absolute) && fs.statSync(absolute).isDirectory() ? path.join(absolute, 'EXPORT_v57.json') : absolute
    return { file, standard: false }
  }
  const locked = path.join(root, LOCKED_EXPORT)
  if (fs.existsSync(locked)) return { file: locked, standard: true }
  return { file: path.join(root, UNLOCKED_EXPORT), standard: true }
}

/** Läser exporten och datafilen. Kontrollerar sha256 och radantal före tolkning. */
function readExport(root, exportFile) {
  if (!fs.existsSync(exportFile)) throw new Error(`ediel_rules_export_missing:${rel(root, exportFile)}`)
  const exportText = fs.readFileSync(exportFile)
  const exp = JSON.parse(exportText.toString('utf8'))
  const facit = exp.facit
  if (!facit || typeof facit.fil !== 'string' || !Array.isArray(facit.ta_med) || !Array.isArray(facit.ta_inte_med)) {
    throw new Error('ediel_rules_export_invalid:facit saknas')
  }
  if (facit.ta_med.includes('UTANFÖR')) throw new Error('ediel_rules_export_invalid:UTANFÖR får aldrig tas med')
  const meta = exp.filer?.[facit.fil]
  if (!meta || typeof meta.sha256 !== 'string') throw new Error(`ediel_rules_export_invalid:sha256 saknas för ${facit.fil}`)
  if (path.basename(facit.fil) !== facit.fil) throw new Error(`ediel_rules_export_invalid:${facit.fil}`)
  const dataFile = path.join(path.dirname(exportFile), facit.fil)
  const gz = fs.readFileSync(dataFile)
  const faktisk = sha256(gz)
  if (faktisk !== meta.sha256) throw new Error(`ediel_rules_export_sha256:${facit.fil}:${faktisk}≠${meta.sha256}`)
  const rows = zlib
    .gunzipSync(gz)
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
  if (typeof meta.rader === 'number' && rows.length !== meta.rader) {
    throw new Error(`ediel_rules_export_rows:${rows.length}≠${meta.rader}`)
  }
  const last = exp.last === true
  return {
    exp,
    rows,
    last,
    kalla: {
      // Ingen sökväg: källan identifieras av sha256, så samma export ger samma manifest var den än ligger.
      export: path.basename(exportFile),
      exportSha256: sha256(exportText),
      fil: facit.fil,
      sha256: faktisk,
      rader: rows.length,
      versionsId: exp.versions_id ?? null,
      last,
      status: exp.status ?? null,
    },
  }
}

// ---------------------------------------------------------------------------
// Overrides

const ANDRING_NYCKLAR = new Set(['utelamna', 'regeltext', 'kategori', 'steg', 'riktning', 'roller', 'familj', 'lage', 'vidFel', 'params', 'kraverBilateral', 'alias'])
const ALIAS = /^(mp|key|err):\S+$/

const tomText = (value) => typeof value !== 'string' || value.trim() === ''

/**
 * Läser overrides. Varje fil: { "overrides": [ { matrisId, granskare: [..], kalla: {dokument, avsnitt, citat},
 * motivering, andring: {...} } ] }. Ger { overrides: Map<matrisId, {...}>, filer, fel }.
 */
function readOverrides(root, dir) {
  const absolute = path.resolve(root, dir)
  const fel = []
  const overrides = new Map()
  const filer = []
  if (!fs.existsSync(absolute)) return { overrides, filer, fel }
  for (const name of fs.readdirSync(absolute).sort()) {
    if (name.startsWith('_')) continue
    const file = path.join(absolute, name)
    const namn = rel(root, file)
    if (!name.endsWith('.json') || !fs.statSync(file).isFile()) {
      fel.push(`${namn}: bara .json-filer är tillåtna i overrides`)
      continue
    }
    const text = fs.readFileSync(file)
    let data
    try {
      data = JSON.parse(text.toString('utf8'))
    } catch (error) {
      fel.push(`${namn}: kan inte tolkas (${error.message})`)
      continue
    }
    const lista = data?.overrides
    if (!Array.isArray(lista) || lista.length === 0) {
      fel.push(`${namn}: "overrides" ska vara en icke-tom lista`)
      continue
    }
    filer.push({ fil: namn, sha256: sha256(text), antal: lista.length })
    lista.forEach((o, index) => {
      const var_ = `${namn} #${index + 1}`
      if (!o || typeof o !== 'object') return void fel.push(`${var_}: ska vara ett objekt`)
      const okanda = Object.keys(o).filter((k) => !['matrisId', 'granskare', 'kalla', 'motivering', 'andring'].includes(k))
      if (okanda.length) fel.push(`${var_}: okända nycklar ${okanda.join(', ')}`)
      if (tomText(o.matrisId)) fel.push(`${var_}: matrisId saknas`)
      const granskare = Array.isArray(o.granskare) ? o.granskare : []
      if (granskare.length === 0 || granskare.some(tomText) || new Set(granskare).size !== granskare.length) {
        fel.push(`${var_}: granskare saknas (minst en, unika och ifyllda)`)
      }
      if (!o.kalla || tomText(o.kalla.dokument) || tomText(o.kalla.avsnitt) || tomText(o.kalla.citat)) {
        fel.push(`${var_}: källa saknas (dokument, avsnitt och citat)`)
      }
      if (tomText(o.motivering)) fel.push(`${var_}: motivering saknas`)
      const andring = o.andring
      if (!andring || typeof andring !== 'object' || Object.keys(andring).length === 0) {
        fel.push(`${var_}: andring saknas`)
      } else {
        for (const key of Object.keys(andring)) if (!ANDRING_NYCKLAR.has(key)) fel.push(`${var_}: okänd ändring ${key}`)
        if ('regeltext' in andring) {
          const t = andring.regeltext
          if (!t || tomText(t.beskrivning) || tomText(t.gor) || Object.keys(t).length !== 2 || andring.utelamna) {
            fel.push(var_ + ': regeltext kräver både beskrivning och gor på en regel som ingår')
          }
        }
        if ('utelamna' in andring && andring.utelamna !== true) fel.push(`${var_}: utelamna ska vara true`)
        if ('alias' in andring && (!Array.isArray(andring.alias) || andring.alias.some((a) => typeof a !== 'string' || !ALIAS.test(a)))) {
          fel.push(`${var_}: alias ska ha namnrymden mp:, key: eller err:`)
        }
      }
      if (!tomText(o.matrisId)) {
        if (overrides.has(o.matrisId)) fel.push(`${var_}: ${o.matrisId} har redan en override i ${overrides.get(o.matrisId).fil}`)
        else overrides.set(o.matrisId, { ...o, fil: namn })
      }
    })
  }
  return { overrides, filer, fel }
}

// ---------------------------------------------------------------------------
// Rad → regelutkast

/** Kategori ur typ och flik. Ordningen är betydelsefull; overrides kan rätta enstaka rader. */
function kategoriFor(row) {
  if (row.typ === 'fält') return 'falt'
  const flik = String(row.flik).toLowerCase()
  if (/kvittens|aperak|contrl/.test(flik)) return 'kvittens'
  if (/frist|klock|tids- och omprov/.test(flik)) return 'frist'
  if (/version|övergång|revision|r3 (och )?r5/.test(flik)) return 'version'
  if (/kod|produkt/.test(flik)) return 'kodlista'
  if (/fält|segment|element|struktur|grupp|kuvert|celler|positionsfacit/.test(flik)) return 'falt'
  return 'process'
}

function riktningFor(row) {
  if (row.riktning === 'skickar') return 'skickar'
  if (row.riktning === 'tar emot') return 'tar_emot'
  return 'bada'
}

function stegFor(kategori, riktning) {
  if (kategori === 'kvittens') return 'kvittens'
  if (kategori === 'frist') return 'bevakning'
  if (riktning === 'skickar') return 'sandning'
  return kategori === 'process' ? 'affarsbeslut' : 'validering'
}

function familjFor(meddelande) {
  const m = String(meddelande).trim()
  if (/^(PRODAT\b|Z\d\d)/.test(m)) return ['PRODAT']
  if (/^(UTILTS ERR|ERR)$/.test(m)) return ['UTILTS_ERR']
  if (/^(UTILTS\b|[ES]\d\d)/.test(m)) return ['UTILTS']
  if (m === 'APERAK') return ['APERAK']
  if (m === 'CONTRL') return ['CONTRL']
  return [...ALLA_FAMILJER]
}

function rollerFor(roll) {
  const text = String(roll)
  const roller = []
  if (text.includes('DDQ')) roller.push('DDQ')
  if (text.includes('DGI')) roller.push('DGI')
  return roller.length ? roller : ['DDQ', 'DGI']
}

const KALLKATEGORI = {
  gridex: 'Gridex egen grund (regelmatris v57, sakerhet_grund)',
  beslut: 'Ägarbeslut (regelmatris v57, sakerhet_grund)',
  lucka: 'Lucka i källan (regelmatris v57, sakerhet_grund)',
}

/**
 * Källans dokument. Avsnitt och citat lagras inte: registret refererar matrisraden
 * i den låsta exporten (generatedFormat.ts, genereradKalla).
 */
function dokumentFor(row) {
  return tomText(row.kalla_dokument) ? (KALLKATEGORI[row.kallkategori] ?? 'Regelmatris v57') : text(row.kalla_dokument)
}

const text = (value) => (typeof value === 'string' ? value.trim() : '')

/** Små strukturerade parametrar ur fältrader. Fri text stannar i beskrivningen. */
function paramsFor(row) {
  const k = row.kolumner ?? {}
  const params = {}
  if (!tomText(row.falt)) params.falt = text(row.falt)
  if (row.typ === 'fält') {
    for (const [key, kolumn] of [
      ['segment', 'Segment'],
      ['element', 'Element'],
      ['format', 'Format'],
      ['rdo', 'R/D/O i undertypen'],
    ]) {
      if (!tomText(k[kolumn])) params[key] = text(k[kolumn])
    }
  }
  if (/^\d+$/.test(text(k.ERC))) params.erc = text(k.ERC)
  return params
}

/** Namnet: Benämning för fältrader, annars standardnamnet ur generatedFormat.ts. */
function namnFor(row, format) {
  const benamning = text(row.kolumner?.['Benämning'])
  if (row.typ === 'fält' && benamning) {
    const amne = format.standardNamn(text(row.meddelande), text(row.variant), text(row.falt), '').replace(/: $/, '')
    return amne ? `${amne}: ${benamning}` : benamning
  }
  return format.standardNamn(text(row.meddelande), text(row.variant), text(row.falt), text(row.regel))
}

function datum(value, row, falt) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || !DATUM.test(value)) throw new Error(`ediel_rules_row_invalid:${row.id}:${falt}=${String(value)}`)
  return value
}

/** Ett utkast per matrisrad: regelns data utan id, plus perioden. */
function utkastFor(row, override, format) {
  const a = override?.andring ?? {}
  const kategori = a.kategori ?? kategoriFor(row)
  const riktning = a.riktning ?? riktningFor(row)
  const steg = a.steg ?? stegFor(kategori, riktning)
  const lage = a.lage ?? (row.sakerhet === 'LUCKA' || text(row.hantering).startsWith('manuell') ? 'manuell' : 'logg')
  const scope = {
    familj: a.familj ?? familjFor(row.meddelande),
    meddelanden: [text(row.meddelande) || 'ALLM'],
    roller: a.roller ?? rollerFor(row.roll),
    riktning,
  }
  if (!tomText(row.variant)) scope.varianter = [text(row.variant)]
  const regel = {
    namn: namnFor(row, format),
    beskrivning: a.regeltext?.beskrivning ?? text(row.regel),
    gor: a.regeltext?.gor ?? (text(row.forvantat_beteende) || text(row.regel)),
    kategori,
    steg,
    scope,
    vidFel: a.vidFel ?? {
      typ: 'IGNORE',
      beskrivning:
        'Styr ingen kvittens (matrisrad utan körbar kontroll).',
    },
    utvardering: { typ: 'matrisrad' },
  }
  if (a.kraverBilateral !== undefined) regel.kraverBilateral = a.kraverBilateral
  const period = {
    giltigFran: datum(row.giltig_fran, row, 'giltig_fran'),
    giltigTill: datum(row.giltig_till, row, 'giltig_till'),
    params: { ...paramsFor(row), ...(a.params ?? {}) },
    sakerhet: row.sakerhet,
    kalla: { dokument: a.regeltext ? override.kalla.dokument : dokumentFor(row) },
    matrisId: [row.id],
    lage,
  }
  if (override) {
    period.avvikelser = [
      {
        vad: `Override ur ${override.fil}: ${Object.keys(a).sort().join(', ')}`,
        sakerhet: 'BESLUT',
        beslut: `Granskad av ${override.granskare.join(', ')}`,
        motivering: override.motivering,
        kallor: [{ dokument: override.kalla.dokument, avsnitt: override.kalla.avsnitt, citat: override.kalla.citat, fil: override.fil }],
      },
    ]
  }
  return { row, regel, period, extraAlias: a.alias ?? [] }
}

// ---------------------------------------------------------------------------
// Sammanslagning 26.A + 27.A

const normFlik = (flik) => String(flik).replace(/\b2[67]A ?/g, '').replace(/\s+/g, ' ').trim()

/** Nyckel för "likadana rader": allt som beskriver regeln utom id, period, källa och säkerhet. */
function likhetsnyckel(u) {
  const r = u.row
  return JSON.stringify(canonical([r.typ, normFlik(r.flik), r.meddelande, r.variant, r.falt, r.roll, r.riktning, r.regel, r.forvantat_beteende, r.hantering, u.regel]))
}

/**
 * Slår ihop par av en 26.A-rad och en 27.A-rad med samma nyckel när perioderna
 * inte överlappar. Tvetydiga grupper (fler än en rad per utgåva) slås inte ihop.
 */
// Energidelning: en 26.A-rad med luckan L-V55-27A-* (E2SE6A, S17-varianten Z1xV) har
// sin efterföljare i 27.A (E2SE7A, S19-varianten Z1xS). Paret är samma fältregel i två
// perioder: P26-E2SE6A-<Z1n>V-<rest>-ED ↔ P27-E2SE7A-<Z1n>S-<rest>, samma flik och fält.
const LUCKA_27A = /^L-V55-27A-/
const ENERGIDELNING_26A = /^P26-E2SE6A-(Z1\d)V-(.+)-ED$/

/**
 * Parar luckrader för energidelning med sina 27.A-rader. Regeln tar 27.A-radens
 * texter och omfattar båda meddelandena (Z1nV och Z1nS). Ger { par, rest, ejParade }.
 */
function efterfoljarpar(utkast) {
  const per27 = new Map(utkast.filter((u) => u.row.utgava === UTGAVA_27A).map((u) => [u.row.id, u]))
  const anvanda = new Set()
  const par = []
  const ejParade = []
  for (const x of utkast) {
    const lucka = Array.isArray(x.row.lucka) ? x.row.lucka : []
    const match = ENERGIDELNING_26A.exec(x.row.id)
    if (x.row.utgava !== UTGAVA_26A || !match || !lucka.some((l) => LUCKA_27A.test(l))) continue
    const y = per27.get(`P27-E2SE7A-${match[1]}S-${match[2]}`)
    const ok =
      y &&
      !anvanda.has(y) &&
      y.row.flik === x.row.flik &&
      y.row.falt === x.row.falt &&
      y.regel.kategori === x.regel.kategori &&
      y.regel.steg === x.regel.steg &&
      y.regel.scope.riktning === x.regel.scope.riktning &&
      x.period.giltigTill !== null &&
      y.period.giltigFran !== null &&
      x.period.giltigTill < y.period.giltigFran
    if (!ok) {
      ejParade.push(x.row.id)
      continue
    }
    anvanda.add(x)
    anvanda.add(y)
    const union = (a = [], b = []) => [...new Set([...a, ...b])].sort()
    const scope = {
      ...y.regel.scope,
      familj: union(x.regel.scope.familj, y.regel.scope.familj),
      meddelanden: union(x.regel.scope.meddelanden, y.regel.scope.meddelanden),
      roller: union(x.regel.scope.roller, y.regel.scope.roller),
    }
    const varianter = union(x.regel.scope.varianter, y.regel.scope.varianter)
    if (varianter.length) scope.varianter = varianter
    else delete scope.varianter
    par.push({ delar: [x, y], regel: { ...y.regel, scope } })
  }
  return { par, rest: utkast.filter((u) => !anvanda.has(u)), ejParade }
}

function slaIhop(alla) {
  const { par: energidelning, rest: utkast, ejParade } = efterfoljarpar(alla)
  const grupper = new Map()
  for (const u of utkast) {
    const key = likhetsnyckel(u)
    if (!grupper.has(key)) grupper.set(key, [])
    grupper.get(key).push(u)
  }
  const regler = []
  let sammanslagna = 0
  let tvetydiga = 0
  for (const grupp of grupper.values()) {
    const a = grupp.filter((u) => u.row.utgava === UTGAVA_26A)
    const b = grupp.filter((u) => u.row.utgava === UTGAVA_27A)
    let par = null
    if (a.length === 1 && b.length === 1) {
      const [x, y] = [a[0], b[0]]
      if (x.period.giltigTill !== null && y.period.giltigFran !== null && x.period.giltigTill < y.period.giltigFran && (x.period.giltigFran === null || x.period.giltigFran <= x.period.giltigTill)) {
        par = [x, y]
      }
    } else if (a.length > 0 && b.length > 0) {
      tvetydiga += 1
    }
    for (const u of grupp) {
      if (par && par.includes(u)) continue
      regler.push({ delar: [u] })
    }
    if (par) {
      sammanslagna += 1
      regler.push({ delar: par })
    }
  }
  regler.push(...energidelning)
  return { regler, sammanslagna, tvetydiga, energidelning: energidelning.length, ejParade }
}

// ---------------------------------------------------------------------------
// ID

function slug(value) {
  return String(value)
    .toUpperCase()
    .replace(/[ÅÄ]/g, 'A')
    .replace(/Ö/g, 'O')
    .replace(/É/g, 'E')
    .replace(/Ü/g, 'U')
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const giltigtId = (id) => typeof id === 'string' && ID_MONSTER.test(id) && !id.startsWith('R-')

/**
 * Tilldelar id: befintligt_id för regelns första rad när det är giltigt och bara
 * förekommer i en regel; annars ankaret MX-<FLIK>-R<rad>. Krockande ankare får
 * ett suffix ur matrisradens id (sha256, 8 tecken), oberoende av ordning.
 */
function tilldelaId(regler) {
  const forekomst = new Map()
  for (const regel of regler) {
    for (const bid of new Set(regel.delar.map((u) => text(u.row.befintligt_id)).filter(Boolean))) {
      forekomst.set(bid, (forekomst.get(bid) ?? 0) + 1)
    }
  }
  const tagna = new Set()
  const ankare = []
  for (const regel of regler) {
    const bid = text(regel.delar[0].row.befintligt_id)
    if (bid && forekomst.get(bid) === 1 && giltigtId(bid)) {
      regel.id = bid
      regel.idKalla = 'befintligt_id'
      tagna.add(bid)
    } else {
      ankare.push(regel)
    }
  }
  const forslag = new Map()
  for (const regel of ankare) {
    const forsta = regel.delar[0].row
    const id = `MX-${slug(forsta.flik)}-R${forsta.rad}`
    regel.id = id
    regel.idKalla = 'ankare'
    forslag.set(id, (forslag.get(id) ?? 0) + 1)
  }
  for (const regel of ankare) {
    if (forslag.get(regel.id) > 1 || tagna.has(regel.id)) {
      regel.id = `${regel.id}-${sha256(regel.delar[0].row.id).slice(0, 8).toUpperCase()}`
    }
  }
  const sedda = new Set()
  for (const regel of regler) {
    if (!giltigtId(regel.id)) throw new Error(`ediel_rules_id_invalid:${regel.id}`)
    if (sedda.has(regel.id)) throw new Error(`ediel_rules_id_duplicate:${regel.id}`)
    sedda.add(regel.id)
  }
}

function aliasFor(regel) {
  const alias = new Set()
  for (const u of regel.delar) {
    // matris:<id> härleds av registret ur perioderna (matrisId) och lagras inte.
    // Ett befintligt_id med mellanslag är en lista med hänvisningar, inte ett id.
    const bid = text(u.row.befintligt_id)
    if (bid && !/\s/.test(bid)) alias.add(`befintligt:${bid}`)
    for (const a of u.extraAlias) alias.add(a)
  }
  return [...alias].sort()
}

// ---------------------------------------------------------------------------
// Generering

/** Lagringsformatet och validateRule ur registrets egen kod (samma som registret använder). */
function loadFormat(root) {
  const { createLoader } = require('./generate-ediel-rule-index.cjs')
  const load = createLoader(root)
  return { ...load(path.join(root, RULES_DIR, 'generatedFormat.ts')), validateRule: load(path.join(root, RULES_DIR, 'defineRule.ts')).validateRule }
}

/** Cellen (familj|meddelande|fält) för en fältrad i matrisen, annars null. */
function faltcell(row) {
  const meddelande = String(row.meddelande ?? '').trim()
  const falt = String(row.falt ?? '').trim()
  const [familj, kod] = meddelande.split(/\s+/)
  if (row.typ !== 'fält' || !falt || !kod || (familj !== 'PRODAT' && familj !== 'UTILTS')) return null
  return `${familj}|${kod.toUpperCase()}|${falt}`
}

/** Celler där den frysta fältkatalogen v57 har matrisen som källa (bara mot standardexporten). */
function standardMatrisceller(root, standard) {
  const celler = new Set()
  if (!standard) return celler
  const { FIL } = require('./generate-ediel-faltkatalog-v57.cjs')
  const fil = path.join(root, FIL)
  if (!fs.existsSync(fil)) return celler
  for (const cell of JSON.parse(fs.readFileSync(fil, 'utf8')).celler ?? []) {
    if (cell.kalla === 'matris' || cell.kalla === 'matris-logg') celler.add(`${cell.familj}|${String(cell.meddelande).toUpperCase()}|${cell.falt}`)
  }
  return celler
}

/** matris-ID → handskriven regel, för alla perioder i de handskrivna reglerna. */
function handskrivnaMatrisrader(root) {
  const { createLoader, scanRuleTree } = require('./generate-ediel-rule-index.cjs')
  const load = createLoader(root)
  const karta = new Map()
  for (const file of scanRuleTree(root).ruleFiles) {
    const rule = load(path.join(root, file)).default
    for (const period of rule?.perioder ?? []) for (const id of period.matrisId ?? []) karta.set(id, rule.id)
  }
  return karta
}

/** Genererar allt i minnet. Ger { filer: Map<namn, text>, manifest, varningar, fel }. */
function generate({ root = ROOT, exportArg = null, overridesDir = OVERRIDES_DIR } = {}) {
  const varningar = []
  const fel = []
  const { file, standard } = resolveExport(root, exportArg)
  const kallaData = readExport(root, file)
  if (!kallaData.last) varningar.push(`olåst: exporten ${rel(root, file)} är inte låst (last: ${String(kallaData.exp.last)}, status: ${kallaData.exp.status ?? 'saknas'})`)

  const { overrides, filer: overrideFiler, fel: overrideFel } = readOverrides(root, overridesDir)
  fel.push(...overrideFel)

  const format = loadFormat(root)
  // Matrisrader som en handskriven regel redan anger som matris-ID genereras inte.
  const handskrivna = handskrivnaMatrisrader(root)
  const tackta = []
  // Fältkrav får inte försvinna (fältkatalogen v57, "inget fältkrav försvinner"): när en
  // handskriven regel anger alla matrisrader för en cell (familj, meddelande, fält) som den
  // frysta katalogen har med matrisen som källa, genereras radernas fältkrav ändå. Den
  // handskrivna regeln prövar sitt (t.ex. ett kodvärde i läget logg); kravet på fältet står kvar.
  const matrisceller = standardMatrisceller(root, standard)
  const tacktaFaltrader = []
  const genereradeFaltceller = new Set()
  const behallnaFaltkrav = []
  const taMed = new Set(kallaData.exp.facit.ta_med)
  const taInteMed = new Set(kallaData.exp.facit.ta_inte_med)
  const utelamnade = {}
  const utkast = []
  const radIds = new Set()
  const overrideUtelamnade = []
  for (const row of kallaData.rows) {
    if (radIds.has(row.id)) fel.push(`matrisraden ${row.id} förekommer flera gånger`)
    radIds.add(row.id)
    if (row.sakerhet === 'UTANFÖR') {
      fel.push(`matrisraden ${row.id} är UTANFÖR men ligger i datafilen`)
      continue
    }
    if (!taMed.has(row.sakerhet)) {
      if (!taInteMed.has(row.sakerhet)) fel.push(`matrisraden ${row.id} har okänd säkerhet ${row.sakerhet}`)
      utelamnade[row.sakerhet] = (utelamnade[row.sakerhet] ?? 0) + 1
      continue
    }
    if (handskrivna.has(row.id)) {
      tackta.push({ matrisId: row.id, regel: handskrivna.get(row.id) })
      const cell = faltcell(row)
      if (cell) tacktaFaltrader.push({ cell, row })
      continue
    }
    const cell = faltcell(row)
    if (cell) genereradeFaltceller.add(cell)
    const override = overrides.get(row.id)
    if (override?.andring?.utelamna) {
      overrideUtelamnade.push({ matrisId: row.id, fil: override.fil })
      continue
    }
    try {
      utkast.push(utkastFor(row, override, format))
    } catch (error) {
      fel.push(error.message)
    }
  }
  for (const { cell, row } of tacktaFaltrader) {
    if (!matrisceller.has(cell) || genereradeFaltceller.has(cell)) continue
    try {
      utkast.push(utkastFor(row, overrides.get(row.id), format))
      behallnaFaltkrav.push({ matrisId: row.id, regel: handskrivna.get(row.id) })
    } catch (error) {
      fel.push(error.message)
    }
  }
  for (const id of overrides.keys()) {
    if (!radIds.has(id)) fel.push(`override för ${id} (${overrides.get(id).fil}): matrisraden finns inte i exporten`)
    else if (!taMed.has(kallaData.rows.find((row) => row.id === id).sakerhet)) fel.push(`override för ${id}: raden tas inte med (säkerhet utanför facit)`)
  }
  if (fel.length) return { fel, varningar }

  const { regler: grupper, sammanslagna, tvetydiga, energidelning, ejParade } = slaIhop(utkast)
  for (const id of ejParade) varningar.push(`luckraden ${id} för energidelning saknar en 27.A-rad att paras med`)
  tilldelaId(grupper)

  const kallaInfo = { versionsId: kallaData.kalla.versionsId ?? kallaData.kalla.sha256.slice(0, 12), sha256: kallaData.kalla.sha256 }
  const regler = grupper
    .map((grupp) => {
      const perioder = grupp.delar
        .map((u) => ({ ...u.period, kalla: format.genereradKalla(u.period.matrisId[0], u.period.kalla.dokument, kallaInfo) }))
        .sort((x, y) => cmp(x.giltigFran ?? '', y.giltigFran ?? ''))
      const alias = aliasFor(grupp)
      return canonical({ id: grupp.id, ...(grupp.regel ?? grupp.delar[0].regel), perioder, ...(alias.length ? { alias } : {}) })
    })
    .sort(byId)

  // Den gamla fältkatalogens luckor (ägarbeslut 2026-12-10: matrisen vinner, katalogen fyller luckor).
  // Reglerna har säkerheten HÄRLEDD. Bara mot standardexporten: luckorna är räknade mot den
  // låsta matrisen, inte mot en annan export.
  // Regelmatris v57 har lagt in katalogens avvikande celler som egna rader med samma ID. Där
  // vinner matrisraden (text, källa, säkerhet och alias), men fältkravet ändras inte: cellens
  // katalogvärde (rdo) och matrisvärdet i läget logg (matrisRdo) följer med till matrisregeln,
  // så att lib/ediel/rulebook/faltkrav.ts ger samma krav tills villkorsmotorn för D-fält följer med.
  const { katalogregler } = require('./generate-ediel-faltkatalog-v57.cjs')
  const katalogIMatrisen = []
  const katalog = []
  const matrisregelFor = new Map(regler.map((regel) => [regel.id, regel]))
  for (const { perioder, ...regel } of standard ? katalogregler(root) : []) {
    const matrisregel = matrisregelFor.get(regel.id)
    if (matrisregel) {
      const { falt, rdo, matrisRdo, semantik } = perioder[0].params
      for (const period of matrisregel.perioder) {
        if (period.params?.falt !== falt) fel.push(`katalogregeln ${regel.id}: matrisraden har fält ${period.params?.falt}, katalogen ${falt}`)
        period.params = canonical({ ...period.params, rdo, ...(matrisRdo ? { matrisRdo } : {}), ...(semantik ? { semantik } : {}) })
        period.lage = 'logg'
      }
      katalogIMatrisen.push(regel.id)
      continue
    }
    katalog.push(
      canonical({
        ...regel,
        namn: format.standardNamn(regel.scope.meddelanden[0], '', perioder[0].params.falt, regel.beskrivning),
        vidFel: format.STANDARD_VIDFEL,
        utvardering: { typ: 'matrisrad' },
        perioder: perioder.map(({ dokument, ...p }) => ({ ...p, kalla: format.genereradKalla(p.matrisId[0], dokument, kallaInfo) })),
      }),
    )
  }
  for (const regel of katalog) if (regler.some((r) => r.id === regel.id)) fel.push(`katalogregeln ${regel.id} krockar med en matrisregel`)
  regler.push(...katalog)
  regler.sort(byId)

  // Strukturkontroll med registrets egen validateRule.
  for (const regel of regler) for (const text of format.validateRule(regel)) fel.push(`genererad regel: ${text}`)
  if (fel.length) return { fel, varningar }

  // Kompakta filer per kategori och familj, delade så att ingen fil blir större än ungefär 1 MB.
  // Varje regel kontrolleras: expansionen av den kompakta formen ska vara regeln.
  const FAMILJER = { PRODAT: 'prodat', UTILTS: 'utilts', UTILTS_ERR: 'utilts-err', APERAK: 'aperak', CONTRL: 'contrl' }
  const perFil = new Map()
  for (const regel of regler) {
    const familj = regel.scope.familj.length === 1 ? regel.scope.familj : ALLA_FAMILJER
    const bas = `${regel.kategori}.${familj.length === 1 ? FAMILJER[familj[0]] : 'allm'}`
    if (!perFil.has(bas)) perFil.set(bas, { kategori: regel.kategori, familj, regler: [] })
    perFil.get(bas).regler.push(regel)
  }
  const filer = new Map()
  const filLista = []
  const indexFiler = []
  for (const bas of [...perFil.keys()].sort()) {
    const { kategori, familj, regler: filRegler } = perFil.get(bas)
    const delar = []
    let aktuell = []
    let storlek = 0
    for (const regel of filRegler) {
      const kompakt = canonical(format.kompaktera(regel, familj))
      const ater = canonical(format.expandera(kompakt, { kategori, familj }, kallaInfo))
      if (JSON.stringify(ater) !== JSON.stringify(canonical(regel))) {
        fel.push(`genererad regel ${regel.id}: den kompakta formen expanderar inte till regeln`)
      }
      const rad = JSON.stringify(kompakt)
      const bytes = Buffer.byteLength(rad) + 2
      if (aktuell.length && storlek + bytes > MAX_FILE_BYTES) {
        delar.push(aktuell)
        aktuell = []
        storlek = 0
      }
      aktuell.push({ rad, regel })
      storlek += bytes
    }
    if (aktuell.length) delar.push(aktuell)
    delar.forEach((rader, index) => {
      const namn = `${bas}.${String(index + 1).padStart(2, '0')}.json`
      const huvud = JSON.stringify({ familj, kategori, schema: format.KOMPAKT_SCHEMA })
      const innehall = `${huvud.slice(0, -1)},"regler":[\n${rader.map((r) => r.rad).join(',\n')}\n]}\n`
      filer.set(namn, innehall)
      filLista.push({ fil: namn, regler: rader.length, sha256: sha256(innehall) })
      indexFiler.push({
        fil: namn,
        familj,
        kategori,
        steg: [...new Set(rader.map((r) => r.regel.steg))].sort(),
        ids: rader.map((r) => r.regel.id),
      })
    })
  }
  if (fel.length) return { fel, varningar }
  const { generatedDataHashOf } = require('./generate-ediel-rule-index.cjs')
  const indexText = `{"filer":[\n${indexFiler.map((post) => JSON.stringify(post)).join(',\n')}\n],"generatedDataHash":${JSON.stringify(generatedDataHashOf(regler))},"kalla":${JSON.stringify(kallaInfo)},"schema":${JSON.stringify(format.INDEX_SCHEMA)}}\n`
  filer.set('index.json', indexText)
  filLista.push({ fil: 'index.json', regler: 0, sha256: sha256(indexText) })

  const perKategori = {}
  const perSakerhet = {}
  const perIdKalla = {}
  for (const grupp of grupper) perIdKalla[grupp.idKalla] = (perIdKalla[grupp.idKalla] ?? 0) + 1
  for (const regel of regler) {
    perKategori[regel.kategori] = (perKategori[regel.kategori] ?? 0) + 1
    for (const period of regel.perioder) perSakerhet[period.sakerhet] = (perSakerhet[period.sakerhet] ?? 0) + 1
  }
  const generatorText = fs.readFileSync(__filename, 'utf8').replace(/\r\n/g, '\n')
  const manifest = canonical({
    schema: 'gridex-ediel-rules-generated-v1',
    generator: { fil: 'scripts/generate-ediel-rules.cjs', version: GENERATOR_VERSION, sha256: sha256(generatorText) },
    kalla: kallaData.kalla,
    urval: {
      taMed: [...taMed].sort(),
      taInteMed: [...taInteMed].sort(),
      utelamnadePerSakerhet: utelamnade,
      utanfor: 'aldrig (arkivfilen läses inte)',
    },
    regler: {
      antal: regler.length,
      matrisrader: utkast.length,
      katalogluckor: katalog.length,
      katalogluckorIMatrisen: katalogIMatrisen.sort(),
      perKategori,
      perioderPerSakerhet: perSakerhet,
      idKalla: perIdKalla,
      sammanslagna26A27A: sammanslagna,
      parade26A27AEnergidelning: energidelning,
      ejSammanslagnaTvetydiga: tvetydiga,
    },
    overrides: { filer: overrideFiler, antal: overrides.size, utelamnade: overrideUtelamnade },
    tacktaAvHandskrivnaRegler: tackta,
    faltkravBehallnaTrotsHandskrivenRegel: behallnaFaltkrav,
    filer: filLista,
  })
  filer.set(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
  return { filer, manifest, varningar, fel: [] }
}

/** Jämför genererat med det som ligger i generated/. Tom lista = aktuellt. */
function diffGenerated(root, filer) {
  const dir = path.join(root, GENERATED_DIR)
  const fel = []
  const befintliga = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
  for (const namn of befintliga) if (!filer.has(namn)) fel.push(`${GENERATED_DIR}/${namn}: ska inte finnas`)
  for (const [namn, innehall] of filer) {
    const file = path.join(dir, namn)
    if (!fs.existsSync(file)) fel.push(`${GENERATED_DIR}/${namn}: saknas`)
    else if (fs.readFileSync(file, 'utf8') !== innehall) fel.push(`${GENERATED_DIR}/${namn}: inte aktuell`)
  }
  return fel
}

function writeGenerated(root, filer) {
  const dir = path.join(root, GENERATED_DIR)
  fs.mkdirSync(dir, { recursive: true })
  for (const namn of fs.readdirSync(dir)) if (!filer.has(namn)) fs.rmSync(path.join(dir, namn))
  for (const [namn, innehall] of filer) fs.writeFileSync(path.join(dir, namn), innehall)
}

function parseArgs(argv) {
  const args = { check: false, torr: false, exportArg: null, overridesDir: OVERRIDES_DIR }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--check') args.check = true
    else if (arg === '--torr') args.torr = true
    else if (arg === '--overrides') args.overridesDir = argv[(i += 1)]
    else if (arg.startsWith('--')) throw new Error(`okänt argument ${arg}`)
    else if (args.exportArg === null) args.exportArg = arg
    else throw new Error(`för många argument: ${arg}`)
  }
  if (args.check && args.torr) throw new Error('--check och --torr kan inte kombineras')
  if (!args.overridesDir) throw new Error('--overrides kräver en katalog')
  return args
}

module.exports = {
  GENERATED_DIR,
  GENERATOR_VERSION,
  LOCKED_EXPORT,
  MANIFEST,
  OVERRIDES_DIR,
  UNLOCKED_EXPORT,
  diffGenerated,
  generate,
  kategoriFor,
  readOverrides,
  resolveExport,
  slug,
}

if (require.main === module) {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    console.error('Användning: node scripts/generate-ediel-rules.cjs [<export>] [--overrides <katalog>] [--check | --torr]')
    process.exit(2)
  }
  let resultat
  try {
    resultat = generate({ root: ROOT, exportArg: args.exportArg, overridesDir: args.overridesDir })
  } catch (error) {
    console.error(`Generatorn stoppade: ${error.message}`)
    process.exit(1)
  }
  for (const varning of resultat.varningar) console.warn(`VARNING ${varning}`)
  if (resultat.fel.length) {
    console.error(`Generatorn vägrar (${resultat.fel.length} fel):`)
    for (const text of resultat.fel) console.error(`- ${text}`)
    process.exit(1)
  }
  const { regler } = resultat.manifest
  const sammanfattning = `${regler.antal} regler ur ${regler.matrisrader} matrisrader; per kategori ${JSON.stringify(regler.perKategori)}; ${regler.sammanslagna26A27A} sammanslagna 26.A+27.A; ${regler.parade26A27AEnergidelning} parade luckrader för energidelning`
  if (args.torr) {
    console.log(`Torrkörning OK: ${sammanfattning}. Inget skrevs.`)
  } else if (args.check) {
    const fel = diffGenerated(ROOT, resultat.filer)
    if (fel.length) {
      console.error(`${GENERATED_DIR} är inte aktuell (${fel.length}). Kör: node scripts/generate-ediel-rules.cjs`)
      for (const text of fel.slice(0, 20)) console.error(`- ${text}`)
      process.exit(1)
    }
    console.log(`${GENERATED_DIR} är aktuell: ${sammanfattning}.`)
  } else {
    writeGenerated(ROOT, resultat.filer)
    console.log(`Skrev ${GENERATED_DIR}: ${sammanfattning}.`)
    const index = require('./generate-ediel-rule-index.cjs')
    process.exitCode = index.main(ROOT, { check: false })
  }
}
