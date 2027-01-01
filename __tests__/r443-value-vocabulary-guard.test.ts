// r443: prodspärrar
// Vakt mot drift mellan kod och databas. En ny status i en TypeScript-union, en ny literal i
// en skrivning eller en ny literal i en SQL-funktion fäller provet tills en migrering har
// utökat spärren i samma ändring.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bootConstraintDatabase, ALIGNMENT } from './helpers/r443ProductionForm'
import { canonicalSchema, tableDdl } from './helpers/canonicalPgliteSchema'
import { isCaptured } from './helpers/forwardMigration'
import { listRulebookTestCases } from '@/lib/ediel/rulebook/testCaseMatcher'

const LIMIT = 30_000
let db: PGlite
/** tabell.kolumn -> tillåtna värden, avläst ur katalogen efter migreringen. */
const allowed = new Map<string, Set<string>>()

beforeAll(async () => {
  db = await bootConstraintDatabase('main')
  await db.exec(ALIGNMENT)
  // Senare migreringar som ändrar en av spärrarna räknas in, så att vakten följer utvecklingen.
  const later = readdirSync('supabase/migrations').filter((file) => file > '20261222050000_prod_value_constraints_alignment.sql').sort()
  const noticeMigration = '20270120680511_contract_notice_days.sql'
  const changes = later.flatMap((file) => {
    const source = readFileSync(join('supabase/migrations', file), 'utf8')
    const statements = [...source.matchAll(/ALTER TABLE (?:ONLY )?public\.\w+\s+(?:DROP|ADD) CONSTRAINT[^;]*;/gi)].map(match => match[0])
    if (file === noticeMigration) {
      // Återspela migreringens egen validering. Provet får inte lägga till en som saknas.
      const validation = source.match(/^ALTER TABLE public\.customer_contracts VALIDATE CONSTRAINT customer_contracts_notice_days_check;$/gm)
      expect(validation).toHaveLength(1)
      const add = statements.find(sql => sql.startsWith('ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_notice_days_check'))
      expect(add).toBeDefined()
      expect(source.indexOf(validation![0])).toBeGreaterThan(source.indexOf(add!))
      return [...statements, validation![0]]
    }
    if (file === '20270120542202_brp_review_periods.sql') {
      // Samma sak här: spärren tas bort och byggs om med format() i ett steg.
      const drop = 'ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check;'
      expect(source).toContain(drop + '\n  EXECUTE format($check$ALTER TABLE public.customer_operation_tasks ADD CONSTRAINT customer_operation_tasks_customer_id_state_check')
      expect(statements.filter(sql => sql === drop)).toHaveLength(1)
      return statements.filter(sql => sql !== drop)
    }
    if (file !== '20270120330000_ediel_match_production_reference.sql') return statements
    // DROP and the dynamically constructed multi-column CHECK are one operation.
    const drop = 'ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check;'
    expect(source).toContain(drop + '\n  EXECUTE format($sql$ALTER TABLE public.customer_operation_tasks ADD CONSTRAINT customer_operation_tasks_customer_id_state_check\n    CHECK ((%s) OR')
    expect(statements.filter(sql => sql === drop)).toHaveLength(1)
    return statements.filter(sql => sql !== drop)
  })
    // Satser inbäddade i en migrerings objektlista ($q$…$q$) speglar produktionens befintliga objekt och kan inte köras som egen sats här.
    // Detsamma gäller en sats som migreringen bygger med format(): villkoret (%s) finns först när den körs.
    .filter((sql) => !sql.includes('$') && !sql.includes('%s'))
  const rows = async () => (await db.query<{ k: string; d: string }>(`select conrelid::regclass::text || '.' || a.attname k, pg_get_constraintdef(c.oid) d
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'c' and cardinality(c.conkey) = 1 and pg_get_constraintdef(c.oid) ~ '= ANY \\(ARRAY\\['`)).rows
  const known = new Set((await rows()).map((row) => row.k.split('.')[0]))
  // 680511 lägger till en ny spärr utan att först ta bort en äldre. När den
  // redan ingår i schemafångsten ska återspelningen ge exakt samma villkor.
  const noticeCheck = async () => (await db.query<{ definition: string }>(`
    select pg_get_constraintdef(oid) as definition from pg_constraint
    where conrelid='public.customer_contracts'::regclass and conname='customer_contracts_notice_days_check'
      and contype='c' and convalidated`)).rows
  const captured = isCaptured(noticeMigration)
  if (captured) {
    expect(await noticeCheck()).toHaveLength(1)
    await db.exec('ALTER TABLE public.customer_contracts DROP CONSTRAINT customer_contracts_notice_days_check')
  }
  for (const sql of changes) if (known.has(/public\.(\w+)/.exec(sql)![1])) await db.exec(sql)
  if (captured) {
    // Jämför med själva fångsten. Vid en andra inläsning plattar PostgreSQL
    // till AND-gruppen som BETWEEN gav upphov till vid första inläsningen.
    const expected = tableDdl('public.customer_contracts').match(/^ +CONSTRAINT customer_contracts_notice_days_check (CHECK .+\)),?$/m)
    expect(expected).not.toBeNull()
    expect(await noticeCheck()).toEqual([{ definition: expected![1] }])
  }
  for (const row of await rows()) {
    const values = new Set([...row.d.matchAll(/'([^']*)'::text/g)].map((match) => match[1]))
    if (values.size) allowed.set(row.k, allowed.has(row.k) ? new Set([...allowed.get(row.k)!].filter((value) => values.has(value))) : values)
  }
}, LIMIT * 2)
afterAll(async () => { await db?.close() })

