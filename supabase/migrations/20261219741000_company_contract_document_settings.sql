-- Plan 20261219 avtalsmallar, step D: three company settings the contract templates print.
--
-- The templates name a web address for withdrawal information (bolag.angerratt_webb), the
-- district court for disputes with business customers (bolag.tingsratt) and the payment
-- method (avtal.betalningssatt, for example "Faktura via bankgiro"). None of them is stored
-- today. They live on public.companies, the company's own settings:
--   * not on tenant_legal_profiles: that table is a generated projection of companies
--     (gridex_rebuild_company_legal_profile), and its whole row is hashed for review and
--     into each new contract's tenant_legal_party_snapshot, so a new column there would
--     change those hashes;
--   * the company columns are read by name by the projection and the contract snapshot
--     trigger, so adding these changes no existing hash.
-- Each is nullable: a company without a value gets null and the template's own rules apply.
-- No writer is added here: the company settings editor RPC
-- (gridex_update_company_and_rebuild_legal_profile) is pinned by the audit19 cleanup and
-- is not changed. authenticated keeps SELECT only on companies; service role writes.
begin;

set local lock_timeout = '5s';

alter table public.companies
  add column if not exists contract_withdrawal_info_url text,
  add column if not exists contract_district_court text,
  add column if not exists contract_payment_method text;

comment on column public.companies.contract_withdrawal_info_url is
  'Contract templates (bolag.angerratt_webb): https address of the company''s information about the right of withdrawal. Null: not set.';
comment on column public.companies.contract_district_court is
  'Contract templates (bolag.tingsratt): the district court of first instance for disputes with business customers, for example "Linköpings tingsrätt". Null: not set.';
comment on column public.companies.contract_payment_method is
  'Contract templates (avtal.betalningssatt): how the customer pays, for example "Faktura via bankgiro". A contract paid by direct debit prints Autogiro instead. Null: not set.';

alter table public.companies drop constraint if exists companies_contract_withdrawal_info_url_check;
alter table public.companies add constraint companies_contract_withdrawal_info_url_check check (
  contract_withdrawal_info_url is null
  or (
    char_length(contract_withdrawal_info_url) between 12 and 500
    and contract_withdrawal_info_url ~ '^https://[^[:space:][:cntrl:]/?#]+\.[^[:space:][:cntrl:]/?#.]+([/?#][^[:space:][:cntrl:]]*)?$'
  )
);

alter table public.companies drop constraint if exists companies_contract_district_court_check;
alter table public.companies add constraint companies_contract_district_court_check check (
  contract_district_court is null
  or (
    char_length(contract_district_court) between 12 and 120
    and contract_district_court = btrim(contract_district_court)
    and contract_district_court !~ '[[:cntrl:]]'
    and contract_district_court ~ '^[^[:space:]].* tingsrätt$'
  )
);

alter table public.companies drop constraint if exists companies_contract_payment_method_check;
alter table public.companies add constraint companies_contract_payment_method_check check (
  contract_payment_method is null
  or (
    char_length(contract_payment_method) between 2 and 120
    and contract_payment_method = btrim(contract_payment_method)
    and contract_payment_method !~ '[[:cntrl:]]'
  )
);

commit;
