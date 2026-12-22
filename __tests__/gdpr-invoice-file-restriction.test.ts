// finding: GDPR-RESTRICT-06 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Fakturafilen under begränsning (art. 18), med den riktiga createInvoiceFile och
// den riktiga kontrollen före överlämning (lib/billing/invoiceFileRestriction.ts).
// Databasens beslut (20261203020070) simuleras vid RPC-gränsen; SQL-beteendet
// bevisas i gdpr-invoice-export-restriction-sql och den nativa regressionen.
// Fixturen är samma som scenario 5 (scenario-invoice-file-shared-context).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceFileArtifact, InvoiceFileRow } from '@/lib/billing/invoiceFileExport';
const itemId = '33000000-0000-4000-8000-000000000001';
const approverId = '33000000-0000-4000-8000-000000000002';
const reviewHash = 'c'.repeat(64);
const approvedAt = '2026-11-01T10:00:00.000Z';
type FileRpcArgs = {
    p_company_id: string;
    p_environment: string;
    p_rows: InvoiceFileRow[];
    p_file_id: string;
    p_created_at: string;
    p_rows_sha256: string;
    p_artifacts: InvoiceFileArtifact[];
};
const state = vi.hoisted(() => ({
    tables: {} as FixtureTables,
    writeError: null as { code: string; message: string } | null,
    storedReceipt: null as FixtureRow | null,
    commitThenLoseResponse: false,
    calls: [] as Array<{
        name: string;
        args: FileRpcArgs;
    }>,
    updates: [] as FixtureUpdate[],
    queries: [] as FixtureQueryRead[],
    // Database view of the restriction: customers restricted for invoice_export and active holds.
    restrictedItems: new Set<string>(),
    holds: new Set<string>(),
    rpcLog: [] as Array<{ name: string; args: Record<string, unknown> }>,
    receipts: new Map<string, FixtureRow>(),
    holdFails: false,
    transfer: null as FixtureRow | null,
}));
const declaredColumns: Record<string, string> = {
    pricing_preview_lines: 'company_id,pricing_run_id,sort_order',
    customer_sites: 'facility_id,street,postal_code,city,grid_area_code,annual_consumption_kwh',
    metering_points: 'metering_point_id,ediel_metering_point_id,site_facility_id,grid_area_code,grid_owner_name,estimated_annual_consumption_kwh,customer_id',
    customer_contracts: 'contract_name,contract_number,contract_type,actual_start_date,actual_start_at,confirmed_start_date,confirmed_start_at,starts_at,expected_start_at,ends_at,binding_months,notice_months,notice_days,auto_renew_enabled,fixed_price_ore_per_kwh,spot_markup_ore_per_kwh,markup_ore_per_kwh,monthly_fee_sek',
    billing_export_run_items: 'invoice_recipient,invoice_email,invoice_reference,invoice_address_snapshot'
};
function allowedColumns(table: string) {
    return [...state.tables[table].flatMap(row => Object.keys(row)), ...(declaredColumns[table] ?? '').split(','), 'created_at'];
}
type FixtureRow = Record<string, unknown>;
type FixtureTables = Record<string, FixtureRow[]>;
type QueryResult = {
    data: FixtureRow | FixtureRow[] | null;
    error: null;
};
type FixtureQueryRead = {
    table: string;
    cols: string;
};
type FixtureUpdate = {
    table: string;
    values: FixtureRow;
};
/** Filter full stored rows first, then expose only the actual production projection. */
class ProjectionQuery implements PromiseLike<QueryResult> {
    private columns = '*';
    private filters: Array<(row: FixtureRow) => boolean> = [];
    private bounds: [
        number,
        number
    ] | null = null;
    private sortKey: string | null = null;
    private sortAscending = true;
    private oneRow = false;
    private updateValues: FixtureRow | null = null;
    constructor(private readonly table: string) {
        if (!Object.hasOwn(state.tables, table))
            throw new Error('Unknown fixture table: ' + table);
    }
    private check(column: string) {
        if (!allowedColumns(this.table).includes(column)) {
            throw new Error('Unknown fixture column: ' + this.table + '.' + column);
        }
    }
    select(columns: string) {
        if (columns !== '*')
            columns.split(',').map(column => column.trim()).forEach(column => this.check(column));
        this.columns = columns;
        return this;
    }
    eq(column: string, value: unknown) {
        this.check(column);
        this.filters.push(row => row[column] === value);
        return this;
    }
    neq(column: string, value: unknown) {
        this.check(column);
        this.filters.push(row => row[column] !== value);
        return this;
    }
    in(column: string, values: unknown[]) {
        this.check(column);
        this.filters.push(row => values.includes(row[column]));
        return this;
    }
    is(column: string, value: unknown) {
        return this.eq(column, value);
    }
    order(column: string, options: {
        ascending?: boolean;
    } = {}) {
        this.check(column);
        this.sortKey = column;
        this.sortAscending = options.ascending !== false;
        return this;
    }
    range(from: number, to: number) {
        this.bounds = [from, to];
        return this;
    }
    single() {
        this.oneRow = true;
        return this;
    }
    maybeSingle() {
        return this.single();
    }
    update(values: FixtureRow) {
        if (!['billing_export_run_items', 'billing_export_runs'].includes(this.table)) {
            throw new Error('Unexpected fixture update');
        }
        this.updateValues = values;
        return this;
    }
    private async execute(): Promise<QueryResult> {
        let rows = state.tables[this.table].filter(row => this.filters.every(filter => filter(row)));
        if (this.sortKey) {
            const key = this.sortKey;
            rows = [...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (this.sortAscending ? 1 : -1));
        }
        if (this.bounds)
            rows = rows.slice(this.bounds[0], this.bounds[1] + 1);
        if (this.oneRow && rows.length > 1)
            throw new Error('Multiple rows for single-row fixture query');
        if (this.updateValues) {
            const values = this.updateValues;
            state.updates.push({
                table: this.table,
                values: structuredClone(values)
            });
            rows.forEach(row => Object.assign(row, values));
        }
        state.queries.push({
            table: this.table,
            cols: this.columns
        });
        const projected = rows.map(row => this.columns === '*'
            ? structuredClone(row)
            : Object.fromEntries(this.columns.split(',').map(column => column.trim())
                .filter(column => Object.hasOwn(row, column)).map(column => [column, row[column]])));
        return {
            data: this.oneRow ? projected[0] ?? null : projected,
            error: null
        };
    }
    then<TResult1 = QueryResult, TResult2 = never>(onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null): Promise<TResult1 | TResult2> {
        return this.execute().then(onfulfilled, onrejected);
    }
}
vi.mock('@/lib/billing/invoiceDueDateRecord', async () => (await import('./helpers/invoiceDueDateRecordStub')).noDueDayDeviation())
vi.mock('@/lib/supabase/service', () => ({
    supabaseService: {
        from: (table: string) => new ProjectionQuery(table),
        async rpc(name: string, rawArgs: FileRpcArgs | Record<string, unknown>) {
            const args = rawArgs as FileRpcArgs & Record<string, unknown>;
            state.rpcLog.push({ name, args: structuredClone(rawArgs) as Record<string, unknown> });
            if (name === 'gridex_hold_restricted_invoice_exports_v1') {
                if (state.holdFails) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
                const held = (args.p_item_ids as string[]).filter(id => state.holds.has(id) || state.restrictedItems.has(id));
                for (const id of held) {
                    state.holds.add(id);
                    const item = state.tables.invoice_export_items.find(row => row.id === id);
                    if (item) item.status = 'restricted_review';
                }
                return { data: { heldItemIds: held, heldGroupInvoiceIds: [], restrictedTransferredItemIds: [] }, error: null };
            }
            if (name === 'gridex_invoice_export_active_holds_v1') {
                return { data: { heldItemIds: (args.p_item_ids as string[]).filter(id => state.holds.has(id)), heldGroupInvoiceIds: [] }, error: null };
            }
            if (name === 'gridex_begin_invoice_file_transfer_v1') return { data: state.transfer, error: null };
            // Row 4v: no credit notes to deduct in these fixtures.
            if (name === 'gridex_invoice_file_credit_deductions_v2') return { data: [], error: null };
            if (name === 'gridex_record_invoice_file_rebuild_v1') {
                return { data: { fileId: args.p_stopped_file_id, rebuiltFileId: args.p_rebuilt_file_id, replayed: false }, error: null };
            }
            if (name === 'gridex_issue_nordfin_invoice_numbers_v1') return { data: null, error: null };
            if (name === 'gridex_read_invoice_file_intent_v2') {
                const stored = state.receipts.get(String(args.p_intent_id));
                if (!stored) return { data: null, error: null };
                const selection = JSON.stringify((args as unknown as { p_selection: Array<{ itemId: string }> }).p_selection.map(item => item.itemId).sort());
                if (selection !== stored.selection) return { data: null, error: { code: '22023', message: 'invoice_file_intent_scope_mismatch' } };
                return { data: { ...(stored.receipt as FixtureRow), replayed: true }, error: null };
            }
            if (name !== 'gridex_write_invoice_file_intent_v2')
                throw new Error('Unexpected RPC ' + name);
            state.calls.push({
                name,
                args: structuredClone(args)
            });
            const receipt = { fileId: args.p_file_id, rowCount: args.p_rows.length, rowsSha256: args.p_rows_sha256,
                provider: 'file_export', environment: args.p_environment, createdAt: args.p_created_at,
                artifacts: args.p_artifacts.map(({ bodyBase64: _storedBody, ...manifest }) => manifest) };
            state.receipts.set(String(args.p_intent_id), { receipt, selection: JSON.stringify((args as unknown as { p_selection: Array<{ itemId: string }> }).p_selection.map(item => item.itemId).sort()) });
            for (const row of args.p_rows) {
                const item = state.tables.invoice_export_items.find(entry => entry.id === row.invoice_export_item_id);
                if (item) item.export_file_id = args.p_file_id;
            }
            return { data: { ...receipt, replayed: false }, error: null };
        }
    }
}));
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({
    requireInvoiceSourceCopiesAvailable: vi.fn()
}));
vi.mock('@/lib/tenant/governance', () => ({
    requireCompanyOperationalForWrites: vi.fn()
}));
vi.mock('@/lib/platform/outboundFreeze', () => ({
    assertOutboundAllowed: vi.fn()
}));
vi.mock('@/lib/events/domainEvents', () => ({
    emitDomainEvent: vi.fn(async () => null)
}));
// API authentication, automation and month-lock boundaries are not used by this file-export fixture.
vi.mock('@/lib/integrations/billing/capway/auth', () => ({
    resolveCapwayConnectionConfig: vi.fn(() => {
        throw Error('Unexpected API auth');
    })
}));
vi.mock('@/lib/integrations/billing/capway/client', () => ({
    CapwayApticClient: class {
        constructor() {
            throw Error('Unexpected API client');
        }
    }
}));
vi.mock('@/lib/automation/locks', () => ({
    withAutomationLock: vi.fn(() => {
        throw Error('Unexpected automation lock');
    })
}));
vi.mock('@/lib/billing/invoiceReadiness', () => ({
    lockBillingPeriodForInvoiceExport: vi.fn(() => {
        throw Error('Unexpected month lock');
    })
}));
vi.mock('server-only', () => ({}));
import { createInvoiceFile, readFrozenInvoiceFileIntent } from '@/lib/billing/invoiceFileExport';
import { checkInvoiceFileBeforeHandoff, rebuildIntentId } from '@/lib/billing/invoiceFileRestriction';
import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry';
beforeEach(() => {
    state.restrictedItems = new Set();
    state.holds = new Set();
    state.rpcLog = [];
    state.receipts = new Map();
    state.holdFails = false;
    state.transfer = null;
    state.storedReceipt = null;
    state.calls = [];
    state.writeError = null;
    state.commitThenLoseResponse = false;
    state.updates = [];
    state.tables = {
        companies: [{
            id: 'company-A',
            name: 'Testbolag A',
            legal_name: 'Testbolag A AB',
            org_number: '556000-0001',
            normalized_org_number: '5560000001',
            vat_number: 'SE556000000101',
            address_line_1: 'Testgatan 1',
            address_line_2: null,
            postal_code: '111 11',
            city: 'Stockholm',
            country_code: 'SE',
            billing_address_line_1: null,
            billing_postal_code: null,
            billing_city: null,
            billing_country_code: null,
            f_tax_approved: true,
            support_email: null,
            legal_company_id: null,
            invoice_export_target_system: 'file_export',
            billing_provider_environment: 'test',
            invoice_export_enabled: true
            }],
        invoice_export_runs: [{
            id: 'run-A',
            company_id: 'company-A',
            billing_month: '2026-11',
            provider: 'file_export',
            environment: 'test'
            }],
        invoice_export_items: [{
            id: itemId,
            company_id: 'company-A',
            export_run_id: 'run-A',
            customer_id: 'customer-A',
            customer_contract_id: 'contract-A',
            billing_underlay_id: 'underlay-A',
            pricing_run_id: 'pricing-A',
            status: 'pending',
            export_file_id: null,
            metadata: {
                    approval: {
                        status: 'approved', approved_by: approverId, approved_at: approvedAt, review_hash: reviewHash
                    }
                },
            total_kwh: 10,
            amount_ex_vat: 100,
            vat_amount: 25,
            amount_inc_vat: 125
            }],
        pricing_runs: [{
            id: 'pricing-A',
            company_id: 'company-A',
            billing_underlay_id: 'underlay-A',
            status: 'locked',
            locked_at: '2026-11-01T00:00:00Z',
            total_ex_vat: 100,
            vat_amount: 25,
            total_inc_vat: 125
            }],
        // FK-03: a locked run carries lines that reconcile with the invoice on the öre.
        pricing_preview_lines: [{ id: 'line-A', company_id: 'company-A', pricing_run_id: 'pricing-A', sort_order: 1, line_type: 'energy',
            description: 'El', quantity: 20, unit: 'kWh', unit_price_ex_vat: 5, amount_ex_vat: 100, vat_rate: 0.25, vat_amount: 25, amount_inc_vat: 125 }],
        customers: [{
            id: 'customer-A',
            company_id: 'company-A',
            full_name: 'Changed live recipient',
            invoice_email: 'changed-live@example.invalid',
            billing_street: 'Changed live customer street',
            billing_postal_code: '99999',
            billing_city: 'Changed live city'
            }],
        billing_underlays: [{
            id: 'underlay-A',
            company_id: 'company-A',
            customer_id: 'customer-A',
            customer_contract_id: 'contract-A',
            customer_site_id: 'site-A',
            metering_point_id: 'meter-A',
            status: 'validated',
            readiness_status: 'ready',
            missing_values_count: 0,
            total_kwh: 10,
            price_area: 'SE3',
            underlay_year: 2026,
            underlay_month: 11
            }],
        customer_invoices: [{
            id: 'invoice-A',
            company_id: 'company-A',
            invoice_export_item_id: itemId,
            invoice_reference: 'invoice-stable-reference',
            price_area_code: 'SE3',
            calculation_snapshot_sha256: 'a'.repeat(64),
            total_kwh: 10,
            amount_inc_vat: 125
            }],
        billing_export_run_items: [{
            id: itemId,
            company_id: 'company-A',
            invoice_recipient: 'Frozen recipient',
            invoice_email: null,
            invoice_reference: 'Frozen contact reference',
            invoice_address_snapshot: {
                    recipient: 'Frozen recipient',
                    email: null,
                    street: 'Frozen approved street',
                    postal_code: '12345',
                    city: 'Frozen approved city',
                    country: 'SE'
                }
            }],
        billing_export_runs: [{
                id: 'run-A',
                company_id: 'company-A'
            }],
        customer_sites: [{
            id: 'site-A',
            company_id: 'company-A',
            street: 'Changed live site street',
            postal_code: '88888',
            city: 'Changed live site city'
            }],
        metering_points: [{
                id: 'meter-A',
                company_id: 'company-A'
            }],
        customer_contracts: [{
                id: 'contract-A',
                company_id: 'company-A'
            }]
    };
});