/** Literalerna i en exporterad typunion, lästa ur källan så att provet inte kan glida isär från den. */
function union(file: string, name: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  let found: string[] | null = null
  const literals = (type: ts.TypeNode): string[] => {
    if (ts.isUnionTypeNode(type)) return type.types.flatMap(literals)
    if (ts.isParenthesizedTypeNode(type)) return literals(type.type)
    if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) return [type.literal.text]
    throw new Error(`${file} ${name}: ${type.getText()} är ingen strängliteral`)
  }
  source.forEachChild((node) => { if (ts.isTypeAliasDeclaration(node) && node.name.text === name) found = literals(node.type) })
  if (!found) throw new Error(`${file} saknar typen ${name}`)
  return found
}

const EDIEL = 'lib/ediel/types.ts', CIS = 'lib/cis/types.ts', OPERATIONS = 'lib/operations/types.ts', MASTERDATA = 'lib/masterdata/types.ts', CONTRACTS = 'lib/customer-contracts/types.ts'
const VOCABULARY: [column: string, file: string, type: string][] = [
  ['ediel_messages.direction', EDIEL, 'EdielDirection'],
  ['ediel_messages.environment', EDIEL, 'EdielEnvironment'],
  ['ediel_messages.message_standard', EDIEL, 'EdielMessageStandard'],
  ['ediel_messages.message_family', EDIEL, 'EdielMessageFamily'],
  ['ediel_messages.status', EDIEL, 'EdielMessageStatus'],
  ['ediel_messages.transport_type', EDIEL, 'EdielTransportType'],
  ['ediel_messages.contrl_status', EDIEL, 'EdielAckStatus'],
  ['ediel_messages.aperak_status', EDIEL, 'EdielAckStatus'],
  ['ediel_messages.ack_outcome', EDIEL, 'EdielAckOutcome'],
  ['ediel_message_events.event_type', EDIEL, 'EdielMessageEventType'],
  ['ediel_message_events.event_status', EDIEL, 'EdielMessageEventStatus'],
  ['ediel_test_runs.role_code', EDIEL, 'EdielTestRoleCode'],
  ['ediel_test_runs.test_suite', EDIEL, 'EdielTestSuite'],
  ['outbound_requests.status', CIS, 'OutboundRequestStatus'],
  ['outbound_requests.request_type', CIS, 'OutboundRequestType'],
  ['outbound_requests.channel_type', CIS, 'OutboundChannelType'],
  ['partner_exports.status', CIS, 'PartnerExportStatus'],
  ['partner_exports.export_kind', CIS, 'PartnerExportKind'],
  ['grid_owner_data_requests.request_scope', CIS, 'GridOwnerDataRequestScope'],
  ['grid_owner_data_requests.status', CIS, 'GridOwnerDataRequestStatus'],
  ['communication_routes.route_scope', CIS, 'CommunicationRouteScope'],
  ['communication_routes.route_type', CIS, 'CommunicationRouteType'],
  ['metering_values.reading_type', CIS, 'MeteringValueReadingType'],
  ['supplier_switch_requests.status', OPERATIONS, 'SupplierSwitchRequestStatus'],
  ['supplier_switch_requests.request_type', OPERATIONS, 'SupplierSwitchRequestType'],
  ['customer_operation_tasks.status', OPERATIONS, 'CustomerOperationTaskStatus'],
  ['customer_operation_tasks.priority', OPERATIONS, 'CustomerOperationTaskPriority'],
  ['powers_of_attorney.status', OPERATIONS, 'PowerOfAttorneyStatus'],
  ['powers_of_attorney.scope', OPERATIONS, 'PowerOfAttorneyScope'],
  ['customer_authorization_documents.document_type', OPERATIONS, 'AuthorizationDocumentType'],
  ['customer_authorization_documents.status', OPERATIONS, 'AuthorizationDocumentStatus'],
  ['metering_points.status', MASTERDATA, 'MeteringPointStatus'],
  ['metering_points.measurement_type', MASTERDATA, 'MeasurementType'],
  ['metering_points.reading_frequency', MASTERDATA, 'ReadingFrequency'],
  ['customer_sites.status', MASTERDATA, 'SiteStatus'],
  ['customer_sites.site_type', MASTERDATA, 'SiteType'],
  ['customer_contracts.termination_reason', CONTRACTS, 'CustomerContractTerminationReason'],
  ['customer_contracts.green_fee_mode', CONTRACTS, 'GreenFeeMode'],
  ['customer_contract_events.event_type', CONTRACTS, 'CustomerContractEventType'],
  ['contract_offers.status', CONTRACTS, 'ContractOfferStatus'],
  ['customer_cases.case_type', 'lib/customer-cases/types.ts', 'CustomerCaseType'],
]
/** Värden som spärren tillåter utanför unionen: äldre rader, eller skrivare som har en egen union. */
const RETAINED: Record<string, string[]> = {
  // Oläsbart mejl sparas som felsökningsrad: lib/inbound-mail/edielMailboxPoller.part-2.ts (20261223920000)
  'ediel_messages.message_standard': ['email'],
  'ediel_messages.message_family': ['DELFOR', 'QUOTES'],
  'ediel_message_events.event_type': ['acknowledged', 'retry', 'inbound_mail_processed', 'ack_received_via_inbound_mail', 'ack_sla_breached'],
  'ediel_test_runs.role_code': ['system', 'platform', 'energy_service_company'],
  'ediel_test_runs.test_suite': ['APERAK', 'CONTRL', 'DELFOR', 'QUOTES', 'RULEBOOK_PARSER', ...new Set(listRulebookTestCases().map((row) => row.suite))],
  'communication_routes.route_scope': ['metering_values'],
  // lib/ediel/flows/inboundBusinessStateMachineLegacy.ts
  'customer_cases.case_type': ['business_rejection', 'metering_values_error', 'supplier_switch_review', 'technical_rejection'],
}

