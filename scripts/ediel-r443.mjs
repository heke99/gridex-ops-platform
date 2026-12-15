// Run from the repository root with Node 22. Output contains licensed source data. Keep it private.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, createReadStream, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import * as XLSX from 'xlsx'
import { runnerImport } from 'vite'

assert.equal(process.argv.length, 4, 'node scripts/ediel-r443.mjs PACKAGE NEW_OUTPUT_DIRECTORY')
const root = realpathSync(process.argv[2])
const out = join(realpathSync(dirname(resolve(process.argv[3]))), resolve(process.argv[3]).split(sep).at(-1))
for (const base of [root, realpathSync('.')]) assert(!out.startsWith(base + sep))
function file(name) {
  const path = realpathSync(join(root, name))
  assert(path.startsWith(root + sep), name)
  return path
}
async function hash(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}
async function* lines(name) {
  const stream = createReadStream(file(name), { encoding: 'utf8' })
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) yield line
}
const sums = 'SHA256SUMS.txt'
assert.equal(await hash(file(sums)), 'e5feb60fbcc2fd2b480e4b62940a00c0aa1ff67d339278436f6ec471046b215f')
const verified = new Set()
for await (const line of lines(sums)) {
  const name = line.slice(66)
  assert(!verified.has(name))
  assert.equal(await hash(file(name)), line.slice(0,64), name)
  verified.add(name)
}
assert.equal(verified.size, 147)
async function* rows(name) {
  assert(verified.has(name), name)
  for await (const line of lines(name)) yield JSON.parse(line)
}
const vite = { configFile: false, resolve: { alias: { '@': process.cwd() } } }
const { module: rules } = await runnerImport('./lib/ediel/rulebook/r443.ts', vite)
const { module: registry } = await runnerImport('./lib/ediel/rulebook/faltkrav.ts', vite)
const { module: dates } = await runnerImport('./lib/ediel/prodat/prodatDateFields.ts', vite)
const { module: readings } = await runnerImport('./lib/ediel/prodat/prodatRegisterReadings.ts', vite)
const { module: { parseUna } } = await runnerImport('./lib/ediel/core/una.ts', vite)
const una = parseUna(null)
const { module: registerReader } = await runnerImport('./lib/ediel/prodat/prodatRegisterGroups.ts', vite)
const { module: parties } = await runnerImport('./lib/ediel/prodat/prodatPartyFields.ts', vite)
const { module: documents } = await runnerImport('./lib/ediel/prodat/prodatDocumentFields.ts', vite)
assert.equal(await hash(file('R44.3/manifest.json')), rules.manifest)
// Source 40 is part of the verified package. Codes may span multiple rows.
const listFile = 'Kallor/40.xls'
assert(verified.has(listFile))
const bytes = readFileSync(file(listFile))
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'f8d58d9855b6fed2b9ba873799ba64a6ec4aeffdb7b25d54cb9822978985420a')
const sheet = XLSX.read(bytes, { type: 'buffer' }).Sheets['Kodlista v1.7']
const codeRows = XLSX.utils.sheet_to_json(sheet, {header: 1}).filter(row => typeof row[0] === 'number')
const registerCodes = new Set(codeRows.map(row => String(row[0])))
assert.equal(codeRows.length, 118)
assert.equal(registerCodes.size, 116)
mkdirSync(out, { mode: 0o700 })
const db = new DatabaseSync(join(out, 'index.sqlite'))
db.exec(`BEGIN;
  CREATE TABLE entry (register TEXT, id TEXT, profile TEXT, data TEXT NOT NULL, PRIMARY KEY(register,id)) STRICT;
  CREATE INDEX by_profile ON entry(profile);
  CREATE TABLE evidence (field TEXT, branch TEXT, expected TEXT, actual TEXT, PRIMARY KEY(field,branch)) STRICT;`)
