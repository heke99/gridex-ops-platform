import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
import { tom, motpartensBrev, type Bolag } from './miljo'
/** Skapar och sänder Z03 för bolagets bytesärende. */
export async function sandZ03(b: Bolag) { await prepareAndQueueEdielZ03({ actorUserId: b.actorUserId, switchRequestId: b.switchId, communicationRouteId: b.routeId }); await tom(b)
  const ut = await motpartensBrev(b.sender), z03 = ut[ut.length - 1]; return { z03, li: z03.seg('RFF').find(x => x[1][0] === 'LI')![1][1] } }
