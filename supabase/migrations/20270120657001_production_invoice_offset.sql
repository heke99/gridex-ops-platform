-- PB.07 / NY.65 / PF.15. The contract between the electricity invoice and production compensation.
-- The electricity amounts and their VAT are never changed. The offset is a separate layer after VAT.
-- This file creates no plan, no document, no invoice and no payout.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Company choice, one new row per change. No row means: deduct on the invoice, keep the surplus for the next one.
CREATE TABLE gridex_production_settings.settlement_settings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sequence_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 company_id uuid NOT NULL REFERENCES public.companies(id),
 valid_from date NOT NULL CHECK (isfinite(valid_from)),
 mode text NOT NULL DEFAULT 'deduct' CHECK (mode IN ('deduct','pay_out')),
 surplus text NOT NULL DEFAULT 'next_invoice' CHECK (surplus IN ('next_invoice','pay_out')),
 minimum_payout_ore bigint CHECK (minimum_payout_ore >= 0),
 payout_day smallint CHECK (payout_day BETWEEN 1 AND 28),
 account_verification text CHECK (btrim(account_verification) <> ''),
 invoice_heading text CHECK (btrim(invoice_heading) <> '' AND char_length(invoice_heading) <= 60),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- A payout needs the company's own amount, day and account check. The system never invents them.
 CONSTRAINT settlement_settings_payout_complete CHECK ((mode = 'deduct' AND surplus = 'next_invoice')
  OR (minimum_payout_ore IS NOT NULL AND payout_day IS NOT NULL AND account_verification IS NOT NULL))
);
CREATE INDEX settlement_settings_company_idx ON gridex_production_settings.settlement_settings (company_id, valid_from DESC, sequence_number DESC);

-- A payout is a list row for the company. The system has no bank connection and never moves money.
CREATE TABLE gridex_production_settings.production_payouts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 customer_id uuid NOT NULL,
 amount_ore bigint NOT NULL CHECK (amount_ore > 0),
 reason text NOT NULL CHECK (reason IN ('surplus','final','manual')),
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','confirmed','failed','cancelled')),
 due_on date,
 account_last_digits text CHECK (account_last_digits ~ '^[0-9]{2,4}$'),
 proposed_by uuid NOT NULL,
 proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 approved_by uuid,
 approved_at timestamptz,
 completed_by uuid,
 completed_at timestamptz,
 reference text CHECK (btrim(reference) <> ''),
 FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id),
 UNIQUE (company_id, customer_id, id),
 CONSTRAINT production_payouts_approver CHECK ((approved_by IS NULL) = (approved_at IS NULL)
  AND (status NOT IN ('approved','confirmed','failed') OR (approved_by IS NOT NULL AND account_last_digits IS NOT NULL))),
 CONSTRAINT production_payouts_completed CHECK ((completed_by IS NULL) = (completed_at IS NULL)
  AND (completed_by IS NOT NULL) = (status IN ('confirmed','failed','cancelled')))
);
CREATE UNIQUE INDEX production_payouts_one_open ON gridex_production_settings.production_payouts (company_id, customer_id) WHERE status = 'proposed';

-- One row per invoice. Open until the invoice is approved, then frozen.
CREATE TABLE gridex_production_settings.invoice_offsets (
 company_id uuid NOT NULL REFERENCES public.companies(id),
 invoice_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 billing_month text NOT NULL CHECK (billing_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 mode text NOT NULL CHECK (mode IN ('deduct','pay_out')),
 electricity_ore bigint NOT NULL CHECK (electricity_ore >= 0),
 production_ore bigint NOT NULL,
 fee_ore bigint NOT NULL,
 carry_in_ore bigint NOT NULL,
 applied_ore bigint NOT NULL,
 carry_out_ore bigint NOT NULL CHECK (carry_out_ore >= 0),
 amount_to_pay_ore bigint NOT NULL CHECK (amount_to_pay_ore >= 0),
 statement_ids uuid[] NOT NULL,
 section jsonb NOT NULL CHECK (jsonb_typeof(section) = 'object'),
 notices jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(notices) = 'array'),
 sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
 planned_by uuid NOT NULL,
 planned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 frozen_by uuid,
 frozen_at timestamptz,
 reversed_by uuid,
 reversed_at timestamptz,
 reversal_reason text CHECK (btrim(reversal_reason) <> ''),
 PRIMARY KEY (company_id, invoice_id),
 FOREIGN KEY (company_id, invoice_id) REFERENCES public.customer_invoices(company_id, id),
 FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id),
 -- Electricity + fee - production - earlier balance + kept balance = amount to pay.
 CONSTRAINT invoice_offsets_sum CHECK (amount_to_pay_ore = electricity_ore - applied_ore
  AND applied_ore + carry_out_ore = production_ore - fee_ore + carry_in_ore),
 CONSTRAINT invoice_offsets_surplus CHECK (mode = 'pay_out' OR carry_out_ore = 0 OR amount_to_pay_ore = 0),
 CONSTRAINT invoice_offsets_frozen CHECK ((frozen_by IS NULL) = (frozen_at IS NULL)),
 CONSTRAINT invoice_offsets_reversed CHECK ((reversed_by IS NULL) = (reversed_at IS NULL)
  AND (reversed_at IS NULL) = (reversal_reason IS NULL) AND (reversed_at IS NULL OR frozen_at IS NOT NULL))
);
-- Only one open plan per customer, so two drafts can never promise the same money.
CREATE UNIQUE INDEX invoice_offsets_one_open ON gridex_production_settings.invoice_offsets (company_id, customer_id) WHERE frozen_at IS NULL;

