// finding: OPS-1711-83
// finding: OPS-1811-22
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
    queries: [] as FixtureQueryRead[]
}));
const declaredColumns: Record<string, string> = {
    pricing_preview_lines: 'company_id,pricing_run_id,sort_order',
    customer_sites: 'facility_id,street,postal_code,city,grid_area_code,annual_consumption_kwh',
    metering_points: 'customer_id,metering_point_id,ediel_metering_point_id,site_facility_id,grid_area_code,grid_owner_name,estimated_annual_consumption_kwh',
    customer_contracts: 'contract_name,contract_number,contract_type,actual_start_date,actual_start_at,confirmed_start_date,confirmed_start_at,starts_at,expected_start_at,ends_at,binding_months,notice_months,notice_days,auto_renew_enabled,fixed_price_ore_per_kwh,spot_markup_ore_per_kwh,markup_ore_per_kwh,monthly_fee_sek',
    customer_cases: 'customer_contract_id,case_type,metadata,id,company_id',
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
    not(column: string, _operator: 'is', value: unknown) {
        const [name, key] = column.split('->');
        this.check(name);
        this.filters.push(row => ((row[name] as FixtureRow | undefined)?.[key] ?? null) !== value);
        return this;
    }
    limit(count: number) {
        return this.range(0, count - 1);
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
            if (name === 'gridex_issue_nordfin_invoice_numbers_v1') return { data: null, error: null };
            if (name === 'gridex_read_invoice_file_intent_v2') return { data: state.storedReceipt, error: null };
            // Row 4v: no credit notes to deduct in these fixtures.
            if (name === 'gridex_invoice_file_credit_deductions_v2') return { data: [], error: null };
            if (name !== 'gridex_write_invoice_file_intent_v2')
                throw new Error('Unexpected RPC ' + name);
            state.calls.push({
                name,
                args: structuredClone(args)
            });
            if (state.commitThenLoseResponse) {
                // The archive commits, then the response is lost before the caller sees it.
                state.storedReceipt = { fileId: args.p_file_id, rowCount: args.p_rows.length, rowsSha256: args.p_rows_sha256,
                    replayed: true, provider: 'file_export', environment: args.p_environment, createdAt: args.p_created_at,
                    artifacts: args.p_artifacts.map(({ bodyBase64: _storedBody, ...manifest }) => manifest) };
                return { data: null, error: { code: '08006', message: 'connection_lost_after_commit' } };
            }
            if (state.writeError) return { data: null, error: state.writeError };
            return {
                data: { fileId: args.p_file_id, rowCount: args.p_rows.length, rowsSha256: args.p_rows_sha256, replayed: false,
                    provider: 'file_export', environment: args.p_environment, createdAt: args.p_created_at,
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
                company_id: 'company-A',
                customer_id: 'customer-A'
            }],
        customer_contracts: [{
                id: 'contract-A',
                company_id: 'company-A'
            }],
        customer_cases: []
    };
});
function useHistoricApproval(method: string | null = 'paper') {
    const calculation = {
        contract_price_snapshot_hash: 'b'.repeat(64),
        contract_price_snapshot_id: 'snapshot-A',
        customer_contract_id: 'contract-A',
        schema: 'gridex_invoice_calculation_v1'
    };
    const calculationHash = createHash('sha256').update(JSON.stringify(calculation)).digest('hex');
    const approval = {
        status: 'approved', approved_by: approverId, approved_at: approvedAt, review_hash: reviewHash,
        calculation_snapshot_sha256: calculationHash
    };
    state.tables.invoice_export_items[0].metadata = { approval };
    Object.assign(state.tables.customer_invoices[0], {
        status: 'draft',
        metadata: { approval: structuredClone(approval) },
        calculation_snapshot: calculation,
        calculation_snapshot_sha256: calculationHash
    });
    const source = {
        id: 'snapshot-A',
        company_id: 'company-A',
        contract_id: 'contract-A',
        snapshot_hash: calculation.contract_price_snapshot_hash,
        invoice_delivery_method: method,
        snapshot_json: { invoice_delivery_method: method }
    };
    state.tables.contract_price_snapshots = [source];
    legacy().invoice_address_snapshot.email = 'approved@example.invalid';
    return { calculation, source };
}

