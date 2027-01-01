// r443: R19, G2-SKYDDAD-ID
// Vakt: en ny läsning av kundens namn eller adress får inte gå förbi den gemensamma maskningen.
// Testet läser källkoden och schemat. Beteendet provas i ediel-r443-protected-read-mask.test.ts.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { maskProtectedCustomers, protectedCustomerFetch, withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { CUSTOMER_OWNED_TABLES } from '@/lib/customers/protectedCustomerTables'
import reviewed from './fixtures/protected-customer-reads.json'

const root = process.cwd()
const files = (...directories: string[]) => directories.flatMap(directory => fs.readdirSync(path.join(root, directory), { recursive: true, encoding: 'utf8' })
  .filter(name => /\.tsx?$/.test(name) && !name.endsWith('.d.ts')).map(name => `${directory}/${name}`)).sort()
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')
const application = files('app', 'lib', 'components')

/** GET handlers that answer a person or another system without the mask, and why that is right. */
const UNMASKED_ROUTES: readonly [RegExp, string][] = [
  [/^app\/api\/(cron|webhooks|public|platform)\//, 'Jobb, webhookar och öppna uppgifter utan kunduppgifter i svaret.'],
  [/^app\/api\/internal\/(.*\/)?(cron|process|dispatch|health)\/route\.ts$/, 'Schemalagda jobb med driftkvitto som svar.'],
  [/^app\/api\/ediel\/outbox\/process(-company)?\/route\.ts$/, 'Schemalagt jobb med driftkvitto som svar.'],
  [/^app\/api\/v1\/openapi\//, 'Publicerad API-beskrivning.'],
  [/^app\/api\/v1\/(customer|customer-portal)\//, 'Kunden läser sina egna uppgifter.'],
  [/^app\/(portal|auth|logout)\//, 'Kunden läser sina egna uppgifter, eller inloggning.'],
  [/^app\/sign\/contract\/\[token\]\/pdf\/route\.ts$/, 'Den personliga signeringslänken: kunden hämtar sitt eget avtal, samma uppgifter som sidan visar (s-sign-page-behaviour, s-signing-evidence-sql).'],
  [/^app\/api\/v1\/(website|public-contracts|contracts|integration)\//, 'Avtalsutbud och den sökandes egen ansökan.'],
  [/^app\/api\/v1\/events\/route\.ts$/, 'Publik händelse med bara referenser (buildPublicWebhookPayload).'],
  [/^app\/api\/v1\/(staff|staff-onboarding)\//, 'withStaffApi maskerar hela anropet.'],
  [/^app\/api\/v2\/customer\/portal-bundle\/route\.ts$/, 'Samma hantering som v1: kunden läser sina egna uppgifter.'],
  [/^app\/api\/v2\/staff\/customers\/\[ref\]\/(contacts|addresses|sites)\/route\.ts$/, 'staffCustomerPage: withStaffApi maskerar och findStaffCustomer nekar en skyddad kund.'],
  [/^app\/admin\/billing\/(export-center\/\[id\]\/download|invoice-files\/\[id\]|group-invoice-files\/\[id\])\/route\.ts$/, 'Fryst fil: kunden hålls utanför och en överlämnad fil lämnas inte ut igen.'],
  [/^app\/admin\/(navigation-mode|gdpr\/ledger|agreements\/grid-owners\/documents)\/route\.ts$/, 'Inga kunduppgifter.'],
  [/^app\/admin\/(platform|whitelabel)\/actor-testing\//, 'Bevis från aktörstest med testmeddelanden.'],
  [/^app\/api\/admin\/ediel\/(route-readiness|supplier-contacts)\/export\/route\.ts$/, 'Motparter, inte kunder.'],
  [/^app\/api\/admin\/mail-review\//, 'Plattformens ofördelade originalmejl. Kunden är inte känd.'],
  [/^app\/api\/admin\/assigned-mail-documents\//, 'Databasen prövar läsaren och kunden innan filen lämnas ut (gridex_read_company_mail_attachment_v1).'],
  [/^app\/api\/ediel\/(ai-purpose-sources|bilateral-prodat-sources|network-registry-sources|signed-brp-declarations)\//, 'Underlag om bolag och nät, inte om en kund.'],
  [/^app\/api\/ediel\/(message-content-retention|decision-evidence-retention)\//, 'Bolagets gallringsbeslut.'],
  [/^app\/api\/ediel\/beneficiary\//, 'Mätserier utan namn eller adress.'],
  [/^app\/api\/internal\/billing\/(period-locks|requalify-single-e66)\/route\.ts$/, 'Periodlås och mätunderlag.'],
  [/^app\/api\/internal\/contracts\/.*\/price-addenda\/.*\/review\/route\.ts$/, 'Avtalet läses med personens session, och radregeln döljer det.'],
]
/** One protected customer's file or original. It is opened only with the permission, and logged. */
const GATES = /protectedCustomerAccess\(|[cC]ustomerFileAccess\(/

const CORE = ['customers', 'customer_contacts', 'customer_addresses', 'customer_sites', 'powers_of_attorney']
const PERSONAL = /\b(first_name|last_name|full_name|name|company_name|personal_number|org_number|identity_number|email|invoice_email|phone|street|street_1|postal_code|city|care_of|address|billing_street|signer_name|signer_identity_number|fullmakt_snapshot)\b|\*/
/** Reads of the customer's own name, number, contact or address columns, per file. */
function personalReads(source: string): number {
  let found = 0
  for (const match of source.matchAll(/(?:\.from\(\s*|tenantSelect\([^'"`]*?,\s*)(['"])(\w+)\1/g)) {
    if (!CORE.includes(match[2])) continue
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 700)
    const columns = match[0].startsWith('.from') ? /^\s*\)(?:\s*as [^)]*\))?\s*\.select\(([\s\S]*?)\)\s*(?:\.|$|\n|,|;|\))/.exec(after)?.[1] : /^\s*(,[^)]*)?\)/.exec(after)?.[1] ?? '*'
    if (columns === undefined) continue
    if (PERSONAL.test(columns) || !/['"`]/.test(columns)) found += 1
  }
  return found
}

describe('vakt mot nya läsningar av kundens namn och adress (R19)', () => {
  it('alla databasklienter går genom den gemensamma maskningen', () => {
    const creators = application.filter(file => /\bcreate(Server|Browser)?Client\s*\(/.test(read(file)))
    // staff-api/tenantAuth checks a login token against another project and reads no table.
    expect(creators).toEqual(['lib/staff-api/tenantAuth.ts', 'lib/supabase/server.ts', 'lib/supabase/service.ts'])
    for (const file of ['lib/supabase/server.ts', 'lib/supabase/service.ts']) {
      const source = read(file)
      const service = file === 'lib/supabase/service.ts'
      if (service) {
        expect(source).toContain("import { scopedServiceFetch } from './scopedServiceFetch'")
        expect(source).toContain('const serviceFetch = scopedServiceFetch(url, protectedCustomerFetch)')
        expect(read('lib/supabase/scopedServiceFetch.ts')).toContain('return send(input, check ? await check(url, input, init) : init)')
      }
      const masked = source.match(service ? /fetch: serviceFetch\b/g : /fetch: protectedCustomerFetch\b/g)
      expect(masked?.length, file).toBe(source.match(/createClient\(url|createServerClient\(\s*url/g)?.length)
    }
    expect(application.filter(file => read(file).includes('/rest/v1/')).sort()).toEqual(['lib/billing/monthLease.ts', 'lib/customers/protectedCustomerMask.ts'])
  })

  it('maskningen känner varje tabell och vy som bär en kund', () => {
    const schema = read('supabase/schema.sql')
    const tables = [...schema.matchAll(/^CREATE TABLE public\.(\w+) \(\n([\s\S]*?)^\);/gm)].filter(([, , body]) => /^ {4}customer_id /m.test(body)).map(([, name]) => name)
    const views = [...schema.matchAll(/^CREATE VIEW public\.(\w+)(?: WITH \([^)]*\))? AS\n([\s\S]*?);\n/gm)]
      .filter(([, , body]) => /^ {4}(?:.* AS |\w+\.)?customer_id,?$|^ SELECT .*\bcustomer_id,?$/m.test(body)).map(([, name]) => name)
    // Tables added after the schema export.
    const later = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(name => /^\d{14}_.*\.sql$/.test(name) && name >= '20261220')
    for (const file of later) {
      for (const [, name, body] of read(`supabase/migrations/${file}`).matchAll(/^ALTER TABLE public\.(\w+)\n([\s\S]*?);/gm)) if (/^\s*ADD COLUMN (IF NOT EXISTS )?customer_id /m.test(body)) tables.push(name)
      for (const [, name, body] of read(`supabase/migrations/${file}`).matchAll(/CREATE TABLE (?:IF NOT EXISTS )?public\.(\w+)\s*\(([\s\S]*?)\n\);/gi)) if (/^\s*customer_id /m.test(body)) tables.push(name)
      // Även nya vyer som visar kund-id, eller alla kolumner i en tabell, måste stå i maskningens lista.
      for (const [, name, body] of read(`supabase/migrations/${file}`).matchAll(/CREATE\s+(?:OR REPLACE\s+)?VIEW\s+public\.(\w+)([\s\S]*?);/gi)) {
        // 680563 utökar bolagets befintliga avtalsutbud med uppsägningstid. feed.* är den tidigare
        // vyn. Kräv just denna ändring och samtliga upplösta kolumner, så att inga kundfält kan tillkomma.
        if (file === '20270120680563_offer_notice_days.sql' && name === 'tenant_contract_catalog_v') {
          expect(read(`supabase/migrations/${file}`)).toMatch(
            /definition := rtrim\(pg_get_viewdef\('public\.tenant_contract_catalog_v'::regclass\), E' ;\\n'\);\s+EXECUTE format\('CREATE OR REPLACE VIEW public\.tenant_contract_catalog_v /)
          expect(body.trim().replace(/\s+/g, ' ')).toBe(
            "WITH (security_invoker=true) AS SELECT feed.*, version.notice_days FROM (%s) feed LEFT JOIN public.contract_product_versions version ON version.id=feed.contract_product_version_id', definition)")
          const catalog = /^CREATE VIEW public\.tenant_contract_catalog_v WITH \(security_invoker='true'\) AS\s+SELECT ([^;]+?)\s+FROM\s/m.exec(schema)
          const fields = [
            'company_id', 'assignment_id', 'contract_product_id', 'product_code', 'product_name', 'product_category',
            'contract_product_version_id', 'version_number', 'customer_type', 'contract_type', 'pricing_model', 'price_plan_id',
            'price_plan_version_id', 'binding_months', 'notice_months', 'version_status', 'internal_sales_allowed',
            'website_publication_allowed', 'assignment_status', 'legal_mode', 'valid_from', 'valid_to', 'website_channel_status',
            'publication_status', 'publication_version_id', 'publication_version_number', 'price_book_id', 'legal_bundle_version_id',
            'offer_reference', 'publication_sha256',
          ]
          expect(catalog?.[1].split(/,\s*/)).toEqual([...fields.map(field => 'feed.' + field), 'version.notice_days'])
        } else if (file === '20270120680660_grid_owner_contract_party.sql' && name === 'gridex_grid_owner_party_register_v1') {
          // a.* är avtal mellan bolaget och nätägaren. Varken tabellen eller vyn får ha någon kund.
          expect(body).toMatch(/^ with \(security_invoker=true\) as\s+select a\.\*, g\.name as grid_owner_name,[\s\S]*\sfrom public\.grid_owner_access_agreements a\s/)
          expect(body).not.toMatch(/customer_id/)
          const agreements = /^CREATE TABLE public\.grid_owner_access_agreements \(\n([\s\S]*?)^\);/m.exec(schema)
          expect(agreements?.[1]).toContain('grid_owner_id uuid')
          expect(agreements?.[1]).not.toMatch(/customer_id /)
          expect(tables).not.toContain('grid_owner_access_agreements')
        } else if (/\bcustomer_id\b|\bAS\s+SELECT\s+\w+\.\*/i.test(body)) views.push(name)
      }
    }
    // NY.64, NY.65. Kundens elproduktion ligger i ett eget schema.
    const production = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(name => name.endsWith('.sql'))
      .flatMap(name => [...read(`supabase/migrations/${name}`).matchAll(/^CREATE TABLE gridex_production_settings\.(\w+)\s*\(([\s\S]*?)\n\);/gm)])
      .filter(([, , body]) => /^\s*customer_id /m.test(body)).map(([, name]) => name)
    expect(production).toEqual(expect.arrayContaining(['credit_ledger', 'self_billing_documents', 'compensation_statements']))
    tables.push(...production)
    // NY.42. Läsvyerna tillkom efter schemaexporten och bär kund-id även vid urval av enstaka kolumner.
    const locks = read('supabase/migrations/20270120170000_metering_permission_locks.sql')
      + read('supabase/migrations/20270120170003_metering_list_indexes.sql')
    const meteringViews = [...locks.matchAll(/CREATE\s+(?:OR REPLACE\s+)?VIEW\s+public\.(\w+_readable_v1)\b/gi)].map(match => match[1])
    expect(meteringViews).toHaveLength(4)
    views.push(...meteringViews)
    expect([...tables, ...views].filter(name => !CUSTOMER_OWNED_TABLES.has(name)), 'lägg till i lib/customers/protectedCustomerTables.ts').toEqual([])
    expect([...CUSTOMER_OWNED_TABLES].filter(name => !tables.includes(name) && !meteringViews.includes(name) && !schema.includes(`CREATE VIEW public.${name} `)
      && !later.some(file => read(`supabase/migrations/${file}`).includes(`CREATE VIEW public.${name} `)))).toEqual([])
  })

  // Säkerhetsgranskningen av 928f18d3c1: en egen session går förbi maskningen, så radregeln måste finnas i databasen.
  it('varje tabell med kund och innehåll som en egen session kan läsa har den gemensamma radregeln', () => {
    const sql = [read('supabase/schema.sql'), ...fs.readdirSync(path.join(root, 'supabase/migrations')).filter(name => /^\d{14}_.*\.sql$/.test(name) && name >= '20261220').sort()
      .map(name => read(`supabase/migrations/${name}`))].join('\n')
    const content = /(^|_)(payload|snapshot|title|description|notes?|body|text|message|subject|comments?|email|phone|name|street|city|address|postal_code|recipient|signer|reason|details|metadata|documentation|identity|number)(_|$)/
    const technical = /_(id|status|hash|sha256|type|code|key|source|version|method|by|at)$/
    const readable = new Set([...sql.matchAll(/^\s*GRANT ([^;]*?) ON (?:TABLE )?public\.(\w+) TO ([^;]*);/gim)]
      .filter(([, rights, , roles]) => /\b(ALL|SELECT)\b/i.test(rights) && /\bauthenticated\b/.test(roles)).map(match => match[2]))
    const guarded = new Set([...sql.matchAll(/CREATE POLICY protected_customer_select_guard ON public\.(\w+)\s+AS RESTRICTIVE FOR SELECT TO authenticated/g)].map(match => match[1]))
    const missing = [...sql.matchAll(/^CREATE TABLE (?:IF NOT EXISTS )?public\.(\w+) \(\n([\s\S]*?)^\);/gim)].filter(([, table, body]) => {
      const columns = [...body.matchAll(/^\s{2,4}(\w+) (uuid|text|jsonb?|character varying)\b/gim)]
      return readable.has(table) && !guarded.has(table) && columns.some(([, name, type]) => type.toLowerCase() === 'uuid' && /(^|_)customer_id$/.test(name))
        && columns.some(([, name, type]) => type.toLowerCase() !== 'uuid' && content.test(name) && !technical.test(name))
    }).map(match => match[1])
    expect(guarded.size).toBeGreaterThan(85)
    expect([...new Set(missing)], 'Lägg till protected_customer_select_guard i tabellens migrering').toEqual([])
  })

  it('bara kundens egna sidor visar uppgifterna utan prövning', () => {
    const uses = (name: string) => application.filter(file => read(file).includes(`${name}(`))
    expect(uses('showsCustomersOwnData')).toEqual(['app/confirm/identity/[token]/page.tsx', 'app/sign/contract/[token]/page.tsx',
      'lib/customer-portal/db.ts', 'lib/customers/protectedCustomerMask.ts'])
    expect(uses('openProtectedCustomerInView')).toEqual(['lib/customers/protectedCustomerMask.ts', 'lib/customers/protectedIdentity.ts'])
    expect(application.filter(file => file.startsWith('app/admin') && read(file).includes('getCustomerPortalContext'))).toEqual([])
  })

  it('varje GET-svar är maskerat, spärrat eller granskat', () => {
    const open = application.filter(file => file.endsWith('/route.ts')).filter(file => {
      const source = read(file)
      if (!/export\s+(async\s+)?(function|const)\s+GET\b|export\s*\{[^}]*\bGET\b/.test(source)) return false
      return !/export const GET = withProtectedCustomerMask\(/.test(source) && !GATES.test(source) && !UNMASKED_ROUTES.some(([pattern]) => pattern.test(file))
    })
    // The one gate that sits in the module the route calls.
    expect(open, 'maskera med withProtectedCustomerMask, spärra med protectedCustomerAccess eller granska och för in i listan').toEqual(['app/api/admin/ediel/contract-originals/route.ts'])
    expect(read('lib/ediel/production/contractOriginalSourceIntake.ts')).toMatch(/readContractOriginalSource\(artifactId:string\)\{uuid\(artifactId\);const c=await session\(\);await requireCustomerFileAccess/)
    expect(read('app/api/v2/customer/portal-bundle/route.ts')).toContain("export { GET, POST } from '@/app/api/v1/customer/portal-bundle/route'")
    for (const list of ['contacts', 'addresses', 'sites']) expect(read(`app/api/v2/staff/customers/[ref]/${list}/route.ts`)).toContain(`export const GET = staffCustomerPage('${list}')`)
    const pages = read('lib/staff-api/customerChildPages.ts')
    expect(pages).toMatch(/return withStaffApi\(request,[\s\S]*await findStaffCustomer\(ctx\.companyId[\s\S]*await readPage\(list, ctx\.companyId, customer\.id/)
    expect(read('lib/staff-api/http.ts')).toContain('const runMaskedStaffApi = withProtectedCustomerMask(runStaffApi)')
  })

  it('en ny läsning av namn eller adress måste granskas innan den räknas med', () => {
    const now = Object.fromEntries(application.map(file => [file, personalReads(read(file))] as const).filter(([, count]) => count > 0))
    expect(now, 'En sida maskeras av sig själv. Lämnar läsningen ut något från en route, server action, fil eller ett mejl? '
      + 'Använd withProtectedCustomerMask eller protectedCustomerAccess och uppdatera sedan __tests__/fixtures/protected-customer-reads.json.').toEqual(reviewed)
    // The guard itself sees a new read.
    expect(personalReads(`await supabaseService.from('customers').select('id, full_name')`)).toBe(1)
    expect(personalReads(`await tenantSelect(companyId, "customer_addresses")`)).toBe(1)
    expect(personalReads(`await supabaseService.from('customers').select('id, status')`)).toBe(0)
  })
})

describe('den gemensamma maskningen (R19)', () => {
  const hidden = '7f000000-0000-4000-8000-000000000001', other = '7f000000-0000-4000-8000-000000000002', link = '7f000000-0000-4000-8000-000000000003'
  const restricted = new Set([hidden])
  const L = 'Begränsade uppgifter'
  afterEach(() => vi.unstubAllGlobals())

  it('döljer namn, nummer, kontakt, adress, fritext och original men behåller id, status och datum', () => {
    const row = { id: other, customer_id: hidden, status: 'open', customer_number: 'K-1', created_at: '2026-12-01', grid_owner_name: 'Nät AB', current_supplier_name: 'El AB',
      title: 'Anna ringde', customers: { first_name: 'Anna', last_name: 'A', email: 'a@b.se' }, company: { name: 'ALFA' }, contact: { name: 'Anna' },
      payload: { site: { street: 'Gatan 1', latitude: 59.1 }, flow: 'Z03', edifact: `UNH+1'NAD+UD+199001011239'` }, protected_identity: true, address_status: 'verified' }
    expect(maskProtectedCustomers([row], restricted, { table: 'customer_cases', page: true })).toEqual([{ ...row, title: L,
      customers: { first_name: L, last_name: null, email: L }, contact: { name: L }, payload: { site: { street: L, latitude: null }, flow: 'Z03', edifact: L }, protected_identity: null }])
    expect(maskProtectedCustomers([{ ...row, customer_id: other }], restricted, { table: 'customer_cases' })[0].title).toBe('Anna ringde')
  })

  it('en rad som bara nämner kunden i metadata döljs, och i ett funktionssvar bara kundens egen del', () => {
    expect(maskProtectedCustomers([{ id: other, metadata: { customer_id: hidden }, new_values: { street: 'Gatan 1' } }], restricted, { table: 'audit_logs' }))
      .toEqual([{ id: other, metadata: { customer_id: hidden }, new_values: { street: null } }])
    expect(maskProtectedCustomers({ companyName: 'ALFA', rows: [{ customerId: hidden, name: 'Anna' }, { customerId: other, name: 'Bo' }] }, restricted))
      .toEqual({ companyName: 'ALFA', rows: [{ customerId: hidden, name: L }, { customerId: other, name: 'Bo' }] })
  })

  it('en rad utan kund döljs genom sin anläggning, men en annan kunds rad döljs inte', () => {
    const links = new Set([hidden, link])
    const rows = [{ customer_id: null, site_id: link, subject: 'Anna' }, { customer_id: other, site_id: link, subject: 'Bo' }, { customer_id: null, site_id: other, subject: 'Cia' }]
    expect(maskProtectedCustomers(rows, restricted, { table: 'ediel_messages', links }).map(row => row.subject)).toEqual([L, 'Bo', 'Cia'])
  })

  it('ber om kundens id, och en sökning på namn utesluter kunden även ur antalet', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.test'); vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'a'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 's')
    const asked: URL[] = []
    vi.stubGlobal('fetch', async (input: URL) => {
      asked.push(new URL(String(input)))
      return Response.json(String(input).includes('gridex_protected_customer_links_v1') ? { [hidden]: [hidden, link] } : [{ full_name: 'Anna', gx_protected_owner: hidden }])
    })
    const get = withProtectedCustomerMask((query: string) => protectedCustomerFetch(`https://db.example.test/rest/v1/${query}`))
    expect(await (await get('customers?select=full_name&or=(customer_number.eq.K-1,full_name.ilike.*anna*)')).json()).toEqual([{ full_name: L }])
    expect(asked.at(-1)!.searchParams.get('select')).toBe('full_name,gx_protected_owner:id')
    expect(asked.at(-1)!.searchParams.get('id')).toBe(`not.in.(${hidden})`)
    for (const view of ['metering_values_list_readable_v1', 'metering_values_readable_v1', 'normalized_metering_values_readable_v1', 'meter_reading_values_readable_v1']) {
      await get(view + '?select=id')
      expect(asked.at(-1)!.searchParams.get('select')).toBe('id,gx_protected_owner:customer_id')
    }
    await get('powers_of_attorney?select=status&signer_name=ilike.*anna*')
    expect(asked.at(-1)!.searchParams.get('or')).toBe(`(customer_id.is.null,customer_id.not.in.(${hidden}))`)
    await get('customers?select=full_name&customer_number=eq.K-1&email=not.is.null')
    expect(asked.at(-1)!.searchParams.get('id')).toBeNull()
    await get('manual_inbound_messages?select=subject')
    expect(asked.at(-1)!.searchParams.get('select')).toBe('subject,gx_protected_owner:customer_id,gx_protected_owner_0:request_id,gx_protected_owner_row:id')
    // Outside a page and outside the mask the request is untouched.
    await protectedCustomerFetch('https://db.example.test/rest/v1/customers?select=full_name')
    expect(asked.at(-1)!.search).toBe('?select=full_name')
    vi.unstubAllEnvs()
  })

  it.each(['gridex_manual_mail_review_v1', 'gridex_manual_mail_diagnostics_v1'])(
    '%s behåller vyn och skyddar både länkade och okopplade mejl', async view => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.test')
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'a')
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 's')
      const loose = '30000000-0000-4000-8000-000000000001'
      const rpc = vi.fn(async () => ({ data: [loose], error: null }))
      vi.doMock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc }) }))
      vi.stubGlobal('fetch', async (input: URL) => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/gridex_protected_customer_links_v1')) return Response.json({ [hidden]: [hidden, link] })
        expect(url.pathname).toBe(`/rest/v1/${view}`)
        expect(url.searchParams.get('select')).toBe('subject,gx_protected_owner:customer_id,gx_protected_owner_0:request_id,gx_protected_owner_row:id')
        return Response.json([
          { subject: 'A', gx_protected_owner: hidden },
          { subject: 'B', gx_protected_owner: null, gx_protected_owner_0: link },
          { subject: 'C', gx_protected_owner: null, gx_protected_owner_row: loose },
          { subject: 'D', gx_protected_owner: other },
        ])
      })
      try {
        const get = withProtectedCustomerMask(() => protectedCustomerFetch(`https://db.example.test/rest/v1/${view}?select=subject`))
        expect(await (await get()).json()).toEqual([{ subject: L }, { subject: L }, { subject: L }, { subject: 'D' }])
        expect(rpc).toHaveBeenCalledWith('gridex_protected_customer_hidden_rows_v1', { p_table: 'manual_inbound_messages', p_ids: [loose] })
      } finally {
        vi.doUnmock('@/lib/supabase/server')
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
      }
    },
  )

  it('ett meddelande utan koppling döljs när databasen säger det; tid och referens är kvar', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.test'); vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'a'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 's')
    const loose = '30000000-0000-4000-8000-000000000001', decided = '30000000-0000-4000-8000-000000000002', linked = '30000000-0000-4000-8000-000000000003'
    const rows = [{ id: loose, created_at: '2026-12-22', raw_payload: "NAD+UD+++Anna'", customer_id: null, site_id: null }, { id: decided, raw_payload: 'x', customer_id: null, site_id: null },
      { id: linked, raw_payload: 'y', customer_id: other, site_id: null }]
    let session: { data: string[] | null; error: unknown } = { data: null, error: 'ingen inloggning' }, asked: unknown = null
    vi.doMock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: async (_: string, args: unknown) => { asked = args; return session } }) }))
    vi.stubGlobal('fetch', async (input: URL) => Response.json(String(input).includes('links_v1') ? { [hidden]: [hidden] } : String(input).includes('hidden_rows_v1') ? [loose, decided] : rows))
    const get = withProtectedCustomerMask((query: string) => protectedCustomerFetch(`https://db.example.test/rest/v1/${query}`).then(response => response.json()))
    const L = 'Begränsade uppgifter'
    try {
      // Utan inloggad läsare finns ingen behörighet: båda okopplade är dolda.
      expect(await get('ediel_messages?select=*')).toEqual([{ ...rows[0], raw_payload: L }, { ...rows[1], raw_payload: L }, rows[2]])
      session = { data: [loose], error: null }
      expect(await get('ediel_messages?select=*')).toEqual([{ ...rows[0], raw_payload: L }, rows[1], rows[2]])
      expect(asked).toEqual({ p_table: 'ediel_messages', p_ids: [loose, decided] })
      // En behörig handläggare får ett tomt svar från databasen.
      session = { data: [], error: null }
      expect(await get('ediel_messages?select=*')).toEqual(rows)
    } finally { vi.doUnmock('@/lib/supabase/server') }
  })
})