-- What the company owes the customer. Rows are only added; the balance is the sum.
CREATE TABLE gridex_production_settings.credit_ledger (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sequence_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 company_id uuid NOT NULL REFERENCES public.companies(id),
 customer_id uuid NOT NULL,
 kind text NOT NULL,
 amount_ore bigint NOT NULL,
 statement_id uuid,
 invoice_id uuid,
 payout_id uuid,
 reason text CHECK (btrim(reason) <> ''),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id),
 FOREIGN KEY (company_id, invoice_id) REFERENCES gridex_production_settings.invoice_offsets(company_id, invoice_id),
 FOREIGN KEY (company_id, customer_id, payout_id) REFERENCES gridex_production_settings.production_payouts(company_id, customer_id, id),
 CONSTRAINT credit_ledger_kind CHECK (CASE kind
  -- The document, when there is one, is found through the statement. It can be issued later without a second booking.
  WHEN 'credited' THEN statement_id IS NOT NULL AND payout_id IS NULL
  WHEN 'fee' THEN statement_id IS NOT NULL AND payout_id IS NULL AND amount_ore <> 0
  WHEN 'applied' THEN invoice_id IS NOT NULL AND statement_id IS NULL AND payout_id IS NULL AND amount_ore <> 0
  WHEN 'reversed' THEN invoice_id IS NOT NULL AND statement_id IS NULL AND payout_id IS NULL AND amount_ore <> 0 AND reason IS NOT NULL
  WHEN 'payout_approved' THEN payout_id IS NOT NULL AND statement_id IS NULL AND invoice_id IS NULL AND amount_ore < 0
  WHEN 'payout_confirmed' THEN payout_id IS NOT NULL AND statement_id IS NULL AND invoice_id IS NULL AND amount_ore = 0
  WHEN 'payout_failed' THEN payout_id IS NOT NULL AND statement_id IS NULL AND invoice_id IS NULL AND amount_ore > 0
  WHEN 'opening' THEN statement_id IS NULL AND invoice_id IS NULL AND payout_id IS NULL AND amount_ore <> 0 AND reason IS NOT NULL
  WHEN 'correction' THEN statement_id IS NULL AND payout_id IS NULL AND amount_ore <> 0 AND reason IS NOT NULL
  ELSE false END)
);
ALTER TABLE gridex_production_settings.compensation_statements
 ADD CONSTRAINT compensation_statements_customer_key UNIQUE (company_id, customer_id, id);
ALTER TABLE gridex_production_settings.credit_ledger
 ADD CONSTRAINT credit_ledger_statement_fkey FOREIGN KEY (company_id, customer_id, statement_id)
 REFERENCES gridex_production_settings.compensation_statements(company_id, customer_id, id);
-- A repeated run can never book the same thing twice.
CREATE UNIQUE INDEX credit_ledger_statement_once ON gridex_production_settings.credit_ledger (company_id, statement_id, kind) WHERE statement_id IS NOT NULL;
CREATE UNIQUE INDEX credit_ledger_invoice_once ON gridex_production_settings.credit_ledger (company_id, invoice_id, kind) WHERE kind IN ('applied','reversed');
CREATE UNIQUE INDEX credit_ledger_payout_once ON gridex_production_settings.credit_ledger (company_id, payout_id, kind) WHERE payout_id IS NOT NULL;
CREATE UNIQUE INDEX credit_ledger_opening_once ON gridex_production_settings.credit_ledger (company_id, customer_id) WHERE kind = 'opening';
CREATE INDEX credit_ledger_customer_idx ON gridex_production_settings.credit_ledger (company_id, customer_id, sequence_number);

