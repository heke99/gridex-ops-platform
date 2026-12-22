-- Avtal som registreras med ett uppladdat undertecknat dokument fick prisbilagan (contract_price_snapshot_id)
-- men inte dess kontrollsumma (snapshot_hash). Kravet customer_contracts_billing_identity_check stoppade därför
-- övergången till aktiv leverans på startdagen. Summan hämtas ur avtalets egen prisbilaga när den saknas;
-- ett redan sparat värde ändras aldrig.
begin;
set local lock_timeout = '5s';

create function public.gridex_customer_contract_price_hash_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if nullif(new.snapshot_hash, '') is null and new.contract_price_snapshot_id is not null and new.signed_at is not null then
    new.snapshot_hash := (select nullif(s.snapshot_hash, '') from public.contract_price_snapshots s
                           where s.id = new.contract_price_snapshot_id and s.company_id = new.company_id and s.contract_id = new.id);
  end if;
  return new;
end $$;
revoke all on function public.gridex_customer_contract_price_hash_v1() from public, anon, authenticated, service_role;
create trigger aa_customer_contracts_price_hash before insert or update on public.customer_contracts
  for each row execute function public.gridex_customer_contract_price_hash_v1();
commit;
