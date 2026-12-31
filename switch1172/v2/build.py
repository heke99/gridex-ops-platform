from pathlib import Path
from hashlib import sha256
import difflib
original=Path('base.ts').read_text()
assert sha256(original.encode()).hexdigest()=='5c1a7c7bb07aeb556a9e5d77ad41bbbadd94a19b3f1c8d9be52fb9b238b3f9d3'
s=original
def sub(a,b):
 global s
 assert s.count(a)==1
 s=s.replace(a,b)
sub('type Target = {',"""const siblingRoute = z.strictObject({
  profile: z.uuid(), channel: z.uuid(), mapping: z.uuid(), version: z.int().positive(),
})

type Target = {
  siblingZ01?: unknown; siblingDGI?: unknown; materialized?: boolean; version?: number | null; stateVersion?: number""")
sub('async function provision(target:',"""// Endast en separat ny bytesväg. SQL låser och omprövar båda befintliga
// profilerna och deras versioner. Kvittona får aldrig ge egen sändrätt.
function switchPeers(target: Target): Set<string> | false | null {
  if (!('siblingZ01' in target) && !('siblingDGI' in target)) return null
  if (target.live !== true || target.role !== 'supplier' || target.family !== 'PRODAT' ||
      target.code !== 'Z03' || !Array.isArray(target.codes) || !target.codes.includes('Z01') || !target.codes.includes(target.code) ||
      target.application !== null || target.prepared !== null || target.materialized !== false ||
      target.version !== null || !z.int().positive().safeParse(target.stateVersion).success) return false
  const master = siblingRoute.safeParse(target.siblingZ01)
  const permission = siblingRoute.safeParse(target.siblingDGI)
  if (!master.success || !permission.success) return false
  const ids = new Set([master.data, permission.data].flatMap(({ profile, channel, mapping }) =>
    [profile, channel, mapping].map(id => id.toLowerCase())))
  return ids.size === 6 ? ids : false
}

async function provision(target:""")
sub("  const projection = project(target)","""  const peers = switchPeers(target)
  if (peers === false) return false
  const projection = project(target)""")
sub("  // Skicka aldrig inloggningsuppgifter till databasen.", """  if (peers) {
    const scope = target.receiverScopes?.[id]
    if (result.ready !== true || !Array.isArray(result.blockers) || result.blockers.length !== 0 ||
        !z.uuid().safeParse(id).success || typeof scope !== 'string' || !/^[a-f0-9]{64}$/.test(scope)) return false
  }
  // Skicka aldrig inloggningsuppgifter till databasen.""")
sub("  const saved = await rpc<{ status: string; companyId?: string }>", "  const saved = await rpc<{ status: string; companyId?: string; routeProfileId?: string }>")
sub("  return saved.companyId === target.company && saved.status === (target.live ? 'opened' : 'prepared')\n", """  if (peers && (!saved.routeProfileId || !z.uuid().safeParse(saved.routeProfileId).success ||
      peers.has(saved.routeProfileId.toLowerCase()))) return false
  return saved.companyId === target.company && saved.status === (target.live ? 'opened' : 'prepared')
""")
Path('v2/verifiedGridOwnerRoutes.ts').write_text(s)
path='lib/ediel/verifiedGridOwnerRoutes.ts'
Path('v2/proposal.patch').write_text(''.join(difflib.unified_diff(original.splitlines(True),s.splitlines(True),'a/'+path,'b/'+path)))
