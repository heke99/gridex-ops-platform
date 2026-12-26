// r4456: 3.13. Ett sparat och granskat förslag blir ett vanligt utkast genom de befintliga Z09-byggarna, med
// deras egna kontroller. Inget köas och inget skickas. Bara en registrerad händelse kan bli ett utkast.
import { prepareAndQueueProductionContractZ09 } from '@/lib/ediel/flows/prodatProductionContract'
import { prepareAndQueueBrpChangeZ09 } from '@/lib/ediel/flows/prodatBrpChange'
import { REVIEWED_SOURCE_CHANGED } from '@/lib/ediel/production/reviewedSource'
import type { Facts, Proposal, Selection } from './proposals'

/** Null när förslaget kan bli ett utkast, annars vad handläggaren gör i stället. */
export function draftHindrance(f: Pick<Facts, 'events'>, selection: Selection, proposal: Proposal): string | null {
  const event = f.events.find(e => e.id === selection.kind)
  if (event && proposal.code === (event.kind === 'brp' ? 'Z09B' : 'Z09D')) return null
  if (proposal.code === 'Inget meddelande') return 'Förslaget innebär att inget meddelande behövs.'
  if (proposal.code === 'Z09D') return 'Registrera och godkänn först avtalets start i produktionsavtalet. Välj sedan den händelsen här.'
  if (proposal.code === 'Z03L' || proposal.code === 'Z03LK') return `${proposal.code} skapas från ett leverantörsbyte för produktionsavtalet, inte härifrån.`
  return 'Förslaget kan inte bli ett utkast här. Hantera det som ett ärende.'
}

export type DraftResult = { messageId: string; created: boolean } | { stop: string; changed?: boolean }
export async function createProposalDraft(f: Facts, selection: Selection, proposal: Proposal, actorUserId: string): Promise<DraftResult> {
  const hindrance = draftHindrance(f, selection, proposal)
  if (hindrance) return { stop: hindrance }
  const basis = f.basis as { companyId: string; environment: string; eventId: string; sourceDigest: string; brpEdielId: string; boundaryAt?: string; effectiveAt?: string } | undefined
  if (basis?.companyId !== f.companyId || basis.eventId !== selection.kind || basis.environment !== 'production') throw new Error('production_draft_scope_invalid')
  const input = { companyId: f.companyId, eventId: selection.kind, actorUserId,
    draftFor: { sourceDigest: basis.sourceDigest, brpEdielId: basis.brpEdielId, at: basis.boundaryAt ?? basis.effectiveAt ?? '' } }
  const result = proposal.code === 'Z09B' ? await prepareAndQueueBrpChangeZ09(input) : await prepareAndQueueProductionContractZ09(input)
  if (result.status === 'held') {
    if (result.missing.includes(REVIEWED_SOURCE_CHANGED)) return { stop: '', changed: true }
    if (result.missing.includes('z09b_plan_notice_passed')) return { stop: 'Sista dagen att anmäla bytet av balansansvarig har passerat. En person behöver ta ställning.' }
    return { stop: result.missing.includes('z09b_month_start_required')
      ? 'Bytet av balansansvarig måste gälla från den första i en månad.'
      : 'Underlaget räcker inte för ett utkast. Kontrollera händelsens original, avtalet, balansansvarig och nätägaren.' }
  }
  if (result.status !== 'draft' && result.status !== 'existing') throw new Error('production_draft_result_invalid')
  return { messageId: result.message.id, created: result.status === 'draft' }
}
