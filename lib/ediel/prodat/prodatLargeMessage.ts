import type {EdifactServiceStringAdvice} from '@/lib/ediel/core/una'

/** One PRODAT carries 1 to 999 installations. The byte limits follow from that number and are the same in the database. */
export const PRODAT_MAX_INSTALLATIONS=999
export const PRODAT_MAX_BYTES=1048576
export const PRODAT_MAX_FACT_BYTES=8388608
export const PRODAT_MAX_SEGMENTS=65536

/** Remembers the last results of a pure reading of a whole message. Every installation asks for the same reading, so a
 * message with hundreds of them was read hundreds of times. A hit needs the same segments in the same order. Short
 * messages are always read anew, and the shared arrays are frozen. */
export function rememberMessageReading<T extends object,A extends string|null|undefined>(read:(source:readonly unknown[],una:EdifactServiceStringAdvice,extra:A)=>T){
 let last:{own:readonly unknown[];source:readonly unknown[];una:string;extra:A;result:T}[]=[]
 return (source:readonly unknown[],una:EdifactServiceStringAdvice,extra:A):T=>{
  if(source.length<100)return read(source,una,extra)
  const advice=JSON.stringify(una)
  const hit=last.find(row=>row.una===advice&&row.extra===extra&&(row.own===source&&Object.isFrozen(source)||row.source.length===source.length&&row.source.every((segment,index)=>segment===source[index])))
  if(hit)return hit.result
  const result=read(source,una,extra)
  for(const own of [result,...Object.values(result)])if(Array.isArray(own))Object.freeze(own)
  last=[{own:source,source:[...source],una:advice,extra,result},...last].slice(0,6)
  return result
 }
}

/** The database allows its calls for a large message 120 seconds. The client waits past that, never shorter. */
export function prodatRpcDeadlineMs(raw:string,ordinary:number):number{return raw.length>65536?125_000:ordinary}
