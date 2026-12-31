from pathlib import Path as P
import difflib,subprocess as sp,hashlib
rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
s=P('v2/input.cjs').read_text()
s=s.replace(' const { outputText }=ts.transpileModule(b.toString(),',""" const { outputText }=ts.transpileModule(overlay.get(name)??b.toString(),""")
paths=['lib/ediel/flows/routeDecisionContext.ts','lib/ediel/outbox/routeContract.ts']
x="const overlay=new Map()\n"
patch=''
for i,p in enumerate(paths):
 src=sp.check_output(['git','--no-lazy-fetch','-C','../save1048','show',rev+':'+p]).decode()
 if i==0:
  key='  let authoritativeApplicationReference: string | null = null'
  add="""  if (params.environment === 'production' && canonical.route.grid_owner_id && family === 'PRODAT' &&
      standard === 'edifact' && code && ['Z01','Z03'].includes(code.toUpperCase())) {
    const expectedScope = routeScopeForProcess({ messageFamily: family, messageCode: code })
    if (!expectedScope || canonical.route.route_scope !== expectedScope || canonical.routeRuntime?.route_scope !== expectedScope ||
        (params.gridOwner?.id && params.gridOwner.id !== canonical.route.grid_owner_id) ||
        (params.preferredRouteId && params.preferredRouteId !== canonical.route.id)) {
      throw new Error('Nätägarens väg stämmer inte med meddelandet. Kontrollera vald väg.')
    }
  }

"""
 else:
  key='  if (clean(runtime.business_code) && !same(runtime.business_code, message.message_code)'
  add="""  if (!boundAck && message.environment === 'production' && runtime.grid_owner_id && upper(message.message_family) === 'PRODAT' &&
      ['Z01','Z03'].includes(upper(message.message_code) ?? '') &&
      runtime.route_scope !== routeScopeForProcess({ messageFamily: 'PRODAT', messageCode: message.message_code })) {
    return { ok: false, blocker: 'route_message_code_mismatch', fingerprint: null, routeId, receiverEdielId, receiverSubaddress, receiverEmail: null, certificateId: null, certificateFingerprint: null, checks: [] }
  }
"""
 assert src.count(key)==1
 new="import { routeScopeForProcess } from '@/lib/ediel/routeMatrix'\n"+src.replace(key,add+key)
 file=P('v2')/p.split('/')[-1];file.write_text(new)
 patch+=''.join(difflib.unified_diff(src.splitlines(1),new.splitlines(1),'a/'+p,'b/'+p))
 x+=f"overlay.set('{p}',require('node:fs').readFileSync('{file}','utf8'))\n"
P('v2/proposal.patch').write_text(patch)
s=s.replace("function load(q,from=''){",x+"function load(q,from=''){")
s=s[:s.index('async function check(){')]+P('v2/check.part').read_text()
P('v2.cjs').write_text(s)