-- An invoice row in the ledger must belong to the customer of that invoice.
CREATE FUNCTION gridex_production_settings.credit_ledger_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o
   WHERE o.company_id = NEW.company_id AND o.invoice_id = NEW.invoice_id AND o.customer_id = NEW.customer_id) THEN
  RAISE EXCEPTION 'production_ledger_scope_invalid' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER credit_ledger_scope BEFORE INSERT ON gridex_production_settings.credit_ledger
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.credit_ledger_guard_v1();

-- An open plan can be replaced or removed. A frozen one can only be marked as reversed, once.
CREATE FUNCTION gridex_production_settings.invoice_offset_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE marks CONSTANT text[] := ARRAY['reversed_by','reversed_at','reversal_reason'];
BEGIN
 IF TG_OP = 'DELETE' THEN
  IF OLD.frozen_at IS NOT NULL THEN RAISE EXCEPTION 'production_offset_frozen' USING ERRCODE = '55000'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP = 'UPDATE' THEN
  IF (NEW.company_id, NEW.invoice_id, NEW.customer_id) IS DISTINCT FROM (OLD.company_id, OLD.invoice_id, OLD.customer_id)
   OR (OLD.frozen_at IS NOT NULL AND (OLD.reversed_at IS NOT NULL OR (to_jsonb(NEW) - marks) IS DISTINCT FROM (to_jsonb(OLD) - marks)))
  THEN RAISE EXCEPTION 'production_offset_frozen' USING ERRCODE = '55000'; END IF;
 END IF;
 IF NOT EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = NEW.company_id AND i.id = NEW.invoice_id AND i.customer_id = NEW.customer_id) THEN
  RAISE EXCEPTION 'production_offset_scope_invalid' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER invoice_offsets_guard BEFORE INSERT OR UPDATE OR DELETE ON gridex_production_settings.invoice_offsets
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.invoice_offset_guard_v1();

CREATE FUNCTION gridex_production_settings.production_payout_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'production_payout_transition_invalid' USING ERRCODE = '55000'; END IF;
 IF (NEW.id, NEW.company_id, NEW.customer_id, NEW.amount_ore, NEW.reason, NEW.proposed_by, NEW.proposed_at)
   IS DISTINCT FROM (OLD.id, OLD.company_id, OLD.customer_id, OLD.amount_ore, OLD.reason, OLD.proposed_by, OLD.proposed_at)
  OR (OLD.approved_at IS NOT NULL AND (NEW.approved_by, NEW.approved_at, NEW.account_last_digits)
   IS DISTINCT FROM (OLD.approved_by, OLD.approved_at, OLD.account_last_digits))
  OR NOT ((NEW.status = OLD.status AND OLD.status IN ('proposed','approved'))
   OR (OLD.status, NEW.status) IN (('proposed','approved'),('proposed','cancelled'),('approved','confirmed'),('approved','failed')))
 THEN RAISE EXCEPTION 'production_payout_transition_invalid' USING ERRCODE = '55000'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_payouts_guard BEFORE UPDATE OR DELETE ON gridex_production_settings.production_payouts
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.production_payout_guard_v1();

CREATE TRIGGER settlement_settings_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.settlement_settings
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER settlement_settings_no_truncate BEFORE TRUNCATE ON gridex_production_settings.settlement_settings
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER credit_ledger_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.credit_ledger
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER credit_ledger_no_truncate BEFORE TRUNCATE ON gridex_production_settings.credit_ledger
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER invoice_offsets_no_truncate BEFORE TRUNCATE ON gridex_production_settings.invoice_offsets
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER production_payouts_no_truncate BEFORE TRUNCATE ON gridex_production_settings.production_payouts
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();

ALTER TABLE gridex_production_settings.settlement_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.settlement_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.production_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.production_payouts FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.invoice_offsets ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.invoice_offsets FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.credit_ledger FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.settlement_settings, gridex_production_settings.production_payouts,
 gridex_production_settings.invoice_offsets, gridex_production_settings.credit_ledger FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('gridex_production_settings.settlement_settings', 'tenant', 'How the company settles production compensation. company_id NOT NULL, rows are only added.', NULL, 'migration:20270120657001'),
 ('gridex_production_settings.production_payouts', 'tenant', 'Payout proposals per company and customer, approved by a named person. No bank connection.', NULL, 'migration:20270120657001'),
 ('gridex_production_settings.invoice_offsets', 'tenant', 'Production offset of one electricity invoice, scoped to company, customer and invoice.', NULL, 'migration:20270120657001'),
 ('gridex_production_settings.credit_ledger', 'tenant', 'Production balance per company and customer. Rows are only added.', NULL, 'migration:20270120657001')
