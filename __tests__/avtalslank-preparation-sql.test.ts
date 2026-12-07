import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { prepareOpsAvtalslankCase } from '../lib/customer-contracts/avtalslank/preparation'

const uid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const revision='2026-12-07T12:00:00Z'
const input={
  companyId:uid(1),customerId:uid(2),contractId:uid(3),actorId:uid(4),
  revision,publicationId:uid(5),priceSnapshotId:uid(6),legalBundleId:uid(7),providerOrganizationId:uid(8),
  title:'Testavtal',recipient:{name:'Testkund',email:'tests@example.invalid'},
  expiresDays:3,contract:Buffer.from('%PDF-1.4 fixture'),powerOfAttorney:null,
}
const migration=readFileSync(new URL('../supabase/migrations/20261208400000_avtalslank_preparation_command.sql',import.meta.url),'utf8')
let db:PGlite
beforeEach(async()=>{
  db=new PGlite()
  await db.exec(`
    CREATE ROLE service_role;
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE SCHEMA private;
    CREATE TABLE public.companies(id uuid PRIMARY KEY,is_active boolean NOT NULL,lifecycle_status text NOT NULL,suspended_at timestamptz);
    CREATE TABLE public.customer_contracts(id uuid PRIMARY KEY,company_id uuid NOT NULL,customer_id uuid NOT NULL,status text NOT NULL,
      updated_at timestamptz NOT NULL,signed_at timestamptz,contract_publication_version_id uuid,
      contract_price_snapshot_id uuid,legal_bundle_version_id uuid);
    CREATE TABLE public.customer_contract_signature_requests(company_id uuid,customer_id uuid,customer_contract_id uuid,
      expires_at timestamptz,revoked_at timestamptz,used_at timestamptz);
    CREATE FUNCTION public.gridex_assert_contract_permission(actor uuid,p text) RETURNS void LANGUAGE plpgsql
    AS $test$ BEGIN IF actor IS DISTINCT FROM '${input.actorId}'::uuid OR p <> 'contracts.create' THEN
      RAISE EXCEPTION USING ERRCODE='42501'; END IF; END $test$;
    CREATE FUNCTION public.ediel_require_contract_records_available_v1(uuid,uuid) RETURNS void LANGUAGE sql AS 'SELECT';
    INSERT INTO public.companies VALUES ('${input.companyId}',true,'active',null);
    INSERT INTO public.customer_contracts VALUES ('${input.contractId}','${input.companyId}','${input.customerId}',
      'draft','${revision}',null,'${input.publicationId}','${input.priceSnapshotId}','${input.legalBundleId}');
  `)
  await db.exec(migration)
})
afterEach(async()=>db.close())

async function rpc(args:Record<string,unknown>) {
  await db.exec('SET ROLE service_role')
  try {
    const keys=Object.keys(args)
    const result=await db.query<{data:unknown}>(`select public.gridex_avtalslank_preparation_v1(
      ${keys.map((k,i)=>`${k} => $${i+1}`).join(',')}) as data`,Object.values(args))
    return { data:result.rows[0]?.data,error:null }
  } catch(error) {
    return { data:null,error:{code:(error as {code?:string}).code} }
  } finally { await db.exec('RESET ROLE') }
}
const hash='f'.repeat(64)

