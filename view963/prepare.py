from pathlib import Path
import subprocess as sp,difflib
sha='56dbfd6ac2ed448d73e299f69aa54b285b6e6a98'
src='lib/ediel/security/issuerReview.ts'
ui='app/admin/ediel/certificate-trust/platform/IssuerReview.tsx'
def read(p):
 return sp.check_output(['git','-C','../claim888','show',sha+':'+p]).decode()
edits={
src:[
 ('count:number,digest:string}', 'count:number,digest:string,heldCopies?:number}'),
 ("    return {source:'Expisoft AB,", """    const heldCopies='heldCopies' in inventory ? inventory.heldCopies : undefined
    if(heldCopies!==undefined && (typeof heldCopies!=='number' || !Number.isSafeInteger(heldCopies) || heldCopies<0)) return null
    return {source:'Expisoft AB,"""),
 ('count:inventory.count,digest:inventory.digest}', 'count:inventory.count,digest:inventory.digest,heldCopies}'),
 ('count:original.count}:null,','count:original.count,heldCopies:original.heldCopies}:null,')],
ui:[
 ('original?: {source:string,sha256:string,count:number}', 'original?: {source:string,sha256:string,count:number,heldCopies?:number}'),
 ('certifikatkopplingar för nätägare.</p>',"""certifikatkopplingar för nätägare.</p>
        {issuer.reviewId.startsWith('v3:') && original.heldCopies !== undefined && original.heldCopies > 0 &&
          <p className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-950">
            {original.heldCopies === 1
              ? 'En äldre kopia är kopplad till fel aktör. Den ingår inte i antalet ovan.'
              : `${original.heldCopies} äldre kopior är kopplade till fel aktör. De ingår inte i antalet ovan.`}
            {' '}Godkännandet gäller bara utfärdaren. Felkopplingen kvarstår.
          </p>}""")]}
def put(p,body):
 dst=Path(p);dst.parent.mkdir(parents=True,exist_ok=True)
 if dst.exists():assert dst.read_text()==body,p
 else:dst.write_text(body)
patch=[]
for p in ['lib/admin/guards.ts','lib/supabase/service.ts','lib/ediel/security/issuerCandidates.ts','lib/ediel/security/issuerInventoryProof.ts','lib/ediel/security/issuerP12Evidence.ts',src,ui,ui.replace('IssuerReview.tsx','IssuerPanel.tsx'),ui.replace('IssuerReview.tsx','issuer-actions.ts'),'lib/rbac/roleKeys.ts','lib/ediel/security/issuerSourceReference.ts','__tests__/ediel-issuer-review.test.ts','__tests__/ediel-issuer-review-server.test.ts']:
 original=read(p);new=original
 for old,changed in edits.get(p,[]):
  assert new.count(old)==1,old
  new=new.replace(old,changed)
 put(p,new)
 if new!=original:patch.extend(difflib.unified_diff(original.splitlines(1),new.splitlines(1),'a/'+p,'b/'+p))
put('app.patch',''.join(patch))