ON CONFLICT (table_name) DO NOTHING;

-- NULL means that the amount to pay is amount_inc_vat, as for every invoice without production.
ALTER TABLE public.customer_invoices ADD COLUMN amount_to_pay numeric(14,2);
COMMENT ON COLUMN public.customer_invoices.amount_to_pay IS
 'Amount to pay after the production offset. NULL: same as amount_inc_vat. Must equal the invoice offset.';
CREATE FUNCTION gridex_production_settings.invoice_amount_to_pay_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE o gridex_production_settings.invoice_offsets;
BEGIN
 SELECT * INTO o FROM gridex_production_settings.invoice_offsets x WHERE x.company_id = NEW.company_id AND x.invoice_id = NEW.id;
 IF NEW.amount_to_pay IS NULL THEN
  IF o.invoice_id IS NOT NULL THEN RAISE EXCEPTION 'production_offset_amount_mismatch' USING ERRCODE = '23514'; END IF;
 ELSIF o.invoice_id IS NULL OR o.customer_id IS DISTINCT FROM NEW.customer_id
  OR NEW.amount_to_pay * 100 IS DISTINCT FROM o.amount_to_pay_ore::numeric
  OR NEW.amount_inc_vat * 100 IS DISTINCT FROM o.electricity_ore::numeric THEN
  RAISE EXCEPTION 'production_offset_amount_mismatch' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_amount_to_pay_insert BEFORE INSERT ON public.customer_invoices
 FOR EACH ROW WHEN (NEW.amount_to_pay IS NOT NULL) EXECUTE FUNCTION gridex_production_settings.invoice_amount_to_pay_guard_v1();
CREATE TRIGGER production_amount_to_pay_update BEFORE UPDATE ON public.customer_invoices
 FOR EACH ROW WHEN (OLD.amount_to_pay IS DISTINCT FROM NEW.amount_to_pay
  OR (NEW.amount_to_pay IS NOT NULL AND (OLD.amount_inc_vat, OLD.customer_id, OLD.company_id, OLD.id)
   IS DISTINCT FROM (NEW.amount_inc_vat, NEW.customer_id, NEW.company_id, NEW.id)))
 EXECUTE FUNCTION gridex_production_settings.invoice_amount_to_pay_guard_v1();

