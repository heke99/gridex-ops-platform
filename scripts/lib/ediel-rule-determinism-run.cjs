'use strict'

// Körs som underprocess av __tests__/ediel-rule-determinism.test.ts med olika
// TZ och LANG/LC_ALL. Stubbar alla klock- och slumpkällor så att de kastar,
// laddar sedan registret, kör evaluateRule, explainRule och param för varje
// regel över en tabell av fakta och tidpunkter, och skriver en sha256 över
// utdata (utgåvans hash ersatt med en platshållare).

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { ALLOWED_EXTERNAL, RULES_DIR, createLoader, scanRuleTree, transpile } = require('../generate-ediel-rule-index.cjs')

const root = path.resolve(__dirname, '../..')

// Transpilera i förväg, så att laddningen under stubbarna inte kör TypeScript-kompilatorn.
const transpiled = new Map()
const filer = [
  ...scanRuleTree(root).files.map((file) => path.join(root, RULES_DIR, file)),
  ...ALLOWED_EXTERNAL.map((file) => path.join(root, file)),
]
for (const file of filer) transpiled.set(file, transpile(fs.readFileSync(file, 'utf8')))

// Tidpunkter runt periodbyten, helger, sommartid och tabellens gränser.
const TIDER = [
  '2025-12-31T12:00:00+01:00',
  '2026-01-01T00:00:00+01:00',
  '2026-03-29T00:30:00Z',
  '2026-04-02T23:59:59.999+02:00',
  '2026-06-18T22:00:00Z',
  '2026-10-25T00:30:00Z',
  '2026-12-23T16:00:00+01:00',
  '2026-12-28T10:00:00+01:00',
  '2026-12-30T22:59:59.999Z',
  '2026-12-30T23:00:00Z',
  '2026-12-31T00:30:00+01:00',
  '2027-01-02T10:00:00-05:00',
  '2027-03-28T01:30:00Z',
  '2030-12-31T23:59:59.123456+01:00',
]

const FAKTA = {
  'ACK-FRIST-30MIN': [
    {},
    { kvitteradAt: '2026-12-31T00:10:00+01:00' },
    { kvitteradAt: '2027-01-02T10:30:00.001-05:00' },
    { kontrolleradAt: '2027-01-01T00:00:00Z' },
    { kvitteradAt: '' },
  ],
  'Z04L-FRIST': [
    { utlosandeVariant: 'Z03L', z03lStatus: 'aktiv' },
    { utlosandeVariant: 'Z03L', z03lStatus: 'aktiv', z04lMottagenAt: '2027-01-04T23:59:59.999+01:00' },
    { utlosandeVariant: 'Z03L', z03lStatus: 'aktiv', z04lMottagenAt: '2027-01-01T00:30:00+01:00' },
    { utlosandeVariant: 'Z03L', z03lStatus: 'aktiv', kontrolleradAt: '2027-01-05T00:00:00+01:00' },
    { utlosandeVariant: 'Z03L', z03lStatus: 'avvisad' },
    { utlosandeVariant: 'Z03LK', z03lStatus: 'aktiv' },
    { utlosandeVariant: 'Z03L', z03lStatus: 'aktiv', z04lMottagenAt: '2027-01-04T12:00' },
  ],
  // Utvärderaren utiltsfaltkontroll (UTILTS-mottagning, spår 6b): en regel per kontrolltyp.
  'UTILTS-MOTT-313-KOD': [{ varden: [] }, { varden: ['AB'] }, { varden: ['XX'] }],
  'UTILTS-MOTT-311-BPI': [{ varden: ['23-DDQ-E31-T'], typ: 'E31' }, { varden: ['23-DDQ-S05-A06'], typ: 'S05' }],
  'UTILTS-MOTT-509-SAKNAS': [{ varden: [] }, { varden: ['DDQ'] }],
  'UTILTS-MOTT-512-FRAMTID': [
    { tider: ['2026-12-01T00:20:00+02:00'], mottagen: '2026-10-01T20:00:00Z' },
    { tider: ['2026-07-01T00:20:00+02:00'], mottagen: '2026-10-01T20:00:00Z' },
    { tider: ['2026-12-01T00:20:00+02:00'] },
  ],
  'UTILTS-MOTT-508-PAR': [{ par: [['806', '30']] }, { par: [['806', '15']] }],
  'UTILTS-MOTT-311-ROLL': [{ par: [['DGI', 'DDQ']] }, { par: [['DDQ', 'DDQ']] }],
  'UTILTS-MOTT-E50-LEVERANS': [
    { fran: '2026-07-01T00:00:00+02:00', till: '2026-07-01T00:15:00+02:00', leveransFran: '2026-08-01T00:00:00+02:00', leveransTill: null },
    { fran: '2026-07-01T00:00:00+02:00', till: '2026-07-01T00:15:00+02:00', leveransFran: '2026-06-01T00:00:00+02:00', leveransTill: null },
    { fran: '2026-07-01T00:00:00+02:00', till: '2026-07-01T00:15:00+02:00' },
  ],
}

