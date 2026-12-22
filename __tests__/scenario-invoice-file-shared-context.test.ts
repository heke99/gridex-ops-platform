// finding: OPS-1711-83
// finding: OPS-1811-22
// scenario: 5
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceFileArtifact, InvoiceFileRow } from '@/lib/billing/invoiceFileExport';
// GDPR art. 18: no restriction in this billing test (proven in gdpr-invoice-export-*).
vi.mock('@/lib/billing/invoiceDueDateRecord', async () => (await import('./helpers/invoiceDueDateRecordStub')).noDueDayDeviation())
vi.mock('@/lib/gdpr/invoiceExportRestriction', async () => (await import('./helpers/invoiceExportRestrictionStub')).noInvoiceExportRestrictions())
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
    // QB21: what gridex_invoice_file_credit_deductions_v2 derives per invoice, and the calls made.
    creditDeductions: {} as Record<string, unknown[]>,
    creditReads: [] as Array<Record<string, unknown>>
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
vi.mock('@/lib/supabase/service', () => ({
    supabaseService: {
        from: (table: string) => new ProjectionQuery(table),
        async rpc(name: string, args: FileRpcArgs) {
            if (name === 'gridex_read_invoice_file_intent_v2') return { data: state.storedReceipt, error: null };
            // Row 4v / QB21: the deduction the database derives for the invoice on the file's path.
            if (name === 'gridex_invoice_file_credit_deductions_v2') {
                const read = args as unknown as Record<string, unknown>;
                state.creditReads.push(structuredClone(read));
                return { data: state.creditDeductions[String(read.p_invoice)] ?? [], error: null };
            }
            if (name === 'gridex_issue_nordfin_invoice_numbers_v1') return { data: null, error: null };
            if (name === 'gridex_prepare_mixed_invoice_month_file_v2') {
                state.calls.push({ name, args: structuredClone(args) });
                const { p_environment, p_selection } = args as unknown as { p_environment: string; p_selection: unknown[] };
                return { data: { fileId: '33000000-0000-4000-8000-0000000000f1', rowCount: p_selection.length, rowsSha256: 'd'.repeat(64), replayed: false,
                    provider: 'file_export', environment: p_environment, createdAt: '2026-11-01T12:00:00.000Z',
                    artifacts: [{ format: 'json', fileName: 'a.json', contentType: 'application/json; charset=utf-8', rendererVersion: 'gridex_mixed_neutral_invoice_file_v2', byteLength: 2, sha256: 'e'.repeat(64) }] }, error: null };
            }
            if (name !== 'gridex_write_invoice_file_intent_v2')
                throw new Error('Unexpected RPC ' + name);
            state.calls.push({
                name,
                args: structuredClone(args)
            });
            if (state.commitThenLoseResponse) {
                // The archive commits, then the response is lost before the caller sees it.
                state.storedReceipt = { fileId: args.p_file_id, rowCount: args.p_rows.length, rowsSha256: args.p_rows_sha256,
                    replayed: true, provider: (args as unknown as { p_provider: string }).p_provider, environment: args.p_environment, createdAt: args.p_created_at,
                    artifacts: args.p_artifacts.map(({ bodyBase64: _storedBody, ...manifest }) => manifest) };
                return { data: null, error: { code: '08006', message: 'connection_lost_after_commit' } };
            }
            if (state.writeError) return { data: null, error: state.writeError };
            return {
                data: { fileId: args.p_file_id, rowCount: args.p_rows.length, rowsSha256: args.p_rows_sha256, replayed: false,
                    provider: (args as unknown as { p_provider: string }).p_provider, environment: args.p_environment, createdAt: args.p_created_at,
                    artifacts: args.p_artifacts.map(({ bodyBase64: _storedBody, ...manifest }) => manifest) },
                error: null
            };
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
import { createInvoiceFile } from '@/lib/billing/invoiceFileExport';
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml';
const run = () => createInvoiceFile({
    companyId: 'company-A',
    billingMonth: '2026-11',
    actorUserId: approverId,
    exportIntentId: '33000000-0000-4000-8000-000000000003',
    exportIntentScope: { provider: 'file_export', environment: 'test', selection: [{ itemId, approvedBy: approverId, approvedAt, reviewHash }] },
    now: new Date('2026-11-01T12:00:00Z')
});
const legacy = () => state.tables.billing_export_run_items[0] as FixtureRow & {
    invoice_address_snapshot: FixtureRow;
};
beforeEach(() => {
    state.storedReceipt = null;
    state.calls = [];
    state.writeError = null;
    state.commitThenLoseResponse = false;
    state.updates = [];
    state.creditDeductions = {};
    state.creditReads = [];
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
const perTable = () => state.queries.reduce<Record<string, number>>((acc, q) => ({ ...acc, [q.table]: (acc[q.table] ?? 0) + 1 }), {});

describe('scenario 5: shared facts are read once per file command', () => {
    it('reads the company, export run and frozen legacy rows once for 5 items', async () => {
        state.queries = [];
        const ids = multiply(5);
        await runMany(ids);
        expect(state.calls).toHaveLength(1);
        expect(state.calls[0].args.p_rows).toHaveLength(5);
        // FK-10 N3: every neutral row names the issuing company.
        for (const row of state.calls[0].args.p_rows as Array<Record<string, unknown>>) {
            expect(row.seller).toEqual({ name: 'Testbolag A AB', org_number: '556000-0001', vat_number: 'SE556000000101',
                address: 'Testgatan 1, 111 11 Stockholm', f_tax: 'Godkänd för F-skatt' });
        }
        const reads = perTable();
        expect(reads.invoice_export_runs).toBe(1);
        expect(reads.billing_export_run_items).toBe(1);
        // FK-10 N3 adds one seller read per file (not per item).
        expect(reads.companies ?? 0).toBeLessThanOrEqual(3);
        expect(reads.invoice_export_items).toBe(5);
        expect(state.queries.length).toBeLessThanOrEqual(50); // 61 before: company, run and frozen row once per item; +1 seller per file (FK-10 N3)
    });

    it('keeps the exact frozen row per item', async () => {
        state.queries = [];
        const ids = multiply(3);
        state.tables.billing_export_run_items[2].invoice_address_snapshot = { ...(state.tables.billing_export_run_items[2].invoice_address_snapshot as FixtureRow), street: 'Third frozen street' };
        await runMany(ids);
        const rows = state.calls[0].args.p_rows;
        expect(rows.map(row => row.street)).toEqual(['Frozen approved street', 'Frozen approved street', 'Third frozen street']);
    });
});

// masterplan: QB21 (owner decision 2026-12-20). Credit notes are deducted in the neutral file and in Nordfin files;
// one invoice per customer and contract in a file carries the deduction (the database allocates per row).
const deduction = (creditNumber: string, amount: string) => [{ creditNoteId: '33000000-0000-4000-8000-0000000000c1', creditNumber,
    originalInvoiceId: '33000000-0000-4000-8000-0000000000c2', originalInvoiceNumber: 'F-1001', amountExVat: amount, vatAmount: '0.00',
    amountIncVat: amount, rows: [{ rowReference: `${creditNumber}-1`, vatRate: '0', amountExVat: amount, vatAmount: '0.00' }] }];

function useContracts(contracts: string[]) {
    state.tables.customer_invoices.forEach((invoice, i) => Object.assign(invoice, {
        customer_id: 'customer-A', customer_contract_id: contracts[i], invoice_number: `F-20${i}` }));
}

function useNordfin() {
    state.tables.companies[0].invoice_export_target_system = 'nordfin';
    state.tables.invoice_export_runs[0].provider = 'nordfin';
    state.tables.billing_provider_connections = [{ company_id: 'company-A', provider: 'nordfin', environment: 'test', settings: { client_id: '48' } }];
}

const runOn = (provider: 'file_export' | 'nordfin', ids: string[]) => createInvoiceFile({
    companyId: 'company-A', billingMonth: '2026-11', actorUserId: approverId,
    exportIntentId: '33000000-0000-4000-8000-000000000003',
    exportIntentScope: { provider, environment: 'test', selection: ids.map(id => ({ itemId: id, approvedBy: approverId, approvedAt, reviewHash })) },
    now: new Date('2026-11-01T12:00:00Z'),
});

describe('QB21: credit notes are deducted in every file', () => {
    it('deducts in a Nordfin file: the row and the Nordfin XML carry the deduction and the amount to pay', async () => {
        useNordfin();
        const ids = multiply(1);
        useContracts(['contract-A']);
        state.creditDeductions['invoice-0'] = deduction('KR-000001', '-25.00');
        await runOn('nordfin', ids);
        expect(state.creditReads).toEqual([{ p_company: 'company-A', p_invoice: 'invoice-0', p_provider: 'nordfin' }]);
        const [row] = state.calls[0].args.p_rows;
        expect(row).toMatchObject({ credit_deducted_inc_vat: 25, amount_to_pay_inc_vat: 100,
            credit_deductions: [{ creditNumber: 'KR-000001', amountIncVat: '-25.00' }] });
        // The archived Nordfin XML is rendered from exactly these rows.
        const xml = Buffer.from(state.calls[0].args.p_artifacts.find(artifact => artifact.format === 'nordfin_xml')!.bodyBase64, 'base64').toString('utf8');
        expect(xml).toBe(renderNordfinInvoiceXml(state.calls[0].args.p_rows));
        expect(xml).toContain('<RemainingAmount>100.00</RemainingAmount>');
        expect(xml).toContain('<LineType>CREDIT_NOTE</LineType>');
    });

    it('gives the deduction to one invoice per customer and contract; another contract gets its own', async () => {
        const ids = multiply(3);
        useContracts(['contract-A', 'contract-A', 'contract-B']);
        state.creditDeductions['invoice-0'] = deduction('KR-000001', '-25.00');
        state.creditDeductions['invoice-1'] = deduction('KR-000001', '-25.00');
        state.creditDeductions['invoice-2'] = deduction('KR-000002', '-10.00');
        await runOn('file_export', ids);
        expect(state.creditReads.map(read => [read.p_invoice, read.p_provider])).toEqual([['invoice-0', 'file_export'], ['invoice-2', 'file_export']]);
        const rows = state.calls[0].args.p_rows;
        expect(rows[0]).toMatchObject({ credit_deducted_inc_vat: 25, amount_to_pay_inc_vat: 100 });
        // No deduction section at all: the database allocates nothing for it, so the file is not stopped.
        expect(Object.hasOwn(rows[1], 'credit_deductions')).toBe(false);
        expect(rows[2]).toMatchObject({ credit_deducted_inc_vat: 10, amount_to_pay_inc_vat: 115 });
    });

    it('sends the full row and the deduction for an individual invoice in a file with consolidated invoices', async () => {
        const [first] = multiply(1);
        useContracts(['contract-A']);
        state.creditDeductions['invoice-0'] = deduction('KR-000001', '-25.00');
        await createInvoiceFile({
            companyId: 'company-A', billingMonth: '2026-11', actorUserId: approverId, exportIntentId: '33000000-0000-4000-8000-000000000003',
            exportIntentScope: { provider: 'file_export', environment: 'test', selection: [{ itemId: first, approvedBy: approverId, approvedAt, reviewHash }],
                groups: [{ invoiceId: '33000000-0000-4000-8000-0000000000e1', reviewHash }] },
            now: new Date('2026-11-01T12:00:00Z'),
        });
        expect(state.calls.map(call => call.name)).toEqual(['gridex_prepare_mixed_invoice_month_file_v2']);
        const [row] = state.calls[0].args.p_rows;
        expect(row).toMatchObject({ invoice_export_item_id: first, credit_deducted_inc_vat: 25, amount_to_pay_inc_vat: 100, seller: { name: 'Testbolag A AB' } });
        expect((row as unknown as { lines: unknown[] }).lines.length).toBeGreaterThan(0);
        expect((row as unknown as { due_date: string }).due_date).toMatch(/^2026-/);
    });
});
