from pathlib import Path
from hashlib import sha256
import difflib
def sha(x): return sha256(x.encode()).hexdigest()
def replace(x,a,b):
 assert x.count(a)==1,(x.count(a),a)
 return x.replace(a,b)
patch=''
def build(name,digest,edits,tail=''):
 global patch
 source=Path('../sign1054/work')/name
 s=orig=source.read_text()
 assert sha(s)==digest
 for a,b in edits:s=replace(s,a,b)
 s+=tail
 dest=Path('work')/name
 dest.parent.mkdir(parents=True,exist_ok=True)
 dest.write_text(s)
 print(sha(s),name)
 patch+=''.join(difflib.unified_diff(orig.splitlines(True),s.splitlines(True),'a/'+name,'b/'+name))
build('lib/customer-contracts/receiptSwitchStart.ts','6e6307f0a8691c1cff60360070a38b76add227b2e61a411d8f9337f3d3b035a9',[
 ('day: string; basis: string','day: string; basis: string; review: string'),
 ('  const mode = s.mode',"""  // The SQL digest also covers the exact documents, order, version IDs and source.
  const review = s.review
  if (typeof review !== 'string' || !/^[0-9a-f]{64}$/.test(review)) return fail()
  const mode = s.mode"""),
 ("'offer-switch-day/1',...scope,","'offer-switch-day/2',...scope,review,"),
 ('return {mode,day,basis}','return {mode,day,basis,review}')])
build('lib/customer-contracts/onlineSigning.ts','97f33b389c241fa048c1a4386555f7e8dd40a9e0f719c11f5561c9bc268e2d92',[
 ('import { requireSignatureContact }',"""import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate';
import { requireSignatureContact }"""),
 ('  const confirmed = pending?.order_terms ?',"""  if (pending.switchStart && calculateEarliestSwitchStartDate({
    requestType: 'switch', requestedStartDate: pending.switchStart.day,
  }).effectiveStartDate !== pending.switchStart.day) {
    throw new Error("signature_switch_date_unconfirmed");
  }
  const confirmed = pending?.order_terms ?"""),
 ('  const { data, error } = confirmed\n',"""  // An internal offer always takes v4. The server contributes the exact reviewed
  // source only after the submitted display digest matched this receipt.
  const order = pending.switchStart ? {
    ...confirmed, switch_review: { review: pending.switchStart.review, early_version: earlyStart?.version ?? null },
  } : confirmed;
  const { data, error } = order
"""),
 ('p_order_confirmation: confirmed,','p_order_confirmation: order,')])
build('__tests__/r4456-contract-early-start.test.ts','506ce358fbf204ca761c892834be80f5604ce501809e9d1ada5bbc8b4659e5d9',[
 ("  rpc(name: string) {","  rpc(name: string, args: Record<string, unknown>) {"),
 ("    throw new Error('unexpected port')","""    if (name === 'gridex_finalize_customer_contract_signature_v4') return io.finalize(args)
    throw new Error('unexpected port')"""),
 ("  switch_start:{source:'internal_offer_switch'","  switch_start:{review:'f'.repeat(64),source:'internal_offer_switch'")],
 Path('tests.inc').read_text())
Path('app.patch').write_text(patch)
