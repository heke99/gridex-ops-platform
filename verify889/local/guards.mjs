import {isDeepStrictEqual} from 'node:util'

// Private candidate. The selected SHA and run id come from the trusted runner.
// A valid scenario receipt still requires an independent later lease-expiry check.
export function validA4Receipt(text,sha,run) {
  if(typeof text!=='string' || Buffer.byteLength(text)>2048 || typeof sha!=='string' ||
      !/^[0-9a-f]{40}$/.test(sha) || typeof run!=='string' || !/^[1-9][0-9]{0,19}$/.test(run))return false
  let body
  try {body=JSON.parse(text)}catch{return false}
  if(JSON.stringify(body)+'\n'!==text)return false
  return isDeepStrictEqual(body,{
    sha,attempt:1,run,month:'2026-11',complete:true,cleaned:true,phase:'done',
    z03:'render_only',z04:'synthetic_validation_only',synthetic:true,monthlyRestore:'disabled',
    outboxesVerifiedEmpty:true,drafts:1, archivedWithHistory:true,requiresLeaseExpiryCheck:true,
    ok:true,refused:0,internalOnly:true,switchPersisted:false,externalCounterpartyTested:false,
  })
}

// Check both the global state and channel semantics already used by the app.
// This is an extra checkpoint, never a substitute for an enforced network boundary.
export function verifySnapshot(states) {
  const x = Array.isArray(states)&&states.length===1 ? states[0] : null
  if(typeof x?.globally_frozen!=='boolean'|| !Array.isArray(x?.frozen_channels)||
    !x.frozen_channels.every(k=>typeof k==='string' && k.trim()!==''))return false
  return x.globally_frozen || ['manual_email','customer_email'].every(c=>x.frozen_channels.includes(c))
}
