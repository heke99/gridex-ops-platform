// Lag 2005:59 2 kap. 2 § p 10, 2 a §, 4 § och 10 a §: standardversionen av
// ångerinformationen och blanketten, samma text i databasen, bilagan och koden.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import * as info from '@/lib/customer-legal/withdrawalInformation'
import { renderWithdrawalInformationAttachment, withdrawalInformationBlocks } from '@/lib/customer-legal/withdrawalInformationPdf'
import { DEFAULT_EMAIL_TEMPLATES, type CompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { sampleEmailVariablesForEvent } from '@/lib/email/eventVariableContracts'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const ddl = (table: string) => schema.match(new RegExp(String.raw`CREATE TABLE public\.${table} \(.*?\n\);`, 's'))![0]
const file = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')

describe('the withdrawal information', () => {
  it('states the right, the period, how, the form, the function and where it is, and the one-year limit', () => {
    const text = info.WITHDRAWAL_RIGHT_BODY
    for (const part of ['inom 14 dagar från den dag du tecknade det', 'tydligt meddelande', 'ångerblanketten', `”${info.WITHDRAWAL_FUNCTION_LABEL}”`,
      'utan att logga in', 'på Mina sidor under Mina avtal', 'öppna signeringslänken igen', 'senast ett år efter', 'bara om du uttryckligen har begärt det']) expect(text).toContain(part)
  })

  it('the form has every field of the statutory model form', () => {
    for (const part of ['endast om du vill ångra avtalet', 'Till: {{legal_name}}, {{company_address}}, {{customer_service_email}}',
      'Jag/Vi* meddelar härmed att jag/vi* frånträder mitt/vårt* köpeavtal avseende följande varor*/tjänster*', 'Beställdes den*/mottogs den*', 'Konsumentens namn',
      'Konsumentens adress', 'Konsumentens underskrift (endast om formuläret lämnas på papper)', 'Datum', '* Stryk det som inte gäller.']) expect(info.WITHDRAWAL_FORM_BODY).toContain(part)
  })

  it('the migration publishes exactly this text as a new version, keeps the old one and is repeatable', async () => {
    const db = new PGlite()
    await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
      ${ddl('legal_templates')} ${ddl('legal_template_versions')} ${ddl('platform_table_classification')}
      alter table platform_table_classification add primary key (table_name);
      insert into legal_templates (module_key, name) values ('withdrawal_right', 'x'), ('withdrawal_form', 'y');
      insert into legal_template_versions (legal_template_id, version_number, title, body, content_sha256, status)
        select id, 2, 'Gammal', 'Gammal text ' || module_key, md5(module_key), 'published' from legal_templates;`)
    await db.exec(file('20261222872000_withdrawal_information_standard_modules.sql'))
    const { rows } = await db.query<{ module_key: string; version_number: number; title: string; body: string; content_sha256: string; approved: boolean }>(
      `select t.module_key, v.version_number, v.title, v.body, v.content_sha256, a.content_sha256 is not null as approved
         from legal_template_versions v join legal_templates t on t.id = v.legal_template_id
         left join withdrawal_information_approved_versions a on a.content_sha256 = v.content_sha256 order by 1, 2`)
    expect(rows).toHaveLength(4)
    expect(rows.filter((row) => row.version_number === 2).every((row) => !row.approved)).toBe(true)
    expect(rows.filter((row) => row.version_number === 3)).toEqual([
      { module_key: 'withdrawal_form', version_number: 3, title: info.WITHDRAWAL_FORM_TITLE, body: info.WITHDRAWAL_FORM_BODY, content_sha256: info.withdrawalModuleSha256(info.WITHDRAWAL_FORM_TITLE, info.WITHDRAWAL_FORM_BODY), approved: true },
      { module_key: 'withdrawal_right', version_number: 3, title: info.WITHDRAWAL_RIGHT_TITLE, body: info.WITHDRAWAL_RIGHT_BODY, content_sha256: info.withdrawalModuleSha256(info.WITHDRAWAL_RIGHT_TITLE, info.WITHDRAWAL_RIGHT_BODY), approved: true },
    ])
    await db.close()
  })

  it('the PDF carries the information, the form, the last day and the customer\'s link, and never an invented detail', async () => {
    const input = { company: { legalName: 'Exempel Energi AB', postalAddress: null, email: 'kund@exempel.test' }, customerName: 'Anna Andersson',
      contractName: 'Rörligt elpris', contractNumber: 'AV-1', signedOn: '2026-12-05', lastDay: '2026-12-21', withdrawalUrl: `https://sign.example.test/sign/anger/${'a'.repeat(64)}` }
    const text = JSON.stringify(withdrawalInformationBlocks(input))
    for (const part of ['Till: Exempel Energi AB, kund@exempel.test', 'till och med 2026-12-21', input.withdrawalUrl, 'frånträder']) expect(text).toContain(part)
    expect(text).not.toContain('{{')
    const attachment = await renderWithdrawalInformationAttachment(input)
    expect(Buffer.from(attachment.content, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    expect(attachment.filename).toBe('angerratt-och-angerblankett.pdf')
  })
})

describe('the e-mail texts', () => {
  const template = (key: string) => ({ id: 'x', company_id: 'x', language: 'sv', is_active: true, created_at: '', updated_at: '',
    ...DEFAULT_EMAIL_TEMPLATES.find((row) => row.template_key === key)! }) as CompanyEmailTemplate

  it('the withdrawal information links to the function and names the attachment', () => {
    const variables = sampleEmailVariablesForEvent('contract.cooling_off_sent')
    const mail = renderEmailTemplate(template('contract.cooling_off_sent'), variables, { eventKey: 'contract.cooling_off_sent' })
    expect(mail.html).toContain(`<a href="${variables.withdrawal_url}">Ångra avtalet här</a>`)
    for (const body of [mail.html, mail.text]) { expect(body).toContain(String(variables.withdrawal_url)); expect(body).toContain('bifogas som PDF') }
  })

  it('the late notice names the day the right lasted to and does not say that 14 days always ends it', () => {
    const late = template('withdrawal.portal_late_notice')
    for (const body of [late.body_html, late.body_text ?? '']) {
      expect(body).toContain('gällde till och med {{cancellation_deadline}}')
      expect(body).toContain('inte har fått information om ångerrätten')
      expect(body).not.toMatch(/14 dagar/)
    }
  })

  it('the migration updates only rows that are still an earlier default', async () => {
    const db = new PGlite()
    await db.exec(ddl('company_email_templates').replace(/extensions\./g, ''))
    const insert = (company: string, key: string, body: string, text: string, subject = 's') => db.query(
      `insert into company_email_templates (company_id, template_key, name, subject, body_html, body_text, language) values ($1, $2, 'n', $3, $4, $5, 'sv')`, [company, key, subject, body, text])
    const own = '10000000-0000-4000-8000-000000000001', standard = '10000000-0000-4000-8000-000000000002'
    const old = file('20261222170000_withdrawal_fourteen_days_early_start.sql').match(/SET body_html = \$tpl\$(<p>Hej \{\{customer_name\}\},<\/p><p>Här kommer information om din ångerrätt.*?)\$tpl\$,\s*body_text = \$tpl\$(.*?)\$tpl\$/)!
    await insert(standard, 'contract.cooling_off_sent', old[1], old[2])
    await insert(own, 'contract.cooling_off_sent', '<p>Vår egen text</p>', 'Vår egen text')
    await db.exec(file('20261222875000_withdrawal_mail_default_texts.sql'))
    const rows = (await db.query<{ company_id: string; body_html: string; body_text: string }>('select company_id, body_html, body_text from company_email_templates order by 1')).rows
    expect(rows).toEqual([{ company_id: own, body_html: '<p>Vår egen text</p>', body_text: 'Vår egen text' },
      { company_id: standard, body_html: template('contract.cooling_off_sent').body_html, body_text: template('contract.cooling_off_sent').body_text }])
    await db.close()
  })
})
