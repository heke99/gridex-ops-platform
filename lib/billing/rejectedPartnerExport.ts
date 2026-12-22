import { supabaseService } from '@/lib/supabase/service'

export type RejectedExportAction = 'release' | 'cancel'

/** Besked om ett sparat beslut. Alla andra koder är avslag. */
export const REJECTED_EXPORT_SAVED: readonly string[] = ['release', 'cancel']
/** Raden är redan avgjord, till exempel efter ett dubbelklick. Ingenting har ändrats. */
export const REJECTED_EXPORT_SETTLED = 'rejected_export_not_applicable'
/** Sidan visar bara dessa besked; adressfältet bär koden, aldrig texten. */
export const REJECTED_EXPORT_MESSAGES: Readonly<Record<string, string>> = {
  // Ingen knapp och inget jobb sänder en exportkörning i dag (sendBillingExportRunToPartnerApi i lib/billing/exportCenter.ts har ingen anropare).
  release: 'Raden är släppt och klar för en ny sändning. Ingenting skickas automatiskt; exportkörningen måste sändas på nytt.',
  // Radnyckeln är fortsatt upptagen (lib/billing/exportCenter.ts), så samma underlag går inte in i en ny körning för månaden.
  cancel: 'Raden är makulerad och skickas inte. En ny exportkörning för samma månad kan inte ta med underlaget.',
  rejected_export_invalid: 'Ange en motivering på minst fem tecken.',
  rejected_export_forbidden: 'Du saknar behörighet att hantera partnerexporter i bolaget.',
  rejected_export_not_found: 'Exporten hittades inte i bolaget.',
  rejected_export_not_applicable: 'Raden är redan avgjord eller väntar inte längre på ett beslut. Ingenting har ändrats.',
  rejected_export_delivered: 'Fakturapartnern har tagit emot raden. Den kan varken släppas eller makuleras.',
  rejected_export_corrected: 'Mätvärdena är rättade. Avgör raden i uppgiften om det rättade underlaget.',
  rejected_export_confirmation_required: 'Ett försök kan ha nått fakturapartnern. Kontrollera med partnern att raden inte är mottagen och bekräfta det i rutan.',
  protected_customer_handler_required: 'Kundens uppgifter är begränsade. Åtgärden kräver en handläggare med särskild behörighet.',
}

export class RejectedExportRefused extends Error {
  constructor(readonly code: string) { super(REJECTED_EXPORT_MESSAGES[code]) }
}

/** Släpper en avvisad rad för ny sändning, eller makulerar en avvisad, osäker eller stoppad rad. Databasen prövar behörighet, bolag, leverans och
 * rättelse och skriver revisionsraden i samma transaktion. */
export async function settleRejectedPartnerExport(input: {
  companyId: string; exportId: string; actorUserId: string; action: RejectedExportAction; reason: string; partnerChecked: boolean
}): Promise<void> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_settle_rejected_partner_export_v1', args: {
    p_company_id: string; p_export_id: string; p_actor_user_id: string; p_action: string; p_reason: string; p_partner_checked: boolean
  }) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { error } = await rpc('gridex_settle_rejected_partner_export_v1', { p_company_id: input.companyId, p_export_id: input.exportId,
    p_actor_user_id: input.actorUserId, p_action: input.action, p_reason: input.reason, p_partner_checked: input.partnerChecked })
  if (error) throw Object.hasOwn(REJECTED_EXPORT_MESSAGES, error.message) ? new RejectedExportRefused(error.message) : error
}