const insert = db.prepare('INSERT INTO entry VALUES (?,?,?,?)')
const proof = db.prepare('INSERT INTO evidence VALUES (?,?,?,?)')
const lookup = db.prepare('SELECT data FROM entry WHERE register=? AND id=?')
function get(register, id) {
  const row = lookup.get(register, id)
  assert(row, register + '/' + id)
  return JSON.parse(row.data)
}
const identifiers = { profilkombinationer: 'set_id', processval: 'Profil', nya_prov: 'Prov', fallprov: 'Prov' }
const registers = new Set()
for await (const row of rows('Uppfoljning/register.jsonl')) registers.add(row.register)
for (const register of [...registers, 'r443/bevis','r443/sakgranser','r443/lasordning']) {
  const key = identifiers[register.split('/')[1]] ?? (register === 'r443/sakgranser' ? 'Ärende' :
    register === 'r443/lasordning' ? 'Steg' : 'ID')
  for await (const row of rows('R44.3/' + register + '.jsonl')) {
    assert(row[key])
    insert.run(register, row[key], row.Profil ?? null, JSON.stringify(row))
  }
}
const fields = 'agent/falt_samlade'
const profiles = new Set()
for await (const row of rows('R44.3/' + fields + '.jsonl')) {
  for (const id of [row.falt.ID, row.uppslag.ID, row.prov['Fält-ID']]) assert.equal(id, row.id)
  for (const profile of [row.falt.Profil, row.uppslag['Profil-ID'], row.profil.Profil]) assert.equal(profile, row.profil_id)
  assert.equal(row.falt.Profilkrav, row.uppslag.Profil)
  for (const key of ['Fält','Kedja','Variant']) assert.equal(row.prov[key], row.falt[key], row.id + '/' + key)
  assert(['In','Ut','In / ut','Svar','Svar på original'].includes(row.falt.Riktning))
  profiles.add(row.profil_id)
  insert.run(fields, row.id, row.profil_id, JSON.stringify(row))
}
assert.equal(profiles.size, 119)
db.exec('CREATE TABLE edition(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL) STRICT')
db.prepare('INSERT INTO edition VALUES (?,?)').run('R44.3', rules.manifest)
const results = []
const counts = {}
// Independent positive and negative inputs from Villkorsprov, not inferred from the evaluator.
const conditions = new Map([
  ['D00', [{ endUser: true, endUserAddressKnown: true }, { endUser: false }]],
  ['D01', [{ installation: true }, { installation: false }]],
  ['D02', [{ installation: true, postCodeKnown: true }, { installation: true, postCodeKnown: false }]],
  ['D03', [{ installation: true, cityKnown: true }, { installation: true, cityKnown: false }]],
  ['D04', [{ invoiceAddressDiffers: true }, { invoiceAddressDiffers: false }]],
  ['D05', [{ invoicee: true }, { invoicee: false }]],
  ['D06', [{ invoicee: true, invoiceAddressKnown: true }, { invoicee: true, invoiceAddressKnown: false }]],
  ['D07', [{ registers: 2 }, { registers: 1 }]],
  ['D17', [{ fixedEnd: true }, { fixedEnd: false }]],
  ['D75', [{ testTraffic: true }, { testTraffic: false }]],
  ['D76', [{ originalComponent: true }, { originalComponent: false }]],
  ['D77', [{ isContrl: false }, { isContrl: true }]],
])
for (const [ids, key] of [
  [['D08','D11','D43'], 'reading'], [['D09'], 'death'], [['D10'], 'beforeSupply'],
  [['D12'], 'endUser'], [['D15'], 'settlementChanged'], [['D16'], 'productChanged'],
  [['D18'], 'naturalPerson'], [['D19'], 'originalPurpose'], [['D27'], 'exchange'],
  [['D33','D45'], 'volume'], [['D40'], 'amount'], [['D42'], 'price'], [['D47'], 'peak'],
  [['D50'], 'finalShare'], [['D66'], 'documentCode'], [['D67'], 'documentId'],
  [['D68'], 'subordinate'], [['D70'], 'transactionIdentified'], [['D74'], 'supportedFamily'],
]) for (const id of ids) conditions.set(id, [{ [key]: true }, { [key]: false }])
for (const id of ['D20','D21','D28','D29','D30','D31','D36','D39','D41'])
  conditions.set(id, [{ productRequirement: 'R' }, {}])
for (const id of ['D23','D46','D49'])
  conditions.set(id, [{ belowApproved: true, share: false }, { belowApproved: false }])
for (const id of ['D25','D53']) conditions.set(id, [{ object: 'point' }, { object: 'station' }])
for (const id of ['D26','D54']) conditions.set(id, [{ object: 'station' }, { object: 'point' }])
for (let n = 55; n <= 65; n++) conditions.set('D' + n, [{ readableOriginal: true }, { readableOriginal: false }])
conditions.set('D13', [{ production: 'start' }, { production: 'end' }])
conditions.set('D14', [{ production: 'end' }, { production: 'start' }])
conditions.set('D22', [{ usesNormalCount: true, esett: false }, { usesNormalCount: true, esett: true }])
conditions.set('D24', [{ share: true, normal: 10, actual: 9 }, { share: true, normal: 10, actual: 10 }])
conditions.set('D32', [{ observations: 2 }, { observations: 1 }])
conditions.set('D34', [{ amountOnly: false }, { amountOnly: true }])
conditions.set('D35', [{ dailySettled: false, prodatRelated: true }, { dailySettled: true }])
conditions.set('D37', [{ method: 'quarter', reading: true }, { method: 'quarter', reading: false }])
conditions.set('D38', [{ reading: true, firstReading: true }, { reading: true, firstReading: false }])
conditions.set('D44', [{ reading: true }, { reading: true }])
conditions.set('D48', [{ peak: true, timed: true }, { peak: true, timed: false }])
conditions.set('D51', [{ areas: 'single' }, { areas: 'pair' }])
conditions.set('D52', [{ areas: 'pair' }, { areas: 'single' }])
conditions.set('D69', [{ error: '41' }, { error: '100' }])
conditions.set('D71', [{ positive: true, originalCode: 'Z03', has209: true },
  { positive: true, originalCode: 'Z13', has209: false }])
