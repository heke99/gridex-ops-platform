import 'server-only'
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { heldBasisMessage } from './registeredBasisText'

type Selection = {
  companyId: string; contractId: string; customerId: string; siteId: string; meteringPointId: string
  actorUserId: string; environment: 'test' | 'production'; at: string; checkOnly?: boolean
}
type Result = Record<string, unknown>
type Call = (name: string, args: Result) => PromiseLike<{ data: Result | null; error: unknown }>
const reasons = new Set(['signature','name','identity','point','network','poa','date','address','method',
  'evidence','permission','scope','review','dispute'])
function stop(reason: unknown): never {
  const code = typeof reason === 'string' && reasons.has(reason) ? reason : 'evidence'
  throw Error(heldBasisMessage(code === 'method' ? 'prodat_new_agreement_requested_method_held' :
    'customer_masterdata_source_held', ['contract_check_' + code]))
}

/** Called before any Z03 is prepared. Only the database may project the frozen signed facts.
 * The second call at render time is read-only and can never recreate a missing source. */
export async function ensureSignedContractSources(input: Selection): Promise<void> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Call
  const {companyId, contractId, customerId, siteId, meteringPointId, environment, actorUserId, at} = input
  const checkOnly = input.checkOnly === true
  const read = async (pdf: string | null) => {
    const { data, error } = await rpc('ediel_ensure_signed_contract_sources_v1', {
      p_company_id: companyId, p_contract_id: contractId, p_customer_id: customerId, p_site_id: siteId,
      p_point_id: meteringPointId, p_actor_user_id: actorUserId, p_environment: environment, p_at: at,
      p_check_only: checkOnly, p_agreement_base64: pdf,
    })
    if (error || !data) return stop('evidence')
    if (data.status === 'held') return stop(data.reason)
    if (data.companyId !== companyId || data.contractId !== contractId || data.customerId !== customerId ||
        data.siteId !== siteId || data.meteringPointId !== meteringPointId || data.environment !== environment ||
        data.actorUserId !== actorUserId || typeof data.at !== 'string' || Date.parse(data.at) !== Date.parse(at)) return stop('scope')
    return data
  }
  const first = await read(null)
  if (first.status === 'ready') return
  // A registered paper contract never enters this branch. An online agreement needs
  // the exact private bytes and a second atomic eligibility check before publication.
  if (first.status !== 'pdf_required' || checkOnly || first.bucket !== 'customer-contract-documents' ||
      typeof first.path !== 'string' || !first.path || first.path.split('/').some(s => !s || s === '.' || s === '..') ||
      typeof first.sha !== 'string' || !/^[a-f0-9]{64}$/.test(first.sha)) return stop('evidence')
  const download = await supabaseService.storage.from(first.bucket).download(first.path)
  if (download.error || !download.data || download.data.size < 5 || download.data.size > 10 * 1024 * 1024) return stop('evidence')
  const bytes = Buffer.from(await download.data.arrayBuffer())
  if (bytes.length !== download.data.size || bytes.toString('latin1', 0, 5) !== '%PDF-' ||
      createHash('sha256').update(bytes).digest('hex') !== first.sha) return stop('evidence')
  const confirmed = await read(bytes.toString('base64'))
  if (confirmed.status !== 'ready') stop('evidence')
}