describe('RAD 99 previously approved individual drafts without a frozen delivery method', () => {
    it('finds the exact pinned paper choice and archives PRINT without using a stored email', async () => {
        useHistoricApproval();
        legacy().invoice_address_snapshot.country = 'DK';
        await run();
        const { p_rows } = state.calls[0].args;
        expect(p_rows[0]).toMatchObject({ delivery_method: 'paper', email: null, country: 'DK' });
        expect(renderNordfinInvoiceXml(p_rows)).toContain('<Delivery>PRINT</Delivery>');
        expect(legacy().invoice_address_snapshot.email).toBe('approved@example.invalid');
    });

    it.each([
        ['company_id', 'company-B'],
        ['contract_id', 'contract-B'],
        ['id', 'snapshot-B'],
        ['snapshot_hash', 'e'.repeat(64)]
    ])('rejects a claimed historical source with the wrong %s before creating a file', async (field, wrongValue) => {
        const { source } = useHistoricApproval();
        Object.assign(source, { [field]: wrongValue });
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_delivery_unverified' });
        expect(state.calls).toEqual([]);
    });

    it('rejects conflicting stored channel projections', async () => {
        const { source } = useHistoricApproval();
        source.snapshot_json.invoice_delivery_method = 'email';
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_delivery_unverified' });
        expect(state.calls).toEqual([]);
    });

    it('rejects a changed calculation even when the source and approval digests remain present', async () => {
        const { calculation } = useHistoricApproval();
        Object.assign(calculation, { billing_month: '2026-12' });
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_delivery_unverified' });
        expect(state.calls).toEqual([]);
    });

    it('rejects an approval mirror with a different reviewer', async () => {
        useHistoricApproval();
        const metadata = state.tables.customer_invoices[0].metadata as { approval: FixtureRow };
        metadata.approval.approved_by = '33000000-0000-4000-8000-000000000004';
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_delivery_unverified' });
        expect(state.calls).toEqual([]);
    });

    it('keeps the historical channel behavior when the exact snapshot records no explicit method', async () => {
        useHistoricApproval(null);
        await run();
        const { p_rows } = state.calls[0].args;
        expect(p_rows[0]).not.toHaveProperty('delivery_method');
        expect(p_rows[0].email).toBe('approved@example.invalid');
    });

    it('stops an explicitly unsupported historical method before creating a file', async () => {
        useHistoricApproval('e_invoice');
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_delivery_unsupported' });
        expect(state.calls).toEqual([]);
    });

    it('replays the existing immutable receipt without requalifying its historical source', async () => {
        await run();
        const written = state.calls[0].args;
        state.storedReceipt = {
            fileId: written.p_file_id, rowCount: written.p_rows.length, rowsSha256: written.p_rows_sha256,
            replayed: true, provider: 'file_export', environment: written.p_environment, createdAt: written.p_created_at,
            artifacts: written.p_artifacts.map(({ bodyBase64: _storedBody, ...manifest }) => manifest)
        };
        const { source } = useHistoricApproval();
        source.contract_id = 'contract-B';
        await expect(run()).resolves.toMatchObject({
            fileId: written.p_file_id, replayed: true, sha256: written.p_rows_sha256,
            artifacts: state.storedReceipt.artifacts
        });
        expect(state.calls).toHaveLength(1);
    });
});