const fail = (namn) =>
  function stubbad() {
    throw new Error(`ediel_nondeterministic:${namn}`)
  }

function installStubs() {
  const RealDate = Date
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) throw new Error('ediel_nondeterministic:new Date()')
      super(...args)
    }
    static now() {
      throw new Error('ediel_nondeterministic:Date.now')
    }
  }
  Math.random = fail('Math.random')
  globalThis.crypto.getRandomValues = fail('crypto.getRandomValues')
  globalThis.crypto.randomUUID = fail('crypto.randomUUID')
  globalThis.performance.now = fail('performance.now')
  Object.defineProperty(globalThis.performance, 'timeOrigin', { get: fail('performance.timeOrigin') })
  process.hrtime = fail('process.hrtime')
  process.hrtime.bigint = fail('process.hrtime.bigint')
  process.uptime = fail('process.uptime')
  process.getBuiltinModule = fail('process.getBuiltinModule')
  globalThis.require = fail('require')
  // Intl.DateTimeFormat utan uttrycklig timeZone läser värdens tidszon.
  const RealDateTimeFormat = Intl.DateTimeFormat
  const DateTimeFormat = function DateTimeFormat(locales, options) {
    if (!options || typeof options.timeZone !== 'string') throw new Error('ediel_nondeterministic:Intl.DateTimeFormat utan timeZone')
    return new RealDateTimeFormat(locales, options)
  }
  DateTimeFormat.prototype = RealDateTimeFormat.prototype
  DateTimeFormat.supportedLocalesOf = RealDateTimeFormat.supportedLocalesOf
  Intl.DateTimeFormat = DateTimeFormat
}

function stubsActive() {
  const probes = [
    () => Date.now(),
    () => new Date(),
    () => Math.random(),
    () => globalThis.crypto.getRandomValues(new Uint8Array(1)),
    () => globalThis.performance.now(),
    () => process.hrtime(),
    () => process.uptime(),
    () => globalThis.performance.timeOrigin,
    () => process.getBuiltinModule('node:fs'),
    () => globalThis.require('node:fs'),
    () => new Intl.DateTimeFormat('sv-SE').format(0),
  ]
  return probes.every((probe) => {
    try {
      probe()
      return false
    } catch (error) {
      return String(error.message).startsWith('ediel_nondeterministic:')
    }
  })
}

function capture(fn) {
  try {
    return { ok: fn() }
  } catch (error) {
    return { fel: String(error.message) }
  }
}

const miljo = {
  tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  locale: Intl.DateTimeFormat().resolvedOptions().locale,
}

installStubs()
const registry = createLoader(root, { allowRegistry: true, transpiled })(path.join(root, RULES_DIR, 'registry.ts'))
const utdata = []
for (const id of registry.allRuleIds()) {
  const rule = registry.getRule(id)
  const nycklar = [...new Set(rule.perioder.flatMap((period) => Object.keys(period.params)))].sort()
  for (const at of TIDER) {
    utdata.push([id, at, 'explain', capture(() => registry.explainRule(id, at))])
    for (const key of nycklar) utdata.push([id, at, 'param', key, capture(() => registry.param(id, key, at))])
    for (const fakta of FAKTA[id] ?? [{}]) {
      utdata.push([id, at, 'evaluate', fakta, capture(() => registry.evaluateRule(id, fakta, at))])
    }
  }
}

// Fel per kod. En zonlös tid räknas för sig, eftersom den är det vanligaste felet vid anrop.
function felPerKod(rader) {
  const antal = {}
  for (const rad of rader) {
    const fel = rad[rad.length - 1].fel
    if (fel === undefined) continue
    const kod = /^ediel_rule_invalid_instant:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(fel) ? 'zonlos' : fel.split(':')[0]
    antal[kod] = (antal[kod] ?? 0) + 1
  }
  return antal
}

const text = JSON.stringify(utdata).replaceAll(registry.editionHash(), '<utgava>')
process.stdout.write(
  JSON.stringify({
    hash: crypto.createHash('sha256').update(text).digest('hex'),
    antal: utdata.length,
    lyckade: utdata.filter((rad) => 'ok' in rad[rad.length - 1]).length,
    felPerKod: felPerKod(utdata),
    stubbar: stubsActive(),
    nondeterministic: text.includes('ediel_nondeterministic:'),
    miljo,
  }),
)