conditions.set('D72', [{ positive: true, has226: true }, { positive: false, has226: false }])
conditions.set('D73', [{ error: '40' }, { error: '42' }])
assert.equal(conditions.size, 78)
const manualB = new Set(['D10','D15','D16','D18','D20','D21','D28','D29','D30','D31','D32',
  'D35','D36','D39','D41','D44','D50','D74'])
let predicates = 0
const forms = new Map()
for await (const example of rows('R44.3/r443/formatval.jsonl')) {
  const key = example.Fil + '/' + example['Fält']
  assert(!forms.has(key))
  forms.set(key, example)
}
assert.equal(forms.size, 30)
const contentCases = {
  '203': ['202802292359','202702292359'],
  '102': ['20280229','20270229'],
  '805': ['1','2'],
  '719': ['202702280000202703010000','202702280000202702290000'],
  '406-SE': ['+0100','+0200'],
  '406': ['+0100','+0160'],
  max25: ['Å'.repeat(25),'Å'.repeat(26)],
  area3: ['ABC','ABCD'],
  integer15: ['123456789012345','1.2'],
}
// Independent source expectations for generic A and B pairs. Specialized
// conditional free text is kept with the record, never auto-approved.
const genericCases = new Map([
  ['Godta endast denna fältkontroll', ['present','Obligatoriskt fält saknas i aktiv grupp','Stoppa egen sändning. Vid mottagning se felregeln.']],
  ['Godta frånvaron', ['omit','Närvarande med ogiltigt format','Stoppa felaktigt värde, pröva mottagningsregel']],
  ['Behåll utelämnat', ['omit','Avsändaren försöker lägga till fältet','Stoppa egen förekomst. Mottaget extrafält bedöms separat.']],
])

// Independent wire examples from the party component positions. A uses the first
// component for the scalar width check. The reader also checks the remaining slots.
const partyCases = {
  UD: { raw: 'NAD+UD+USER::89++Test+.:Box?:3+Norra Å++00123+SE',
    values: { 229:'.\nBox:3', 231:'00123', 232:'Norra Å' } },
  IT: { raw: 'NAD+IT+SITE::89+++.:A?+B+Norra  Å++00A23+SE',
    values: { 233:'SITE', 234:'.\nA+B', 235:'00A23', 236:'Norra  Å' } },
  IV: { raw: 'NAD+IV+BILL::89++Test:Anna+.:Box?:3+Norra Å++00123+SE',
    values: { 250:'BILL', 251:'Test\nAnna', 252:'.\nBox:3', 253:'00123', 317:'Norra Å', 318:'SE', Fakturamottagare:'IV' } },
}
function partyProbe(role, number, record) {
  const { raw, values } = partyCases[role]
  const line = 'LIN+1++SITE:::89'
  const first = [line, raw]
  const expected = values[number]
  const read = segments => number === 'Fakturamottagare'
    ? (parties.prodatPartySegmentFromSource('IV', segments) ? 'IV' : null)
    : parties.prodatPartyState(number, segments).value
  record('party-value', expected, read(first))
  record('party-syntax', '0', String(parties.prodatPartySyntaxIssues(first).length))
  const omitted = { 235: 'NAD+IT+SITE::89+++.:A?+B+Norra  Å+++SE',
    236: 'NAD+IT+SITE::89+++.:A?+B+++00A23+SE', 252: 'NAD+IV+BILL::89++Test:Anna++Norra Å++00123+SE' }
  const negative = omitted[number] ? [line, omitted[number]] : [line]
  record('party-absent', 'null', String(read(negative)))
  record('party-optional-syntax','0',String(parties.prodatPartySyntaxIssues(negative).length))
  record('party-next-object', 'null', String(read([line, 'LIN+2++SITE:::89', raw])))
  const other = role === 'IV' ? partyCases.UD.raw : partyCases.IV.raw
  record('party-other-role', 'null', String(read([line,other])))
  if (number === '233') {
    record('party-wrong-point','true',String(parties.prodatPartySyntaxIssues(['LIN+1++OTHER:::89',raw]).some(issue => issue.fieldNumber === number)))
  }
  if (number === '250') {
    record('party-missing-agency','true',String(parties.prodatPartyState(number,[line,raw.replace('BILL::89','BILL')]).malformed))
  }
  if (number === '251') {
    const reverse = [line,raw.replace('Test:Anna','Anna:Test')]
    record('party-reversed-name','Anna\nTest',read(reverse))
    record('party-reversed-syntax','0',String(parties.prodatPartySyntaxIssues(reverse).length))
  }
  return { role, segments: first, expected, actual: read(first), negative, absent: read(negative) }
}