// N approved items in one file command; reads counted at the fixture boundary.
function multiply(count: number) {
    const t = state.tables;
    const base = { item: t.invoice_export_items[0], invoice: t.customer_invoices[0], legacy: t.billing_export_run_items[0] };
    const ids = Array.from({ length: count }, (_, i) => i === 0 ? itemId : `33000000-0000-4000-8000-1000000000${String(i).padStart(2, '0')}`);
    t.invoice_export_items = ids.map(id => ({ ...structuredClone(base.item), id }));
    t.customer_invoices = ids.map((id, i) => ({ ...structuredClone(base.invoice), id: `invoice-${i}`, invoice_export_item_id: id, invoice_reference: `invoice-ref-${i}` }));
    t.billing_export_run_items = ids.map(id => ({ ...structuredClone(base.legacy), id }));
    return ids;
}
const runMany = (ids: string[]) => createInvoiceFile({
    companyId: 'company-A', billingMonth: '2026-11', actorUserId: approverId,
    exportIntentId: '33000000-0000-4000-8000-000000000003',
    exportIntentScope: { provider: 'file_export', environment: 'test', selection: ids.map(id => ({ itemId: id, approvedBy: approverId, approvedAt, reviewHash })) },
    now: new Date('2026-11-01T12:00:00Z'),
});
const rpcNames = () => state.rpcLog.map(entry => entry.name);
const selectionOf = (call: { args: FileRpcArgs }) => (call.args as unknown as { p_selection: Array<{ itemId: string }> }).p_selection.map(item => item.itemId);

