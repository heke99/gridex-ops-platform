from pathlib import Path
import hashlib,subprocess
rev='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
def read(p):
 b=subprocess.check_output(['git','-C','../execution879','show',rev+':'+p])
 return b.decode()
def apply(p,changes=[]):
 src=read(p)
 for old,new in changes:
  assert src.count(old)==1,old
  src=src.replace(old,new)
 (Path('work')/p).write_text(src)
schema=read('supabase/schema.sql')
digest=lambda s:hashlib.sha256(s.encode()).hexdigest()
assert digest(schema)=='483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c'
rpc='public.gridex_get_customer_contract_signature_receipt_v1'
source=schema.split('CREATE FUNCTION '+rpc+'(',1)[1].split('AS $$',1)[1].split('$$;',1)[0]
old="  return jsonb_build_object("
assert source.count(old)==1
new="""  return (case when v_contract.start_date_source='internal_offer_switch'
      and v_contract.signed_at is null then jsonb_build_object(
        'switch_start',jsonb_build_object('source',v_contract.start_date_source,'mode',v_contract.requested_start_mode,
        'direction',v_contract.energy_direction,'day',v_contract.requested_start_date,
        'expected',v_contract.expected_start_at,'calculated',v_contract.calculated_earliest_start_date))
        else '{}'::jsonb end) || jsonb_build_object("""
Path('receipt.sql').write_text("""-- Add one projection to the existing locked receipt, without new grants.
do $switch$
declare
  target regprocedure:='"""+rpc+"""(text)'::regprocedure;
begin
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
   is distinct from '"""+digest(source)+"""' then raise exception 'unreviewed_signature_receipt'; end if;
  execute replace(pg_get_functiondef(target),$old$"""+old+"""$old$,$new$"""+new+"""$new$);
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
   is distinct from '"""+digest(source.replace(old,new))+"""' then raise exception 'signature_receipt_patch_mismatch'; end if;
end
$switch$;
""")
Path('original-read.sql').write_text('CREATE FUNCTION '+rpc+'('+schema.split('CREATE FUNCTION '+rpc+'(',1)[1].split('$$;',1)[0]+'$$;')
apply('lib/customer-contracts/onlineSigning.ts',[
 ('import { confirmOrder,','import { receiptSwitchStart } from "@/lib/customer-contracts/receiptSwitchStart";\nimport { confirmOrder,'),
 ('  order_terms?: OrderTerms;', '  switchStart?: NonNullable<ReturnType<typeof receiptSwitchStart>>;\n  order_terms?: OrderTerms;'),
 ('  return {\n    ...(row.order_terms != null', '  const switchStart = receiptSwitchStart(row);\n  return {\n    ...(switchStart ? { switchStart } : {}),\n    ...(row.order_terms != null'),
 ('  earlyStartVersion?: number | null;', '  switchStartBasis?: string;\n  earlyStartVersion?: number | null;'),
 ('  const confirmed = pending?.order_terms', '''  if (!pending?.signed_at && pending?.switchStart?.basis !== input.switchStartBasis) {
    throw new Error("signature_switch_date_unconfirmed");
  }
  const confirmed = pending?.order_terms''')])
apply('app/sign/contract/[token]/actions.ts',[
 ('import { readPaymentOrder }',"""import { readSwitchStartBasis } from '@/lib/customer-contracts/receiptSwitchStart'
import { readPaymentOrder }"""),
 ('      orderConfirmation: readPaymentOrder(formData),','      switchStartBasis: readSwitchStartBasis(formData),\n      orderConfirmation: readPaymentOrder(formData),')])
apply('app/sign/contract/[token]/page.tsx',[
 ('              <dt className="text-slate-500">Planerad leveransstart</dt>', '''              <dt className="text-slate-500">Planerad leveransstart</dt>
              {receipt.switchStart && (
                <dd className="mt-1">
                  {receipt.switchStart.mode === 'specific_date' ? 'Du har valt ett bestämt datum.' : 'Du har valt snarast möjligt. Datumet är beräknat.'}
                  {' '}Nätägaren bekräftar startdagen. Om valet är fel, kontakta din elhandlare innan du signerar.
                </dd>
              )}'''),
 ('              <input type="hidden" name="token" value={token} />','''              <input type="hidden" name="token" value={token} />
              {receipt.switchStart && <input type="hidden" name="switch_start_basis" value={receipt.switchStart.basis} />}'''),
 ('                  <span>{earlyStart.text}</span>', '''                  <span>{earlyStart.text}{receipt.switchStart && ' Det här valet är frivilligt. Ditt val av startdatum innebär inte i sig att du begär leverans under ångerfristen.'}</span>''')])
for p in ['__tests__/r4456-contract-early-start.test.ts','__tests__/r4456-early-start-request.test.ts']:
 apply(p)
with Path('work/__tests__/r4456-contract-early-start.test.ts').open('a') as f:f.write(Path('add-tests.txt').read_text())
def amend(p,a,b):
 path=Path('work')/p
 s=path.read_text()
 assert s.count(a)==1,a
 path.write_text(s.replace(a,b))
amend('lib/customer-contracts/onlineSigning.ts',"const known = ['signature_link_expired',", "const known = ['signature_switch_date_unconfirmed', 'signature_link_expired',")
amend('app/sign/contract/[token]/actions.ts',"code === PRODUCTION_OFFERS_CLOSED ? 'offer_closed'", "code === 'signature_switch_date_unconfirmed' ? 'review_start' : code === PRODUCTION_OFFERS_CLOSED ? 'offer_closed'")
amend('app/sign/contract/[token]/page.tsx', "            {signError ? (", """            {errorParam === 'review_start' ? (
              <p role="alert" className="mt-4 rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">
                Startvalet kunde inte bekräftas. Kontrollera startdatum och villkor på nytt innan du signerar.
              </p>
            ) : null}
            {signError ? (""")
