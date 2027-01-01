// masterplan: none (billing native proof)
// Finding IDs proved here: OPS-1711-72 (approved invoices are never hidden behind the 1 000-row read cap before
// file creation: approval is filtered in the database, and more than 1 000 approved rows are all returned so
// that the month is split into several files, never a silently truncated selection).
// Owned offline native stack. The real gridex_preview_invoice_file_selection_v2 runs as service_role. The
// 1 001 synthetic export rows are seeded with row triggers bypassed (session_replication_role=replica, owned
// superuser) because each ordinary row would need its own locked pricing chain; everything is rolled back.
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const COMPANY = '7a11e000-0000-4000-8000-000000000072'
const RUN = '7a11e000-0000-4000-8000-0000000000a2'
const LATE_APPROVED = 'ffffffff-ffff-4fff-8fff-ffffffffff72'
const APPROVAL = `'{"approval":{"status":"approved","review_hash":"h72","approved_at":"2026-11-30T10:00:00.000Z","approved_by":"synthetic"}}'::jsonb`

function rolledBack(statements: string): string[] {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('owned_local_only')
  const input = `BEGIN;\nSET LOCAL session_replication_role=replica;\n${statements}\nROLLBACK;\n`
  const run = (extra: string[]) => execFileSync('psql', ['postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres', '-XAtq', ...extra],
    { input, encoding: 'utf8', timeout: 60000, maxBuffer: 4_000_000 })
  return run(['-v', 'ON_ERROR_STOP=0']).trim().split('\n').filter(Boolean)
}

const SEED = `INSERT INTO public.companies(id,name,status) VALUES('${COMPANY}','Synthetic OPS-1711-72','active');
INSERT INTO public.invoice_export_runs(id,company_id,provider,environment,billing_month) VALUES('${RUN}','${COMPANY}','nordfin','test','2026-11');
-- 1 000 older pending rows (lower ids than the approved row) that are not approved.
INSERT INTO public.invoice_export_items(id,company_id,export_run_id,provider,environment,status,metadata)
  SELECT ('7a11e000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,'${COMPANY}','${RUN}','nordfin','test','pending','{}' FROM generate_series(1,1000) g;
INSERT INTO public.invoice_export_items(id,company_id,export_run_id,provider,environment,status,metadata)
  VALUES('${LATE_APPROVED}','${COMPANY}','${RUN}','nordfin','test','pending',${APPROVAL});
SET LOCAL session_replication_role=origin;`
const PREVIEW = `SET LOCAL ROLE service_role;
SELECT 'preview='||coalesce(public.gridex_preview_invoice_file_selection_v2('${COMPANY}','2026-11','nordfin','test')::text,'null');
RESET ROLE;`

describe.sequential('OPS-1711-72 invoice file selection on the owned native stack', () => {
  it('1 000 older unapproved pending rows do not hide the later approved row', () => {
    const out = rolledBack(`${SEED}\n${PREVIEW}`)
    const preview = out.find(line => line.startsWith('preview='))
    expect(preview).toBeDefined()
    const selection = JSON.parse(preview!.slice('preview='.length)) as Array<Record<string, string>>
    expect(selection).toEqual([{ itemId: LATE_APPROVED, reviewHash: 'h72', approvedAt: '2026-11-30T10:00:00.000Z', approvedBy: 'synthetic' }])
  })

  it('1 001 approved candidates are all selected for several files, never truncated to 1 000', () => {
    const out = execFileSync('sh', ['-c', `psql postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres -XAtq -v ON_ERROR_STOP=1 2>&1 || true`], {
      input: `BEGIN;\nSET LOCAL session_replication_role=replica;\n${SEED}\nSET LOCAL session_replication_role=replica;\nUPDATE public.invoice_export_items SET metadata=${APPROVAL} WHERE company_id='${COMPANY}';\nSET LOCAL session_replication_role=origin;\nSELECT 'approved='||count(*) FROM public.invoice_export_items WHERE company_id='${COMPANY}' AND metadata->'approval'->>'status'='approved';\n${PREVIEW}\nROLLBACK;\n`,
      encoding: 'utf8', timeout: 60000, maxBuffer: 4_000_000 })
    expect(out).toContain('approved=1001')
    expect(out).not.toContain('ERROR:')
    const selection = JSON.parse(out.split('\n').find(line => line.startsWith('preview='))!.slice('preview='.length)) as Array<{ itemId: string }>
    expect(new Set(selection.map(row => row.itemId)).size).toBe(1001)
    expect(selection).toHaveLength(1001)
    // Nothing persists: the whole proof was rolled back.
    expect(rolledBack(`SELECT 'left='||count(*) FROM public.invoice_export_items WHERE company_id='${COMPANY}';`)).toContain('left=0')
  })
})