describe('GDPR-RESTRICT-06: batch med 3 fakturor där 1 är begränsad', () => {
    it('2 exporteras, 1 blir restricted_review, filen utesluter den och den markeras inte som skickad', async () => {
        const [a, b, c] = multiply(3);
        state.restrictedItems.add(a);
        const receipt = await runMany([a, b, c]);
        const hold = state.rpcLog.find(entry => entry.name === 'gridex_hold_restricted_invoice_exports_v1');
        expect(hold?.args).toMatchObject({ p_company_id: 'company-A', p_actor_user_id: approverId, p_stage: 'build', p_item_ids: [a, b, c] });
        expect(state.calls).toHaveLength(1);
        expect(state.calls[0].args.p_rows.map(row => row.invoice_export_item_id)).toEqual([b, c]);
        expect(selectionOf(state.calls[0])).toEqual([b, c]);
        for (const artifact of state.calls[0].args.p_artifacts) {
            expect(Buffer.from(artifact.bodyBase64, 'base64').toString('utf8')).not.toContain(a);
        }
        expect(receipt).toMatchObject({ rowCount: 2, heldForReview: 1, replayed: false });
        const statuses = Object.fromEntries(state.tables.invoice_export_items.map(row => [row.id, [row.status, row.export_file_id]]));
        expect(statuses[a]).toEqual(['restricted_review', null]);
        expect(statuses[b]).toEqual(['pending', receipt.fileId]);
        expect(state.tables.invoice_export_items.some(row => row.status === 'sent')).toBe(false);
    });

    it('ett nytt försök med samma begäran visar samma fil i stället för fel', async () => {
        const [a, b, c] = multiply(3);
        state.restrictedItems.add(a);
        const first = await runMany([a, b, c]);
        const replay = await readFrozenInvoiceFileIntent({ companyId: 'company-A', billingMonth: '2026-11', actorUserId: approverId,
            exportIntentId: '33000000-0000-4000-8000-000000000003',
            exportIntentScope: { provider: 'file_export', environment: 'test', selection: [a, b, c].map(itemId => ({ itemId, approvedBy: approverId, approvedAt, reviewHash })) } });
        expect(replay).toMatchObject({ fileId: first.fileId, replayed: true, heldForReview: 1 });
        expect(state.calls).toHaveLength(1);
    });

    it('alla begränsade: ingen fil; kontrollen misslyckas: ingen fil (fail closed)', async () => {
        const [a, b] = multiply(2);
        state.restrictedItems.add(a).add(b);
        await expect(runMany([a, b])).rejects.toMatchObject({ code: 'invoice_file_all_restricted' });
        state.restrictedItems.clear();
        state.holds.clear();
        state.tables.invoice_export_items.forEach(row => { row.status = 'pending'; });
        state.holdFails = true;
        await expect(runMany([a, b])).rejects.toBeInstanceOf(InvoiceProviderConfigError);
        await expect(runMany([a, b])).rejects.toMatchObject({ code: 'invoice_file_restriction_check_failed' });
        expect(state.calls).toHaveLength(0);
    });
});

