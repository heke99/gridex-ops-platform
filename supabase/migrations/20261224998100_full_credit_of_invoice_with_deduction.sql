-- Kredit av en faktura där tidigare kreditnotor drogs av (granskningsfynd, ändrar taket i 20261224380000 och 20261224890700).
--
-- Exempel: faktura 1 på 1 000 kr är betald och 200 kr krediteras. Faktura 2 på 500 kr får avdraget och kunden betalar
-- 300 kr. Krediteras faktura 2 helt ska kunden ha betalat 800 kr sammanlagt, alltså få tillbaka 500 kr. Taket släppte
-- bara igenom 300 kr, eftersom avdraget på 200 kr är förbrukat på faktura 2 och aldrig öppnas igen: 200 kr saknades, och
-- faktura 2 var bara delvis krediterad i bokföring och moms.
--
-- Nu gäller fakturans hela belopp som tak. Aldrig dubbelt gäller fortfarande: det gamla avdraget ligger kvar som förbrukat
-- på faktura 2, varje kreditnota kan bara avräknas upp till sitt eget belopp, och krediten på en faktura kan aldrig
-- överstiga fakturans belopp.
--
-- Har fakturaleverantören själv krediterat fordran på faktura 2 (300 kr) väntar den delen på personalens granskning som
-- förut (QB22). Resten, avdraget på 200 kr, fanns aldrig i leverantörens fordran och dras därför av på nästa faktura.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function pg_temp.gridex_credited_deduction_patch_v1(p_signature text, p_anchors text[], p_replacements text[]) returns void
language plpgsql as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
begin
  if v_oid is null then
    raise exception 'credited_deduction_credit_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid) into strict v_body, v_definition from pg_catalog.pg_proc p where p.oid = v_oid;
  v_new := v_body;
  for i in 1 .. cardinality(p_anchors) loop
    if (length(v_new) - length(replace(v_new, p_anchors[i], ''))) <> length(p_anchors[i]) then
      raise exception 'credited_deduction_credit_anchor_count:%:%', p_signature, i using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[i], p_replacements[i]);
  end loop;
  if (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'credited_deduction_credit_body_count:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
end;
$patch$;

-- Samlad kredit på en faktura ligger inom fakturans belopp. Funktionen anropas av totalvakten vid commit.
create or replace function gridex_invoice_groups.single_credit_within_amount_to_pay_v1(p_company_id uuid, p_invoice_id uuid)
returns void language plpgsql stable set search_path = pg_catalog, pg_temp as $body$
begin
  if exists (select from public.customer_invoices i
      where (i.company_id, i.id) = (p_company_id, p_invoice_id)
        and i.amount_inc_vat < (select -sum(n.amount_inc_vat) from gridex_invoice_groups.single_credit_notes n
          where (n.company_id, n.original_invoice_id) = (p_company_id, p_invoice_id))) then
    raise exception 'single_invoice_credit_exceeds_remaining' using errcode = '23514';
  end if;
end;
$body$;

-- Ett avdrag på en faktura och en kredit av samma faktura är oberoende av varandra.
drop trigger single_credit_allocations_within_target_credit on gridex_invoice_groups.single_credit_allocations;
drop function gridex_invoice_groups.single_credit_allocation_within_target_credit_v1();

select pg_temp.gridex_credited_deduction_patch_v1('gridex_invoice_groups.single_credit_receipt_v1(gridex_invoice_groups.single_credit_notes,boolean)',
  array['coalesce(i.amount_to_pay_inc_vat, i.amount_inc_vat)'], array['i.amount_inc_vat']);

select pg_temp.gridex_credited_deduction_patch_v1('public.gridex_issue_single_invoice_credit_v1(uuid,uuid,uuid,text,text,jsonb)',
  array[$r$  capped := invoice.amount_to_pay_inc_vat IS NOT NULL;
  credit_cap := coalesce(invoice.amount_to_pay_inc_vat, invoice.amount_inc_vat);
$r$, $r$  -- QB8-3: taket är beloppet att betala när kreditnotor drogs av på fakturan.
$r$],
  array[$r$  capped := false;
  credit_cap := invoice.amount_inc_vat;
$r$, $r$  -- Taket är fakturans hela belopp, även när kreditnotor drogs av på den: avdraget var kundens egna pengar.
$r$]);

select pg_temp.gridex_credited_deduction_patch_v1('public.gridex_issue_group_invoice_credit_v1(uuid,uuid,uuid,text,uuid)',
  array[$r$  cap_left := coalesce(original.amount_to_pay_inc_vat, original.amount_inc_vat);
$r$, $r$  -- The customer gets back what the invoice charged. When earlier credit notes were deducted on it, that is the amount to
  -- pay: rows are taken in order, credited rows first, until it is reached, and the last row is split in its own proportion.
$r$],
  array[$r$  cap_left := original.amount_inc_vat;
$r$, $r$  -- The whole invoice is credited, also when earlier credit notes were deducted on it: they were the customer's own money.
$r$]);

select pg_temp.gridex_credited_deduction_patch_v1('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)',
  array[$r$      n.amount_inc_vat AS note_amount, tg.id AS target_id, tg.payable
$r$, $r$    WHERE (ox.status IN ('sent', 'disputed') OR (ox.status = 'credited' AND EXISTS (
        SELECT FROM gridex_invoice_groups.single_credit_deduction_approvals ap
        WHERE (ap.company_id, ap.credit_note_id) = (p_company, n.id) AND ap.withdrawn_at IS NULL))
$r$, $r$    FROM (SELECT note_id, issued_at, payable, sum(avail) AS net, coalesce(sum(avail) FILTER (WHERE NOT divisible), 0) AS whole
      FROM open_rows GROUP BY note_id, issued_at, payable) x
$r$],
  array[$r$      n.amount_inc_vat AS note_amount, tg.id AS target_id, tg.payable,
      -- Leverantören har krediterat sin fordran och ingen har godkänt avdraget: bara det som ligger utöver fordran
      -- (kreditnotor som drogs av på originalet) räknas. NULL betyder hela kreditnotan.
      CASE WHEN ox.status = 'credited' AND NOT EXISTS (
          SELECT FROM gridex_invoice_groups.single_credit_deduction_approvals ap
          WHERE (ap.company_id, ap.credit_note_id) = (p_company, n.id) AND ap.withdrawn_at IS NULL)
        THEN (SELECT greatest(-sum(c.amount_inc_vat) - claim.amount, 0) - greatest(n.amount_inc_vat - sum(c.amount_inc_vat) - claim.amount, 0)
          FROM gridex_invoice_groups.single_credit_notes c
          CROSS JOIN (SELECT coalesce(o.amount_to_pay_inc_vat, o.amount_inc_vat) AS amount) claim
          WHERE (c.company_id, c.original_invoice_id) = (p_company, o.id) AND (c.issued_at, c.id) <= (n.issued_at, n.id)
          GROUP BY claim.amount) END AS outside_claim
$r$, $r$    WHERE (ox.status IN ('sent', 'disputed', 'credited')
$r$, $r$    FROM (SELECT note_id, issued_at, payable, coalesce(sum(avail) FILTER (WHERE NOT divisible), 0) AS whole,
        -- Det andra fakturor redan tagit av kreditnotan räknas först av från den del som ligger utanför fordran.
        least(sum(avail), outside_claim + note_amount + sum(avail)) AS net
      FROM open_rows GROUP BY note_id, issued_at, payable, note_amount, outside_claim) x
$r$]);

drop function pg_temp.gridex_credited_deduction_patch_v1(text, text[], text[]);

commit;
