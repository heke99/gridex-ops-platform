from pathlib import Path
import difflib,json
p='__tests__/email-outbox-late-result.test.ts'
src=Path('final1078/email-outbox-late-result.test.ts').read_text()
def repl(a,b):
 global src
 assert src.count(a)==1,a
 src=src.replace(a,b)
repl("import { afterAll, beforeAll", """import { createHash, randomBytes } from 'node:crypto'
import { makeSigningUrl, queueProof, serverPolicy } from '@/lib/customer-contracts/signingOrigin'
import { afterAll, afterEach, beforeAll""")
repl("getCompanyEmailTemplate: async () => ({ template_key: 'test_email' })","""getCompanyEmailTemplate: async (company: string, key: string) =>
  key === 'contract.signature_requested' ? (company === scope.companyId ? invitation : null) : { template_key: 'test_email' }""")
repl("const read = async", """const token = randomBytes(32).toString('hex')
const invitation = {
  id: id(70), company_id: scope.companyId, template_key: 'contract.signature_requested', language: 'sv', is_active: true,
  subject: 'Test', body_html: '<p><a href="{{signing_url}}">Signera</a></p>', body_text: 'Signera {{signing_url}}',
  updated_at: '2026-10-01T10:00:00.000Z',
}
function signingFixture() {
  const snapshot = { ...invitation, template_id: invitation.id }
  const policy = serverPolicy(scope.companyId, snapshot, invitation.updated_at)
  const url = makeSigningUrl(scope, policy, token)
  const body = { subject: invitation.subject, html: invitation.body_html.replace('{{signing_url}}', url),
    text: invitation.body_text.replace('{{signing_url}}', url) }
  const metadata = { contract_id: scope.contractId, signature_request_id: scope.signatureRequestId,
    template_snapshot: { ...snapshot, signing_origin: queueProof(scope, policy, body, url) } }
  return { body, metadata }
}
const read = async""")
repl("insert into customers(id,company_id,status) values('${id(2)}','${id(1)}','active');","insert into customers(id,company_id,status,email) values('${id(2)}','${id(1)}','active','recipient@example.invalid');")
repl("token_hash,expires_at,recipient_email)","token_hash,expires_at,recipient_email,metadata)")
repl("repeat('a',64),now()+interval '1 day','recipient@example.invalid');","""'${createHash('sha256').update(token).digest('hex')}',now()+interval '1 day',
        'recipient@example.invalid','{"signature_command_log_id":"${id(5)}","signature_command_outbox_id":"${mail}"}');""")
repl("beforeEach(async () => {","""afterEach(() => { vi.unstubAllEnvs() })
beforeEach(async () => {
  vi.stubEnv('PUBLIC_SIGNING_BASE_URL', 'https://sign.example.invalid')
  const { body, metadata } = signingFixture()""")
a=src.index('    insert into communication_logs(id,company_id,customer_id,contract_id,event_key,recipient_email,provider,metadata)')
b=src.index('    set session_replication_role = origin;',a)
src=src[:a]+"""    insert into communication_logs(id,company_id,customer_id,contract_id,event_key,recipient_email,provider,metadata,template_key,template_version,subject)
      values('${id(5)}','${id(1)}','${id(2)}','${id(3)}','contract.signature_requested','recipient@example.invalid','resend',
        '${JSON.stringify(metadata)}','${invitation.template_key}','${invitation.updated_at}','Test');
    insert into tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,to_email,from_email,subject,html_body,text_body)
      values('${mail}','${id(1)}','${id(2)}','${id(5)}','contract.signature_requested','recipient@example.invalid','sender@example.invalid',
        'Test','${body.html}','${body.text}');
"""+src[b:]
Path('origin/'+Path(p).name).write_text(src)
for path,out in [('original.ts','origin/all.patch'),('final1078/'+Path(p).name,'origin/only.patch')]:
 Path(out).write_text(''.join(difflib.unified_diff(Path(path).read_text().splitlines(True),src.splitlines(True),'a/'+p,'b/'+p)))
types=json.loads(Path('types.json').read_text());types['files'][1]='origin/'+Path(p).name;types['compilerOptions']['rootDirs']=['./work','./origin','/tmp/gridex-bild536/__tests__','/tmp/gridex-bild536']
Path('origin-types.json').write_text(json.dumps(types))
