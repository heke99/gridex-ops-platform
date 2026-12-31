from pathlib import Path as P
import difflib,subprocess
rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
files=['lib/routes/routeDecisionEngine.ts','lib/ediel/flows/routeDecisionContext.ts','lib/ediel/outbox/routeContract.ts']
patch=''
for p in files:
 old=subprocess.check_output(['git','-C','../save1048','show',rev+':'+p]).decode()
 if p==files[0]:
  key='  if (routeResult.ambiguous) {'
  assert old.count(key)==1
  new='import { routeScopeForProcess } from "@/lib/ediel/routeMatrix";\n'+old.replace(key,"""  if (environment === "production" && messageFamily === "PRODAT" && routeResult.route &&
      ["Z01", "Z03"].includes(String(messageCode).trim().toUpperCase()) &&
      (routeResult.route.grid_owner_id || selectedGridOwnerId)) {
    const expected = routeScopeForProcess({ messageFamily, messageCode });
    const target = routeResult.route;
    if (!expected || routeScope !== expected || target.route_scope !== expected ||
        (target.grid_owner_id && selectedGridOwnerId && target.grid_owner_id !== selectedGridOwnerId) ||
        [input.preferredRouteId, agreementDecision.preferredRouteId].some(id => id && id !== target.id)) {
      addIssue(blockingReasons, {
        code: "route_message_code_mismatch",
        message: "Nätägarens väg stämmer inte med meddelandet.",
        source: "route_scope_guard",
      });
      requiredAdminActions.push("Kontrollera vald nätägare och väg för meddelandet.");
    }
  }

"""+key)
 else:new=P('v3/'+P(p).name).read_text()
 P('v4/'+P(p).name).write_text(new)
 patch+=''.join(difflib.unified_diff(old.splitlines(1),new.splitlines(1),'a/'+p,'b/'+p))
P('v4/proposal.patch').write_text(patch)
s=P('run3.cjs').read_text().replace('v3/route','v4/route')
s=s.replace('const overlay=new Map()',"""const overlay=new Map()
overlay.set('lib/routes/routeDecisionEngine.ts',require('node:fs').readFileSync('v4/routeDecisionEngine.ts','utf8'))""")
s=s.replace("err.message.includes('Nätägarens väg')","err.decision?.decisionStatus==='blocked'&&err.decision.blockingReasons.some(x=>x.code==='route_message_code_mismatch')")
P('run4.cjs').write_text(s)
P('run4.sh').write_text(P('run3.sh').read_text().replace('run3.cjs','run4.cjs'))
s=P('types/check3.cjs').read_text().replace('v3/route','v4/route').replace('const files=new Map([','const files=new Map([["lib/routes/routeDecisionEngine.ts","v4/routeDecisionEngine.ts"],')
P('types/check4.cjs').write_text(s)
P('types/check4.sh').write_text(P('types/check3.sh').read_text().replace('check3.cjs','check4.cjs'))