describe('vokabulär och spärr följs åt', () => {
  it.each(VOCABULARY)('%s har exakt värdena i %s %s', (column, file, type) => {
    const values = allowed.get(column)
    expect(values, `spärr saknas för ${column}`).toBeDefined()
    expect([...values!].sort()).toEqual([...new Set([...union(file, type), ...(RETAINED[column] ?? [])])].sort())
  })

  it('regelbokens testfall skriver bara tillåtna sviter och roller', () => {
    for (const row of listRulebookTestCases()) {
      expect(allowed.get('ediel_test_runs.test_suite')).toContain(row.suite)
      expect(allowed.get('ediel_test_runs.role_code')).toContain(row.role)
    }
  })

  it('varje literal i insert, update och upsert i koden är tillåten', () => {
    const violations: string[] = []
    let checked = 0
    const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(directory, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(directory, entry.name)] : [])
    const literals = (node: ts.Expression): string[] => {
      if (ts.isStringLiteralLike(node)) return [node.text]
      if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) return literals(node.expression)
      if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)]
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return literals(node.right)
      return []
    }
    for (const file of [...files('lib'), ...files('app')]) {
      const text = readFileSync(file, 'utf8')
      if (!/\.(insert|update|upsert)\(|tenant(Insert|Update)\(/.test(text)) continue
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
      const check = (table: string, payload: ts.Expression) => {
        const rows = ts.isArrayLiteralExpression(payload) ? payload.elements : [payload]
        for (const row of rows) if (ts.isObjectLiteralExpression(row)) for (const property of row.properties) {
          if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) continue
          const values = allowed.get(`${table}.${property.name.text}`)
          if (!values) continue
          for (const value of literals(property.initializer)) {
            checked += 1
            if (!values.has(value)) violations.push(`${file}:${source.getLineAndCharacterOfPosition(property.getStart()).line + 1} ${table}.${property.name.text} = ${value}`)
          }
        }
      }
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          if (ts.isPropertyAccessExpression(node.expression) && ['insert', 'update', 'upsert'].includes(node.expression.name.text) && node.arguments[0]) {
            let target: ts.Expression = node.expression.expression
            while (ts.isPropertyAccessExpression(target) || (ts.isCallExpression(target) && !(ts.isPropertyAccessExpression(target.expression) && target.expression.name.text === 'from'))) target = target.expression
            const table = ts.isCallExpression(target) ? target.arguments[0] : undefined
            if (table && ts.isStringLiteralLike(table)) check(table.text, node.arguments[0])
          } else if (ts.isIdentifier(node.expression) && ['tenantInsert', 'tenantUpdate'].includes(node.expression.text) && node.arguments[2] && ts.isStringLiteralLike(node.arguments[1])) {
            check(node.arguments[1].text, node.arguments[2])
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
    expect(violations).toEqual([])
    expect(checked).toBeGreaterThan(100)
  }, LIMIT)

  it('varje literal i SQL-funktionernas insert och update är tillåten', () => {
    // Funktioner som migreringen själv rättar har den nya kroppen först i nästa schemafångst.
    const patched = canonicalSchema.replace(`'prepared','smtp',`, `'prepared','ediel_partner',`)
    const violations: string[] = []
    let checked = 0
    const parts = (text: string): string[] => {
      const out: string[] = []
      let depth = 0, quoted = false, current = ''
      for (const char of text) {
        if (char === "'") quoted = !quoted
        if (!quoted && '(['.includes(char)) depth += 1
        if (!quoted && ')]'.includes(char)) { depth -= 1; if (depth < 0) break }
        if (!quoted && char === ';') break
        if (!quoted && depth === 0 && char === ',') { out.push(current.trim()); current = '' } else current += char
      }
      return [...out, current.trim()]
    }
    const record = (at: number, table: string, column: string, expression: string) => {
      const value = /^'([^']*)'(?:::\w+)?$/.exec(expression)?.[1]
      if (value === undefined) return
      checked += 1
      if (!allowed.get(`${table}.${column}`)!.has(value)) violations.push(`schema.sql:${patched.slice(0, at).split('\n').length} ${table}.${column} = ${value}`)
    }
    for (const match of patched.matchAll(/insert\s+into\s+public\.(\w+)\s*\(([^()]*)\)\s*values\s*\(/gi)) {
      const columns = match[2].split(',').map((column) => column.trim())
      if (!columns.some((column) => allowed.has(`${match[1]}.${column}`))) continue
      const values = parts(patched.slice(match.index + match[0].length, match.index + match[0].length + 20_000))
      columns.forEach((column, i) => { if (allowed.has(`${match[1]}.${column}`) && values[i] !== undefined) record(match.index, match[1], column, values[i]) })
    }
    for (const match of patched.matchAll(/update\s+public\.(\w+)(?:\s+(?:as\s+)?(?!set\b)\w+)?\s+set\s/gi)) {
      for (const part of parts(patched.slice(match.index + match[0].length, match.index + match[0].length + 8_000))) {
        const assignment = /^(\w+)\s*=\s*([\s\S]*?)(?:\s+(?:where|from|returning)\b[\s\S]*)?$/i.exec(part)
        if (assignment && allowed.has(`${match[1]}.${assignment[1]}`)) record(match.index, match[1], assignment[1], assignment[2].trim())
      }
    }
    expect(violations).toEqual([])
    expect(checked).toBeGreaterThan(150)
  }, LIMIT)
})
