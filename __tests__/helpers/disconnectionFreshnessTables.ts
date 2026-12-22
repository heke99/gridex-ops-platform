// Minsta kolumner för efterhandskontrollen av en avbrotts- eller uppsägningsprövning
// (z08hLegalGaps och gridex_complaint_block_gaps_v1): fakturor, kundärenden, ärendehändelser och
// ärendenas revisionsrader som ändrats efter prövningen. Kolumnnamnen följer schema.sql.
// Körs efter att harnessen skapat audit_logs.
export const DISCONNECTION_FRESHNESS_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS public.invoice_export_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
    customer_id uuid, customer_contract_id uuid, status text NOT NULL DEFAULT 'sent', provider_status text,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
  CREATE TABLE IF NOT EXISTS public.customer_invoices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
    customer_id uuid, customer_contract_id uuid, contract_id uuid, status text NOT NULL DEFAULT 'issued',
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
  CREATE TABLE IF NOT EXISTS public.customer_cases (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
    customer_id uuid NOT NULL, case_type text NOT NULL DEFAULT 'other', title text NOT NULL DEFAULT 'Ärende',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
  CREATE TABLE IF NOT EXISTS public.customer_case_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
    customer_case_id uuid NOT NULL, customer_id uuid NOT NULL, event_type text NOT NULL DEFAULT 'note', message text NOT NULL DEFAULT 'x',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp());
  ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp();
`