describe('DELIVERY01.04 public file export frozen delivery boundary', () => {
    it.each([
        'billing_finalized_supply_basis_changed',
        'ended_supply_pricing_basis_changed',
    ])('reports %s as a changed approved file selection', async (message) => {
        state.writeError = { code: '23514', message };
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_selection_changed' });
        expect(state.calls).toHaveLength(1);
    });

    it('OPS-1711-83: returns the committed file after a lost write response and a retry replays it without a second write', async () => {
        state.commitThenLoseResponse = true;
        const first = await run();
        expect(first).toMatchObject({ fileId: state.calls[0].args.p_file_id, replayed: true });
        state.commitThenLoseResponse = false;
        await expect(run()).resolves.toMatchObject({ fileId: first.fileId, replayed: true, sha256: first.sha256 });
        expect(state.calls).toHaveLength(1);
    });

    it('OPS-1811-22: a saved file receipt is returned without entering the period lock', async () => {
        const receipt = await run();
        expect(receipt).toMatchObject({ fileId: state.calls[0].args.p_file_id, replayed: false });
        const { lockBillingPeriodForInvoiceExport } = await import('@/lib/billing/invoiceReadiness');
        expect(lockBillingPeriodForInvoiceExport).not.toHaveBeenCalled();
    });

    it('preserves the named recoverable archive lock for a retry', async () => {
        state.writeError = { code: '55P03', message: 'invoice_file_finance_lock_busy' };
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_finance_lock_busy' });
        expect(state.calls).toHaveLength(1);
    });

    it('names a known refusal whatever database code it comes with', async () => {
        state.writeError = { code: '23514', message: 'invoice_file_finance_lock_busy' };
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_finance_lock_busy', message: expect.stringContaining('Ingenting sparades') });
        expect(state.calls).toHaveLength(1);
    });

    it.each([
        { code: '40001', message: 'billing_finalized_supply_basis_changed' },
        { code: '23514', message: 'unexpected_file_constraint' },
        { code: '55P03', message: 'unexpected_file_lock' },
    ])('preserves unexpected archive error $code and $message', async (error) => {
        state.writeError = error;
        await expect(run()).rejects.toThrow(error.message);
        expect(state.calls).toHaveLength(1);
    });

    it('refuses a new export without its identified frozen intent before reading or writing', async () => {
        await expect(createInvoiceFile({ companyId: 'company-A', billingMonth: '2026-11', actorUserId: approverId }))
            .rejects.toMatchObject({ code: 'invoice_file_intent_invalid' });
        expect(state.calls).toEqual([]);
    });
    it.each(['street', 'postal_code', 'city'])('refuses approved snapshot missing %s before file RPC', async (field) => {
        legacy().invoice_address_snapshot[field] = '  ';
        await expect(run()).rejects.toMatchObject({ code: 'invoice_distribution_missing' });
        expect(state.calls).toEqual([]);
        expect(state.updates).toEqual([]);
    });
    it('refuses absent frozen address and never backfills live customer/site email or postal data', async () => {
        legacy().invoice_address_snapshot = {
            recipient: 'Frozen recipient'
        };
        await expect(run()).rejects.toMatchObject({ code: 'invoice_distribution_missing' });
        expect(state.calls).toEqual([]);
    });
    it('persists the approved frozen address despite changed live customer and site addresses', async () => {
        const before = structuredClone(legacy().invoice_address_snapshot);
        const result = await run();
        expect(result.rowCount).toBe(1);
        expect(state.calls).toHaveLength(1);
        expect(state.calls[0].args).toMatchObject({
            p_company_id: 'company-A',
            p_environment: 'test'
        });
        expect(state.calls[0].args.p_rows[0]).toMatchObject({
            invoice_export_item_id: itemId,
            invoice_number: null,
            invoice_reference: 'invoice-stable-reference',
            reference: 'Frozen contact reference',
            recipient: 'Frozen recipient',
            email: null,
            street: 'Frozen approved street',
            postal_code: '12345',
            city: 'Frozen approved city'
        });
        expect(legacy().invoice_address_snapshot).toEqual(before);
    });
    function setApprovedCustomerIdentity(number: string | null) {
        const entry = state.tables.invoice_export_items[0].metadata as { approval: FixtureRow };
        entry.approval.customer_identity = { version: 1, customer_id: 'customer-A', name: 'Approved customer', number };
        Object.assign(state.tables.customer_invoices[0], {
            customer_id: 'customer-A',
            metadata: structuredClone(entry)
        });
    }

    // finding: OPS-1811B-05 (namn/kundnummer frysta vid godkännande; identitetsnummer ej i snapshot)
    it.each(['A-27', null])('uses the approved customer identity with number %s after a profile change', async (number) => {
        setApprovedCustomerIdentity(number);
        Object.assign(state.tables.customers[0], { name: 'New customer name', customer_number: 'NEW-27' });
        await run();
        expect(state.calls[0].args.p_rows[0]).toMatchObject({
            customer_name: 'Approved customer', customer_number: number
        });
    });

    it('rejects a different customer snapshot in the invoice mirror before file creation', async () => {
        setApprovedCustomerIdentity('A-27');
        const metadata = state.tables.customer_invoices[0].metadata as { approval: FixtureRow };
        metadata.approval.customer_identity = {
            version: 1, customer_id: 'customer-A', name: 'Different customer name', number: 'A-27'
        };
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_selection_changed' });
        expect(state.calls).toEqual([]);
    });

    it('archives the frozen paper choice and foreign country without either stored email', async () => {
        state.tables.customer_invoices[0].calculation_snapshot = { invoice_delivery_method: 'paper' };
        legacy().invoice_email = 'legacy@example.invalid';
        legacy().invoice_address_snapshot.email = 'approved@example.invalid';
        legacy().invoice_address_snapshot.country = 'NO';
        const result = await run();
        expect(result.rowCount).toBe(1);
        const { p_rows, p_artifacts } = state.calls[0].args;
        expect(p_rows[0]).toMatchObject({ delivery_method: 'paper', email: null, country: 'NO' });
        const jsonArtifact = p_artifacts.find(artifact => artifact.format === 'json');
        const archive = JSON.parse(Buffer.from(jsonArtifact!.bodyBase64, 'base64').toString('utf8'));
        expect(archive.invoices[0]).toMatchObject({ delivery_method: 'paper', email: null, country: 'NO' });
        expect(legacy().invoice_address_snapshot.email).toBe('approved@example.invalid');
    });
    it.each(['street', 'postal_code', 'city', 'country'])('refuses explicit paper missing frozen %s even with confirmed email', async (field) => {
        state.tables.customer_invoices[0].calculation_snapshot = { invoice_delivery_method: 'paper' };
        legacy().invoice_address_snapshot.email = 'approved@example.invalid';
        legacy().invoice_address_snapshot[field] = '';
        await expect(run()).rejects.toMatchObject({ code: 'invoice_distribution_paper_address_missing' });
        expect(state.calls).toEqual([]);
    });
    it('refuses explicit email without its frozen email despite a complete postal address', async () => {
        state.tables.customer_invoices[0].calculation_snapshot = { invoice_delivery_method: 'email' };
        legacy().invoice_email = 'retained-invoice@example.invalid';
        await expect(run()).rejects.toMatchObject({ code: 'invoice_distribution_email_missing' });
        expect(state.calls).toEqual([]);
    });
    it('permits confirmed frozen email-only delivery without inventing a postal requirement', async () => {
        state.tables.customer_invoices[0].calculation_snapshot = { invoice_delivery_method: 'email' };
        legacy().invoice_address_snapshot = {
            recipient: 'Frozen recipient',
            email: 'approved@example.invalid'
        };
        await run();
        expect(state.calls[0].args.p_rows[0]).toMatchObject({
            delivery_method: 'email',
            email: 'approved@example.invalid',
            street: null,
            postal_code: null,
            city: null
        });
    });
    // OPS-1811B-04: a non-empty but malformed frozen address must not pass the presence check.
    it.each(['not-an-email', 'a b@example.invalid', 'kund@', 'kund@example'])('refuses explicit email delivery with malformed frozen email %s', async (email) => {
        state.tables.customer_invoices[0].calculation_snapshot = { invoice_delivery_method: 'email' };
        legacy().invoice_address_snapshot.email = email;
        await expect(run()).rejects.toMatchObject({ code: 'invoice_distribution_email_invalid' });
        expect(state.calls).toEqual([]);
    });
    it('refuses a malformed fallback email on a historical draft without a delivery choice', async () => {
        legacy().invoice_address_snapshot.email = 'ogiltig adress';
        await expect(run()).rejects.toMatchObject({ code: 'invoice_distribution_email_invalid' });
        expect(state.calls).toEqual([]);
    });
});