function registerProbe(code, record) {
  const segments = ['LIN+1++A:::89+1:1','LIN+2++A:::89+1:2','LIN+3++B:::89+1:1','LIN+4++B:::89+1:2']
  const group = rows => registerReader.prodatRegisterGroups(rows, undefined, code)
  const { groups, problems } = group(segments)
  record('register-pairs','0',String(problems.length))
  record('register-restart','1,2,1,2',groups.map(g => g.registerIndex).join(','))
  const single = ['LIN+1++A:::89']
  record('register-single','0',String(group(single).problems.length))
  for (const [key, rows] of Object.entries({
    gap: [segments[0], 'LIN+2++A:::89+1:3'], duplicate: [segments[0], 'LIN+2++A:::89+1:1'],
    global: [...segments.slice(0,2),'LIN+3++B:::89+1:3','LIN+4++B:::89+1:4'], extra: [segments[0]],
  })) record('register-' + key,'true',String(group(rows).problems.some(p => p.fieldNumber === '258')))
  return { segments, single }
}

function readingProbe(code, number, record) {
  const [qualifier, left, right] = {
    214:['Z02','1','2'], 218:['Z05','6','7'], 259:['Z16','201','202'],
  }[number]
  const pair = value => ['CCI++' + qualifier, 'CAV+:::' + value]
  const first = 'LIN+1++A:::89+1:1', second = 'LIN+2++A:::89+1:2'
  const segments = [first, ...pair(left), second, ...pair(right)]
  const read = rows => {
    const { groups, problems } = registerReader.prodatRegisterGroups(rows, undefined, code)
    assert.deepEqual(problems, [])
    return groups.map(g => readings.prodatRegisterReadingState(number, g.effectiveSegments, una))
  }
  const both = read(segments)
  record('reading-own', left + '/' + right, both.map(x => x.malformed ? 'invalid' : x.value).join('/'))
  const missing = [first, ...pair(left), second]
  record('reading-no-inheritance','false',String(read(missing)[1].present))
  record('reading-no-backfill','false',String(read([first,second,...pair(right)])[0].present))
  record('reading-duplicate','true',String(read([...segments,...pair(right)])[1].malformed))
  record('reading-wrong-component','true',String(read([...missing,'CCI++' + qualifier,'CAV+' + right])[1].malformed))
  return { segments, missing, values: both.map(x => x.value), list: number === '259' ? listFile : null }
}

