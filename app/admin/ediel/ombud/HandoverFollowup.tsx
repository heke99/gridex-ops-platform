import { adminProblem } from '@/lib/admin/adminProblem'
import { supabaseService } from '@/lib/supabase/service'

const labels = {
  pendingBusiness: 'Affärssvar som väntas från motparten',
  heldReplies: 'Obesvarade besked för handläggning',
  awaitingAck: 'Skickade meddelanden med väntande kvittens eller felsvar',
  replyQueue: 'Kvittenser och felsvar som inte bekräftats skickade',
  readingRequests: 'Förfrågningar om mätvärden som väntar på svar',
  activeSupplies: 'Leveranser som fortsätter efter uppdragets slut',
}

type Props = { company: string; relation: string; actor: string }

async function readCounts({ company, relation, actor }: Props): Promise<Record<string, number> | null> {
  try {
    const { data, error } = await supabaseService.rpc('gridex_agent_handover_followup_v1', {
      p_company_id: company,
      p_relation_id: relation,
      p_actor_user_id: actor,
    })
    if (error || !data || Object.keys(labels).some(key => !Number.isSafeInteger(data[key]) || data[key] < 0)) {
      return null
    }
    return data
  } catch {
    return null
  }
}

export async function HandoverFollowup(props: Props) {
  const data = await readCounts(props)
  if (!data) return <p role="alert">{adminProblem('GX-EDIEL-D101', 'Det gick inte att läsa bevakningarna för överlämningen. Försök igen.')}</p>

  return <div className="mt-3 space-y-2 border-t pt-3">
    <h4 className="font-semibold">Att följa upp vid överlämningen</h4>
    <dl>
      {Object.entries(labels).map(([key, label]) => (
        <div className="flex justify-between gap-3" key={key}>
          <dt>{label}</dt><dd className="font-semibold tabular-nums">{data[key]}</dd>
        </div>
      ))}
    </dl>
    <p>Kontrollera att bolaget har registrerat sin nya adress. Bestäm vem som följer upp öppna ärenden, svar och kommande mätvärden.</p>
    <p>Antalen gäller poster kopplade till meddelanden i den här miljön. Ett meddelande kan ingå i flera rader.</p>
  </div>
}