describe('GDPR-RESTRICT-06: begränsning efter bygget, före överlämning', () => {
    it('filen stoppas och byggs om utan fakturan med ny filidentitet; inget skickas om', async () => {
        const [a, b, c] = multiply(3);
        const original = await runMany([a, b, c]);
        // The database stopped the file: A is held, B and C released (export_file_id cleared).
        state.tables.invoice_export_items.forEach(row => { row.export_file_id = null; if (row.id === a) row.status = 'restricted_review'; });
        state.holds.add(a);
        state.transfer = { status: 'stopped', fileId: original.fileId, heldItemIds: [a], heldGroupInvoiceIds: [], releasedItemIds: [b, c],
            releasedGroupInvoiceIds: [], rebuiltFileId: null, billingMonth: '2026-11', provider: 'file_export', environment: 'test' };
        const handoff = await checkInvoiceFileBeforeHandoff({ companyId: 'company-A', fileId: original.fileId, actorUserId: approverId });
        expect(state.calls).toHaveLength(2);
        const rebuilt = state.calls[1].args;
        expect(rebuilt.p_file_id).not.toBe(original.fileId);
        expect(rebuilt.p_rows.map(row => row.invoice_export_item_id)).toEqual([b, c]);
        expect((rebuilt as unknown as { p_intent_id: string }).p_intent_id).toBe(rebuildIntentId(original.fileId));
        expect(handoff).toEqual({ kind: 'stopped', billingMonth: '2026-11', heldForReview: 1, rebuiltFileId: rebuilt.p_file_id });
        expect(state.rpcLog.find(entry => entry.name === 'gridex_record_invoice_file_rebuild_v1')?.args).toEqual({
            p_company_id: 'company-A', p_stopped_file_id: original.fileId, p_rebuilt_file_id: rebuilt.p_file_id, p_actor_user_id: approverId });
        expect(state.tables.invoice_export_items.some(row => row.status === 'sent')).toBe(false);

        // The stopped file is never handed off again and never rebuilt twice.
        state.transfer = { ...state.transfer, rebuiltFileId: rebuilt.p_file_id };
        expect(await checkInvoiceFileBeforeHandoff({ companyId: 'company-A', fileId: original.fileId, actorUserId: approverId }))
            .toMatchObject({ kind: 'stopped', rebuiltFileId: rebuilt.p_file_id });
        expect(state.calls).toHaveLength(2);
    });

    it('en redan överlämnad fil vägras och byggs aldrig om', async () => {
        const [a, b] = multiply(2);
        const original = await runMany([a, b]);
        state.transfer = { status: 'restricted_after_handoff', fileId: original.fileId, restrictedItemIds: [a], restrictedGroupInvoiceIds: [] };
        expect(await checkInvoiceFileBeforeHandoff({ companyId: 'company-A', fileId: original.fileId, actorUserId: approverId }))
            .toEqual({ kind: 'restricted_after_handoff', restricted: 1 });
        expect(state.calls).toHaveLength(1);
        expect(rpcNames()).not.toContain('gridex_record_invoice_file_rebuild_v1');
    });
});

describe('GDPR-RESTRICT-06: hävning eller undantag', () => {
    it('den släppta fakturan exporteras ensam utan att skickade fakturor skickas om', async () => {
        const [a, b, c] = multiply(3);
        state.restrictedItems.add(a);
        const first = await runMany([a, b, c]);
        state.tables.invoice_export_items.filter(row => row.id !== a).forEach(row => { row.status = 'sent'; });
        // Released by the database after the lift: pending again, still approved, no file.
        state.restrictedItems.clear();
        state.holds.clear();
        state.tables.invoice_export_items.find(row => row.id === a)!.status = 'pending';
        const alone = await createInvoiceFile({ companyId: 'company-A', billingMonth: '2026-11', actorUserId: approverId,
            exportIntentId: '33000000-0000-4000-8000-000000000004',
            exportIntentScope: { provider: 'file_export', environment: 'test', selection: [{ itemId: a, approvedBy: approverId, approvedAt, reviewHash }] },
            now: new Date('2026-11-02T12:00:00Z') });
        expect(alone.fileId).not.toBe(first.fileId);
        expect(state.calls[1].args.p_rows.map(row => row.invoice_export_item_id)).toEqual([a]);
        expect(alone).not.toHaveProperty('heldForReview');
    });
});