function check(row) {
  const { falt: f, uppslag: u, prov } = row
  const field = { id: row.id, profile: row.profil_id, requirement: f.Profilkrav, sourceFormat: f['Format från v57'],
    limits: f['Max per förälder'].split('/').map(Number), format: u['Tekniskt format'], handling: u.Hantering }
  const prodat = row.familj === 'P'
  const number = f['Fält']
  const form = prodat ? forms.get((f['Kalender-ID'] === 'P26' ? '2/' : '1/') + number) : null
  if (form) assert.equal(form['Tillämpning'], field.sourceFormat, row.id)
  if (prodat && number === '202') field.expectedValue = f.Variant.slice(0,3)
  if (prodat && number === '223') field.expectedValue = f['Kodunderlag v57']
  if (prodat && number === '312') field.expectedValue = f['Kalender-ID'] === 'P26' ? 'E2SE6A' : 'E2SE7A'
  if (prodat && number === '311') field.expectedValue = '23-' + f.Roll + '-PRODAT'
  if (form?.['Kod eller element'] === '3035') field.expectedValue = field.sourceFormat.split('fast ')[1]
  if (prodat && number === '314') field.sequentialLine = true
  const range = rules.width(field.format)
  assert(range, field.format)
  const sample = { active: true, ordinal: field.limits, direction: f.Riktning === 'In' ? 'inbound' : 'outbound', value: '1'.repeat(range.max) }
  if (f['Villkors-ID'] === 'D11') sample.ordinal = [999, 1, 1, 1]
  if (row.id.startsWith('FK-ENV-UNA-')) sample.value = ":+.? '"[Number(row.id.at(-1)) - 1]
  if (/^(?:E2SE[67]A|[ZSE]\d{2})$/.test(prov['Prov A'])) sample.value = prov['Prov A']
  const kind = field.requirement === 'X' ? null : rules.contentRule(field.sourceFormat)
  const calendar = kind === '203'
  if (kind) sample.value = contentCases[kind][0]
  const condition = prodat && field.requirement === 'D' ? f['Villkors-ID'] : null
  const role = condition && Object.keys(partyCases).find(key => Object.hasOwn(partyCases[key].values, number))
  if (role) sample.value = partyCases[role].values[number].split('\n')[0]
  if (condition && ['218','231','235','253','259','310','323'].includes(number)) field.conditionalField = number
  if (condition === 'D07') sample.value = '1'
  if (condition === 'D08' || condition === 'D11') {
    sample.value = {214:'1',218:'6',259:'201'}[number]
    if (number === '259') field.registerCodes = registerCodes
  }
  if (condition === 'D09') sample.value = 'Z41'
  if (condition === 'D17' && prov['Prov A'].includes('2027-03-01')) sample.value = '202703010000'
  if (condition === 'D18') sample.value = 'B71'
  if (condition === 'D19') sample.value = 'B72'
  if (prov['Prov A'] === 'Nytt dokument 4711001') sample.value = '4711001'
  if (prov['Prov A'] === '1 på första LIN') {
    sample.ordinal = [1, ...sample.ordinal.slice(1)]
    sample.value = '1'
  }
  if (prov['Prov A'] === 'Unikt transaktions-id 98001') sample.value = '98001'
  if (field.expectedValue !== undefined) {
    if (['202','223','312'].includes(number)) assert.equal(sample.value,field.expectedValue,row.id)
    sample.value = field.expectedValue
  }
  if (form && number === '508') {
    sample.value = '15'
    sample.formatCode = '806'
  }
  let input
  const run = changes => {
    input = { ...sample, ...changes }
    return rules.fieldDecision(field, input)
  }
  const record = (branch, expected, actual) => {
    if (expected === 'stop' && input.direction === 'inbound') expected = 'review'
    assert.equal(actual, expected, row.id + '/' + branch)
    proof.run(row.id, branch, expected, actual)
    const result = { gren: branch, utfall: actual, indata: input, prov: prov['Prov ' + branch], facit: prov['Förväntat ' + branch] }
    if ((branch === 'A' || branch === 'B') && input && f.Riktning === 'In / ut') {
      const received = { ...input, direction: 'inbound' }
      const observed = rules.fieldDecision(field, received)
      const wanted = expected === 'stop' ? 'review' : expected
      assert.equal(observed, wanted, row.id + '/' + branch + '-in')
      proof.run(row.id, branch + '-in', wanted, observed)
      result.inkommande = { indata: received, utfall: observed }
    }
    return result
  }
  let a, b
  switch (field.handling) {
    case 'Endast hänvisning':
      assert.notEqual(u['Primär rad'], row.id)
      get(fields, u['Primär rad'])
      a = record('A', 'reference', run({ value: null }))
      b = record('B', 'reference', run({}))
      break
    case 'Mottagningsundantag':
      a = record('A', 'eligible', rules.previousEditionWindow('2027-04-14T12:00:00Z') ? 'eligible' : 'outside')
      b = record('B', 'outside', rules.previousEditionWindow('2027-04-15T12:00:00Z') ? 'eligible' : 'outside')
      break
    case 'Versionsval':
      a = record('A', 'present', run({ value: prov['Prov A'] }))
      b = record('B', 'stop', run({ value: null }))
      break
    case 'Krävs i grupp':
      a = record('A', 'present', run({}))
      b = record('B', 'stop', run({ value: null }))
      break
    case 'Valfri':
      a = record('A', 'omit', run({ value: null }))
      b = record('B', 'stop', run({ value: kind ? contentCases[kind][1] : '1'.repeat(range.max + 1) }))
      break
    case 'Utesluten':
    case 'Utelämna lokalt':
      a = record('A', 'omit', run({ value: null }))
      b = field.handling === 'Utelämna lokalt' ? record('B', 'review', run({ direction: 'inbound' })) :
        record('B', 'stop', run({}))
      break
    case 'Villkor': {
      assert(row.villkor)
      const id = f['Villkors-ID']
      const historicalEnd = id === 'D17' && f.Variant === 'Z14VH'
      const pair = historicalEnd ? [{ fixedEnd: true }, {}] : id === 'D11'
        ? [{ reading: true, register: 1 }, { reading: false, register: 1 }] : conditions.get(id)
      record('unknown', 'review', run({}))
      assert(pair, id)
      const number = f['Fält']
      const yes = rules.resolveCondition(id, pair[0], number)
      const no = rules.resolveCondition(id, pair[1], number)
      const reverse = id === 'D27' && number === '260a'
      const holdB = historicalEnd || manualB.has(id) || (id === 'D08' && number !== '259')
      const omitA = reverse || id === 'D50'
      a = record('A', id === 'D44' ? 'review' : omitA ? 'omit' : 'present',
        run({ resolved: yes, value: omitA ? null : sample.value }))
      b = record('B', holdB ? 'review' : reverse ? 'present' : 'omit',
        run({ resolved: no, value: reverse ? sample.value : null }))
      if (id !== 'D44') {
        record('inverse-A', id === 'D11' ? 'omit' : 'stop',
          run({ resolved: yes, value: omitA ? sample.value : null }))
      }
      if (!holdB) record('inverse-B', 'stop', run({ resolved: no, value: reverse ? null : sample.value }))
      if (id === 'D11') {
        const resolved = rules.resolveCondition(id, { reading: true, register: 18, firstIncluded: true })
        record('repeat', 'present', run({ resolved, ordinal: field.limits }))
        record('repeat-missing', 'stop', run({ resolved, ordinal: field.limits, value: null }))
      }
      predicates++
      break
    }
    default: assert.fail(field.handling)
  }
  const sourceCase = genericCases.get(prov['Förväntat A'])
  if (sourceCase) {
    const [expectedA, exampleB, expectedB] = sourceCase
    assert.equal(prov['Prov B'], exampleB, row.id)
    assert.equal(prov['Förväntat B'], expectedB, row.id)
    assert.equal(a.utfall, expectedA, row.id)
    assert.equal(b.utfall, sample.direction === 'inbound' ? 'review' : 'stop', row.id)
  }
  if (!['Endast hänvisning','Mottagningsundantag'].includes(field.handling)) {
    record('inactive', 'omit', run({ active: false, value: null }))
    record('inactive-extra', 'stop', run({ active: false }))
    field.limits.forEach((_, i) => {
      const ordinal = [...field.limits]
      ordinal[i]++
      record('overflow-' + i, 'stop', run({ ordinal, value: field.requirement === 'X' ? null : sample.value }))
    })
  }
  if (calendar) {
    const resolved = field.requirement === 'D' ? 'R' : undefined
    record('203-leap', 'present', run({ resolved, value: '202802292359' }))
    record('203-nonleap', 'stop', run({ resolved, value: '202702292359' }))
    record('203-clock', 'review', run({ resolved, direction: 'inbound', value: '202701012400' }))
  }
  const applicable = field.requirement !== 'X'
  const resolved = field.requirement === 'D' ? 'R' : undefined
  const reading = ['D08','D11'].includes(condition) ? readingProbe(f.Variant.slice(0,3), number, record) : null
  const register = condition === 'D07' ? registerProbe(f.Variant.slice(0,3), record) : null
  const party = role ? partyProbe(role, number, record) : null
  if (field.conditionalField) {
    const bad = {218:'0',259:'999',310:'Z40',323:'B77'}[number] ?? '001 23'
    if (number === '259') {
      for (const value of registerCodes) record('F259-' + value, 'present', run({ resolved, value }))
      record('F259-list-unknown','review',rules.fieldDecision({ ...field, registerCodes: undefined }, { ...sample, resolved }))
    }
    record('D-invalid', 'stop', run({ resolved, value: bad, direction: 'outbound' }))
    record('D-incoming', 'review', run({ resolved, value: bad, direction: 'inbound' }))
    if (condition === 'D19') {
      const original = { ...field, expectedValue: 'B72' }
      record('D19-same','present', rules.fieldDecision(original, { ...sample, resolved }))
      record('D19-other',sample.direction === 'inbound' ? 'review' : 'stop',
        rules.fieldDecision(original, { ...sample, resolved, value: 'B71' }))
    }
  }
  let reader = null
  if (applicable && prodat && ['202','203'].includes(number)) {
    const bgm = 'BGM+' + f.Variant.slice(0,3) + '+4711001'
    record('BGM-read', sample.value, documents.prodatDocumentValue(number, [bgm]))
    record('BGM-absent', false.toString(), String(documents.prodatDocumentState(number, []).present))
    reader = 'prodatDocumentValue'
  }
  if (applicable && prodat && ['207','208'].includes(number)) {
    const role = number === '207' ? 'FR' : 'DO'
    const nad = 'NAD+' + role + '+11111:160:SVK'
    record('NAD-read', '11111', parties.prodatPartyValue(number, [nad, 'LIN+1']))
    record('NAD-wrong-scope', 'null', String(parties.prodatPartyValue(number, ['LIN+1', nad])))
    reader = 'prodatPartyValue'
  }
  if (applicable && form) {
    const tag = form['Segment och kod']
    if (tag.startsWith('DTM+')) {
      const positive = tag + ':' + form['Exempel • form']
      const negative = tag + ':' + form.Motexempel
      const value = form['Exempel • form'].split(':')[0]
      record('DTM-read', value, dates.prodatDateValue(number, [positive]))
      record('DTM-counterexample', 'true', String(dates.prodatDateState(number, [negative]).malformed))
      record('DTM-duplicate', 'true', String(dates.prodatDateState(number, [positive,positive]).malformed))
      reader = 'prodatDateState'
    } else {
      assert.equal(tag,'NAD')
      const role = form['Exempel • form']
      record('NAD-role', 'true', String(Boolean(parties.prodatPartySegmentFromSource(role,['NAD+' + role]))))
      record('NAD-other', 'null', String(parties.prodatPartySegmentFromSource(role,['NAD+' + form.Motexempel])))
      reader = 'prodatPartySegmentFromSource'
    }
    const evaluate = label => {
      const [value,formatCode] = form[label].split(':')
      return run({ value, formatCode, resolved })
    }
    record('formatval-A', 'present', evaluate('Exempel • form'))
    record('formatval-B', 'stop', evaluate('Motexempel'))
  }
  if (applicable && field.expectedValue !== undefined) {
    const wrong = field.expectedValue.startsWith('23-') ? '23-' + (f.Roll === 'DDQ' ? 'DGI' : 'DDQ') + '-PRODAT'
      : 'X'.repeat(field.expectedValue.length)
    record('profile-value', 'present', run({ resolved }))
    record('profile-other', 'stop', run({ resolved, value: wrong }))
  }
  if (applicable && field.sequentialLine) {
    record('LIN-gap','stop',run({ ordinal: [2,1], value: '3' }))
    record('LIN-next','present',run({ ordinal: [2,1], value: '2' }))
  }
  if (kind && !calendar) {
    const resolved = field.requirement === 'D' ? 'R' : undefined
    const [good, bad] = contentCases[kind]
    record(kind + '-valid', 'present', run({ resolved, value: good }))
    record(kind + '-invalid', 'stop', run({ resolved, value: bad, direction: 'outbound' }))
    record(kind + '-received', 'review', run({ resolved, value: bad, direction: 'inbound' }))
  }
  return { a, b, calendar, kind, reader, party, register, reading, generic: Boolean(sourceCase), form: applicable && form ? form.Placering : null,
    profileValue: applicable ? field.expectedValue ?? null : null }
}