CREATE FUNCTION gridex_production_settings.settlement_settings_v1(p_company_id uuid, p_day date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT coalesce((SELECT jsonb_build_object('id', s.id, 'validFrom', s.valid_from, 'mode', s.mode, 'surplus', s.surplus,
   'minimumPayoutOre', s.minimum_payout_ore::text, 'payoutDay', s.payout_day, 'accountVerification', s.account_verification,
   'invoiceHeading', s.invoice_heading)
  FROM gridex_production_settings.settlement_settings s WHERE s.company_id = p_company_id AND s.valid_from <= p_day
  ORDER BY s.valid_from DESC, s.sequence_number DESC LIMIT 1),
  jsonb_build_object('id', NULL, 'validFrom', NULL, 'mode', 'deduct', 'surplus', 'next_invoice', 'minimumPayoutOre', NULL,
   'payoutDay', NULL, 'accountVerification', NULL, 'invoiceHeading', NULL))
$$;

CREATE FUNCTION gridex_production_settings.credit_balance_v1(p_company_id uuid, p_customer_id uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT coalesce(sum(l.amount_ore), 0)::bigint FROM gridex_production_settings.credit_ledger l
 WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id
$$;

-- The one place that decides how a finished amount reaches the customer.
-- self_billing: accepted terms, the self-billing document is part of the electricity invoice and is created on approval.
-- deduction_only: an exempt private customer without accepted terms gets the deduction, recorded but without a document.
-- Otherwise the amount waits, and the text says what is missing. VAT is never guessed.
CREATE FUNCTION gridex_production_settings.settlement_form_v1(p_company_id uuid, p_customer_id uuid, p_statement_id uuid, p_day date) RETURNS text
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT CASE
  WHEN a.choice = 'accepted' THEN 'self_billing'
  -- A private customer never sends an invoice. Without accepted terms they get only the deduction.
  WHEN a.choice = 'own_invoice' AND c.customer_type IS DISTINCT FROM 'private' THEN 'hold_own_invoice'
  WHEN jsonb_typeof(s.result->'lines') IS DISTINCT FROM 'array' OR s.result->'lines' = '[]'::jsonb
   OR EXISTS (SELECT FROM jsonb_array_elements(s.result->'lines') l WHERE l->>'vatStatus' IS DISTINCT FROM 'exempt'
    AND l->>'vatStatus' IS DISTINCT FROM 'taxable') THEN 'hold_vat_status'
  WHEN c.customer_type = 'private' AND NOT s.result->'lines' @> '[{"vatStatus":"taxable"}]' THEN 'deduction_only'
  ELSE 'hold_agreement' END
 FROM public.customers c
 JOIN gridex_production_settings.compensation_statements s ON s.company_id = c.company_id AND s.customer_id = c.id AND s.id = p_statement_id
 LEFT JOIN LATERAL (SELECT x.choice FROM gridex_production_settings.self_billing_agreements x
  WHERE x.company_id = c.company_id AND x.customer_id = c.id AND x.agreed_on <= p_day ORDER BY x.agreed_on DESC, x.seq DESC LIMIT 1) a ON true
 WHERE c.company_id = p_company_id AND c.id = p_customer_id
$$;

CREATE FUNCTION public.ediel_read_production_settlement_settings_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF NOT (coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false)
  OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.read'), false)) THEN
  RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501';
 END IF;
 RETURN gridex_production_settings.settlement_settings_v1(p_company_id, (now() AT TIME ZONE 'Europe/Stockholm')::date);
END $$;

-- Balance per customer. A protected customer is listed only for a person who may open that customer's invoices.
CREATE FUNCTION public.ediel_read_production_balances_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.read') IS NOT TRUE
  OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.read') IS NOT TRUE THEN
  RAISE EXCEPTION 'production_balance_forbidden' USING ERRCODE = '42501';
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('companyId', p_company_id, 'customerId', b.customer_id, 'balanceOre', b.balance::text,
   'lastBookedAt', b.booked_at) ORDER BY b.customer_id), '[]')
  FROM (SELECT l.customer_id, sum(l.amount_ore) AS balance, max(l.created_at) AS booked_at
   FROM gridex_production_settings.credit_ledger l
   WHERE l.company_id = p_company_id AND (p_customer_id IS NULL OR l.customer_id = p_customer_id) GROUP BY l.customer_id) b
  WHERE public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, b.customer_id, 'invoice') IN ('none','allowed'));
END $$;

-- Used only by the server. The caller has already checked that the reader may see these invoices.
CREATE FUNCTION public.gridex_read_invoice_production_offsets_v1(p_company_id uuid, p_invoice_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF p_company_id IS NULL OR p_invoice_ids IS NULL OR cardinality(p_invoice_ids) > 500 THEN
  RAISE EXCEPTION 'production_offset_input_invalid' USING ERRCODE = '22023';
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('companyId', o.company_id, 'invoiceId', o.invoice_id, 'customerId', o.customer_id,
   'billingMonth', o.billing_month, 'mode', o.mode, 'electricityOre', o.electricity_ore::text, 'productionOre', o.production_ore::text,
   'feeOre', o.fee_ore::text, 'carryInOre', o.carry_in_ore::text, 'appliedOre', o.applied_ore::text, 'carryOutOre', o.carry_out_ore::text,
   'amountToPayOre', o.amount_to_pay_ore::text, 'statementIds', to_jsonb(o.statement_ids), 'section', o.section, 'notices', o.notices,
   'sha256', o.sha256, 'frozenAt', o.frozen_at, 'reversedAt', o.reversed_at) ORDER BY o.invoice_id), '[]')
  FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.invoice_id = ANY (p_invoice_ids));
END $$;

REVOKE ALL ON FUNCTION gridex_production_settings.credit_ledger_guard_v1(), gridex_production_settings.invoice_offset_guard_v1(),
 gridex_production_settings.production_payout_guard_v1(), gridex_production_settings.invoice_amount_to_pay_guard_v1(),
 gridex_production_settings.settlement_settings_v1(uuid, date), gridex_production_settings.credit_balance_v1(uuid, uuid),
 gridex_production_settings.settlement_form_v1(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_read_production_settlement_settings_v1(uuid, uuid), public.ediel_read_production_balances_v1(uuid, uuid, uuid),
 public.gridex_read_invoice_production_offsets_v1(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_read_production_settlement_settings_v1(uuid, uuid), public.ediel_read_production_balances_v1(uuid, uuid, uuid),
 public.gridex_read_invoice_production_offsets_v1(uuid, uuid[]) TO service_role;
COMMIT;