// finding: OPS-1711-71, OPS-1811B-05, DELIVERY01.05
describe('approval snapshot freezes every file field read after approval', () => {
    async function approveWithSnapshot() {
        const { buildInvoiceApprovalSnapshot, invoiceApprovalSnapshotSha256 } = await import('@/lib/billing/invoiceApprovalSnapshot');
        Object.assign(state.tables.customers[0], {
            name: 'Approved customer', customer_number: 'A-27', personal_number: '19900101-1234', customer_type: 'private'
        });
        Object.assign(state.tables.customer_sites[0], { facility_id: 'FAC-APPROVED', street: 'Approved site street', postal_code: '11111', city: 'Approved site city' });
        Object.assign(state.tables.metering_points[0], { metering_point_id: '735999000000000001', grid_owner_name: 'Approved grid owner' });
        Object.assign(state.tables.customer_contracts[0], { contract_name: 'Approved contract', contract_number: 'K-1', contract_type: 'fixed', actual_start_date: '2026-01-15', binding_months: 12 });
        const snapshot = buildInvoiceApprovalSnapshot({
            customer: state.tables.customers[0],
            site: state.tables.customer_sites[0],
            meteringPoint: state.tables.metering_points[0],
            contract: state.tables.customer_contracts[0],
            distribution: state.tables.billing_export_run_items[0],
            paymentTerms: { payment_days: 30, basis: 'file_default' },
        });
        const approval = {
            status: 'approved', approved_by: approverId, approved_at: approvedAt, review_hash: reviewHash,
            customer_identity: { version: 1, customer_id: 'customer-A', name: 'Approved customer', number: 'A-27' },
            invoice_snapshot: snapshot, invoice_snapshot_sha256: invoiceApprovalSnapshotSha256(snapshot)
        };
        state.tables.invoice_export_items[0].metadata = { approval };
        Object.assign(state.tables.customer_invoices[0], { customer_id: 'customer-A', metadata: { approval: structuredClone(approval) } });
        return snapshot;
    }
    function changeEveryLiveSource() {
        Object.assign(state.tables.customers[0], { name: 'Live name', customer_number: 'LIVE-1', personal_number: '20000101-9999', customer_type: 'business', org_number: '556000-0000' });
        Object.assign(state.tables.customer_sites[0], { facility_id: 'FAC-LIVE', street: 'Live site street', postal_code: '99999', city: 'Live site city' });
        Object.assign(state.tables.metering_points[0], { metering_point_id: '735999000000000999', grid_owner_name: 'Live grid owner' });
        Object.assign(state.tables.customer_contracts[0], { contract_name: 'Live contract', contract_number: 'K-LIVE', binding_months: 36 });
        Object.assign(legacy(), { invoice_recipient: 'Live recipient', invoice_reference: 'Live reference' });
        legacy().invoice_address_snapshot = { recipient: 'Live recipient', street: 'Live billing street', postal_code: '77777', city: 'Live city', country: 'SE' };
    }

    it('writes the approved identity number, recipient, addresses, facility, contract and payment term after live changes', async () => {
        await approveWithSnapshot();
        changeEveryLiveSource();
        state.queries = [];
        await run();
        const row = state.calls[0].args.p_rows[0];
        expect(row).toMatchObject({
            customer_name: 'Approved customer', customer_number: 'A-27', customer_type: 'private', identity_number: '19900101-1234',
            recipient: 'Frozen recipient', reference: 'Frozen contact reference',
            street: 'Frozen approved street', postal_code: '12345', city: 'Frozen approved city',
            invoice_date: '2026-11-01', due_date: '2026-12-28', // private: 30 days, then no earlier than the 28th
        });
        expect(row.electricity?.facilities[0]).toMatchObject({
            facility_id: 'FAC-APPROVED', metering_point_id: '735999000000000001', site_street: 'Approved site street',
            site_postal_code: '11111', site_city: 'Approved site city', grid_owner: 'Approved grid owner',
        });
        expect(row.electricity?.contract).toMatchObject({ name: 'Approved contract', number: 'K-1', start_date: '2026-01-15', binding_months: 12 });
        expect(state.queries.filter(query => ['customer_sites', 'metering_points', 'customer_contracts', 'billing_export_run_items'].includes(query.table))).toEqual([]);
    });

    it.each([
        ['valid', { binding_months: null, binding_end_date: null, binding_months_remaining: null, auto_renew: null }],
        ['invalid', { binding_months: 12, binding_end_date: '2027-01-15', auto_renew: true }],
    ])('a withdrawal decided as %s after the approval decides whether the terms are stated', async (decision, terms) => {
        state.tables.customer_contracts[0].auto_renew_enabled = true;
        state.tables.billing_underlays[0].customer_contract_id = 'contract-A';
        await approveWithSnapshot();
        const withdrawal = { company_id: 'company-A', customer_contract_id: 'contract-A', case_type: 'withdrawal' };
        state.tables.customer_cases = [
            { ...withdrawal, id: 'case-1', created_at: '2026-01-20', metadata: { withdrawalDecision: { decision } } },
            { ...withdrawal, id: 'case-2', company_id: 'company-B', created_at: '2026-01-21', metadata: { withdrawalDecision: { decision: decision === 'valid' ? 'invalid' : 'valid' } } },
        ];
        await run();
        expect(state.calls[0].args.p_rows[0].electricity?.contract).toMatchObject({ name: 'Approved contract', number: 'K-1', ...terms });
    });

    it.each([
        ['a changed snapshot field', (approval: FixtureRow) => { (approval.invoice_snapshot as { customer: FixtureRow }).customer.personal_number = '20000101-9999'; }],
        ['a different hash', (approval: FixtureRow) => { approval.invoice_snapshot_sha256 = 'f'.repeat(64); }],
        ['a missing mirror snapshot', (approval: FixtureRow) => { delete approval.invoice_snapshot; }],
    ])('refuses %s in an approval copy before writing a file', async (_, tamper) => {
        await approveWithSnapshot();
        tamper((state.tables.customer_invoices[0].metadata as { approval: FixtureRow }).approval);
        await expect(run()).rejects.toMatchObject({ code: 'invoice_file_selection_changed' });
        expect(state.calls).toEqual([]);
    });

    // Owner decision 2026-12-03: private customer, at least 20 days and no earlier than the 28th of the due month.
    it.each([[30, '2026-12-28'], [0, '2026-11-28']])('writes the frozen company term of %i days into the file', async (days, dueDate) => {
        const { buildInvoiceApprovalSnapshot, invoiceApprovalSnapshotSha256 } = await import('@/lib/billing/invoiceApprovalSnapshot');
        const snapshot = await approveWithSnapshot();
        const frozen = buildInvoiceApprovalSnapshot({ ...snapshot, meteringPoint: snapshot.metering_point, paymentTerms: { payment_days: days, basis: 'company_settings' } });
        for (const row of [state.tables.invoice_export_items[0], state.tables.customer_invoices[0]]) {
            const approval = (row.metadata as { approval: FixtureRow }).approval;
            Object.assign(approval, { invoice_snapshot: structuredClone(frozen), invoice_snapshot_sha256: invoiceApprovalSnapshotSha256(frozen) });
        }
        await run();
        expect(state.calls[0].args.p_rows[0]).toMatchObject({ invoice_date: '2026-11-01', due_date: dueDate });
    });

    it('reads an older approval without a snapshot as before: saved identity and distribution, live remaining fields', async () => {
        Object.assign(state.tables.customers[0], { personal_number: '19900101-1234' });
        await run();
        expect(state.calls[0].args.p_rows[0]).toMatchObject({ identity_number: '19900101-1234', street: 'Frozen approved street', due_date: '2026-11-28' });
    });
});