const { module: { rulesForStage } } = await runnerImport('./lib/ediel/rules/registry.ts', vite)
const { module: { canonicalProdat26AFieldRules } } = await runnerImport('./lib/ediel/prodat/prodatFaltPlacering.ts', vite)
const groupNumbers = new Map([
  ['Elanvändare', 'END_USER_GROUP'], ['Anläggning', 'INSTALLATION_GROUP'], ['Fakturamottagare', 'INVOICEE_GROUP'],
])
const qualityKeys = new Map([
  ['observation.quality_planned_quantity_quality', 'planned_quantity_quality'],
  ['observation.quality_meter', 'meter_reading_quality'],
  ['observation.quality_energy', 'quantity_quality'],
  ['observation.quality_peak', 'maximum_power_quality'],
])
const usage = new Map([['required','R'], ['dependent','D'], ['optional','O'], ['forbidden','X']])
const profileRules = new Map()
const errRules = new Map()
function errSources(at) {
  if (!errRules.has(at)) {
    // Handwritten ERR checks also occur under UTILTS with message ERR.
    const all = ['UTILTS_ERR', 'UTILTS'].flatMap(familj =>
      rulesForStage('validering', { familj, kategori: 'falt' }, at + 'T12:00:00+01:00'))
    errRules.set(at, [...new Map(all.filter(r => r.scope.meddelanden.includes('ERR')).map(r => [r.id, r])).values()])
  }
  return errRules.get(at)
}
function registerComparison(row) {
  const { falt: f, uppslag, profil } = row
  const at = profil['Från och med']
  const code = f.Variant.slice(0,3)
  const number = f['Fält']
  if (row.familj === 'U' && code === 'ERR') {
    // The ERR registry binds original fields by matrix ID. It has no ordinary
    // UTILTS presence column. References point to the same primary source.
    const source = uppslag['Primär rad'].replace(/^FK-/, '')
    const matches = errSources(at).flatMap(rule => rule.perioder
      .filter(p => p.matrisId?.some(id => id === source || id === 'FK-' + source)
        && (!p.giltigFran || p.giltigFran <= at) && (!p.giltigTill || at <= p.giltigTill))
      .map(p => ({ id: rule.id, familj: rule.scope.familj, lage: p.lage })))
    assert(matches.length > 0, row.id)
    return { registerfamilj: 'UTILTS_ERR', registerregel: matches, grundkrav_register: null }
  }
  const family = { P: 'PRODAT', U: 'UTILTS' }[row.familj]
  if (!family) return { registerfamilj: { A: 'APERAK', B: 'APERAK', C: 'CONTRL', T: 'UNB/UNA' }[row.familj],
    grundkrav_register: null }
  assert(at, row.id)
  const field = groupNumbers.get(number) ?? number
  const key = uppslag['Logisk nyckel']
  const semantik = number === '520' ? qualityKeys.get(key)
    : family === 'UTILTS' && /[a-z]$/.test(number) ? key.split('.').at(-1) : undefined
  if (number === '520') assert(semantik, row.id)
  const base = registry.faltkrav(family, code, field, { at, semantik })
  const comparison = { registerfamilj: family, registerfalt: field, registersemantik: semantik,
    grundkrav_register: base, matrislogg: registry.faltkravMatrisLogg(family, code, field, { at, semantik }) }
  if (family === 'PRODAT' && f['Kalender-ID'] === 'P27') {
    assert.equal(f.Variant, profil.Variant)
    assert.equal(f['Utgåva'], profil['Utgåva'])
    if (!profileRules.has(row.profil_id)) {
      const entries = canonicalProdat26AFieldRules(code, { at, variant: f.Variant })
      profileRules.set(row.profil_id, new Map(entries.map(r => [r.fieldNumber, usage.get(r.requirement)])))
    }
    const exact = profileRules.get(row.profil_id).get(field)
    assert.equal(exact, f.Profilkrav, row.id)
    return { ...comparison, profilkrav_register: exact }
  }
  return comparison
}