describe('durable OPS signing preparation through the actual migration',()=>{
  it('shares stable IDs across scan retries, skips a competing caller and replays the quote without external work',async()=>{
    let hits=0
    const hitsIds:string[][]=[]
    let enter!:()=>void, resume!:()=>void
    const first=new Promise<void>(r=>{enter=r}), unblock=new Promise<void>(r=>{resume=r})
    const prepareCase:Awaited<ReturnType<Parameters<typeof prepareOpsAvtalslankCase>[1]['provider']>>['prepareCase']=async x=>{
      hitsIds.push([x.commandId,x.contract.id])
      if(++hits===1){enter();await unblock;return {status:'awaiting_scan',envelopeId:uid(9)}}
      return {status:'review_required',totalOre:250,currency:'SEK',binding:{organizationId:input.providerOrganizationId,
        envelopeId:uid(9),recipientId:uid(10),generation:2,priceHash:hash,
        contract:{id:x.contract.id,sha256:argsHash(x.contract.bytes)},powerOfAttorney:null}}
    }
    const deps={rpc,provider:async()=>({prepareCase})}
    const pending=prepareOpsAvtalslankCase(input,deps)
    await first
    expect((await prepareOpsAvtalslankCase(input,deps)).status).toBe('in_progress')
    resume()
    expect((await pending).status).toBe('awaiting_scan')
    const result=await prepareOpsAvtalslankCase(input,deps)
    expect(result).toMatchObject({status:'review_required',totalOre:250,binding:{powerOfAttorney:null}})
    expect(hitsIds[0]).toEqual(hitsIds[1])
    expect(await prepareOpsAvtalslankCase(input,deps)).toEqual(result)
    expect(hits).toBe(2)
    expect((await db.query('select status,signed_at from public.customer_contracts')).rows).toEqual([{status:'draft',signed_at:null}])
    expect((await db.query('select id from private.avtalslank_preparations')).rows).toHaveLength(1)
    expect((await db.query('select * from public.customer_contract_signature_requests')).rows).toHaveLength(0)
    await expect(prepareOpsAvtalslankCase({...input,recipient:{...input.recipient,email:'other@example.invalid'}},deps)).rejects.toThrow('preparation_conflict')
  })

  it('holds unauthorized, changed and already-sent contracts before reaching the provider',async()=>{
    const provider=vi.fn<Parameters<typeof prepareOpsAvtalslankCase>[1]['provider']>()
    const d={rpc,provider}
    await expect(prepareOpsAvtalslankCase({...input,actorId:uid(90)},d)).rejects.toThrow('preparation_unconfirmed')
    await expect(prepareOpsAvtalslankCase({...input,customerId:uid(90)},d)).rejects.toThrow('preparation_unconfirmed')
    await expect(prepareOpsAvtalslankCase({...input,priceSnapshotId:uid(90)},d)).rejects.toThrow('preparation_conflict')
    await db.query('insert into public.customer_contract_signature_requests values($1,$2,$3,now()+interval \'1 hour\',null,null)',
      [input.companyId,input.customerId,input.contractId])
    await expect(prepareOpsAvtalslankCase(input,d)).rejects.toThrow('preparation_conflict')
    expect(provider).not.toHaveBeenCalled()
  })

  it('rejects a provider quote when the contract changed mid-flight',async()=>{
    const provider=async()=>({prepareCase:async(x:{contract:{id:string;bytes:Buffer};powerOfAttorney:{id:string;bytes:Buffer}|null})=>{
      expect(x.powerOfAttorney?.bytes.toString()).toContain('fullmakt')
      await db.exec("update public.customer_contracts set updated_at=updated_at+interval '1 second'")
      return {status:'review_required' as const,currency:'SEK' as const,totalOre:500,
        binding:{organizationId:input.providerOrganizationId,envelopeId:uid(9),recipientId:uid(10),generation:2,
          priceHash:hash,contract:{id:x.contract.id,sha256:argsHash(x.contract.bytes)},
          powerOfAttorney:{id:x.powerOfAttorney!.id,sha256:argsHash(x.powerOfAttorney!.bytes)}}}
    }})
    await expect(prepareOpsAvtalslankCase({...input,powerOfAttorney:Buffer.from('%PDF-1.4 fullmakt')},{rpc,provider}))
      .rejects.toThrow('preparation_conflict')
    expect((await db.query('select quote_generation,envelope_id from private.avtalslank_preparations')).rows)
      .toEqual([{quote_generation:null,envelope_id:null}])
  })

  it('retains the command after a lost response and rejects the old worker once its lease has expired',async()=>{
    const ids:string[]=[]
    const held: {call?:Record<string,unknown>}={}
    const trackedRpc:typeof rpc=async args=>{
      if(!args.p_result) held.call=args
      return rpc(args)
    }
    const d={rpc:trackedRpc,provider:async()=>({prepareCase:async(x:{commandId:string})=>{
      ids.push(x.commandId)
      throw Error('synthetic unavailable')
    }})}
    await expect(prepareOpsAvtalslankCase(input,d)).rejects.toThrow('synthetic unavailable')
    const oldArgs=held.call!
    const oldLease=(await db.query<{lease_id:string}>('select lease_id from private.avtalslank_preparations')).rows[0]!.lease_id
    await db.exec("update private.avtalslank_preparations set lease_until=now()-interval '1 second'")
    await expect(prepareOpsAvtalslankCase(input,d)).rejects.toThrow('synthetic unavailable')
    expect(ids[0]).toBe(ids[1])
    const result=await rpc({...oldArgs,p_lease_id:oldLease,p_result:{status:'awaiting_scan',envelopeId:uid(9)}})
    expect(result.error?.code).toBe('PT409')
  })
})
const argsHash=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