for await (const template of rows('Uppfoljning/falt.jsonl')) {
  const row = get(fields, template.id)
  assert.equal(template.profil_id, row.profil_id)
  assert.equal(template.riktning, row.falt.Riktning)
  const { a, b, calendar, kind, generic, form, profileValue, reader, party, register, reading } = check(row)
  const f = row.falt
  const scope = row.uppslag.Hantering
  counts[scope] = (counts[scope] ?? 0) + 1
  results.push({ ...template, status: 'delvis_prövad', prov_A: a, prov_B: b, kalenderprov_203: calendar, formatprov: kind, generiskt_facit: generic, formatval: form, profilvarde: profileValue, lasarprov: reader, partprov: party, registerprov: register, matprov: reading,
    kodstallen: ['lib/ediel/rulebook/r443.ts', 'scripts/ediel-r443.mjs', ...(reading ? ['lib/ediel/prodat/prodatRegisterReadings.ts'] : []), ...(register || reading ? ['lib/ediel/prodat/prodatRegisterGroups.ts'] : []), ...(party ? ['lib/ediel/prodat/prodatPartyFields.ts'] : [])],
    kallbelagg: [row.prov.Stöd], paverkade_floden: [f.Variant], bevis: ['index.sqlite/evidence/' + row.id],
    villkor: f['Villkors-ID'], profilprovning: !!row.profilprovning,
    ...registerComparison(row), profilkrav: f.Profilkrav, hantering: scope,
    avvikelse: 'Endast strukturprov. Fysisk källa, värde, villkor och faktisk meddelandeeffekt ej verifierade.' })
}
assert.equal(results.length, 6636)
assert.equal(results.filter(r => r.matprov).length, 52)
assert.equal(results.filter(r => r.partprov).length, 466)
assert.equal(results.filter(r => r.registerprov).length, 20)
const registerResults = []
for await (const template of rows('Uppfoljning/register.jsonl')) {
  const { register, id } = template
  const row = get(register, id)
  if (register === 'r443/processval') assert(profiles.has(id))
  if (register === 'r443/bolagsprov') get(row['Test-ID'].startsWith('TGT') ? 'r443/tgt' : 'r443/agt', row['Test-ID'])
  if (register === 'agent/profilkombinationer') {
    for (const profile of row.profilblock) assert(profiles.has(profile))
    if (row.kuvertprofil) assert(profiles.has(row.kuvertprofil))
    for (const key of ['kandidater_fore_villkor','enbart_hanvisning','endast_mottagningsundantag']) {
      for (const field of row[key]) assert(row.profilblock.includes(get(fields, field).profil_id), field)
    }
  }
  registerResults.push({ ...template, bevis: ['index.sqlite/entry/' + register + '/' + id],
    kodstallen: ['scripts/ediel-r443.mjs'], hinder: 'Endast registeruppslag kontrollerat.',
    nasta_atgard: 'Pröva verksamhetseffekt och tillämplighet per aktör.' })
}
assert.equal(registerResults.length, 939)
db.exec('COMMIT')
const checks = db.prepare('SELECT COUNT(*) AS n FROM evidence').get().n
db.close()
for (const [name, data] of [['falt',results],['register',registerResults]]) {
  writeFileSync(join(out, name + '.jsonl'), data.map(row => JSON.stringify(row) + '\n').join(''), { flag: 'wx' })
}
console.log(JSON.stringify({ manifest: rules.manifest, checks, predicates, counts, profiles: profiles.size, registers: registerResults.length }))
