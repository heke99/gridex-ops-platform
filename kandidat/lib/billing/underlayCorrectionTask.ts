export const UNDERLAY_CORRECTION_TASK_TYPE = 'billing_underlay_correction_review'
export type UnderlayCorrectionDecision = 'invoice_stands' | 'credited'
type CorrectionTask = { task_type: string; status: string; metadata?: Record<string, unknown> | null }

/** Uppgiften gäller ett fakturerat, exporterat eller låst underlag och avgörs av en persons beslut. Beslutet stänger
 * uppgiften i samma steg; uppgifter i metadata räknas inte, eftersom personal kan ändra dem direkt. */
export function needsUnderlayCorrectionDecision(task: CorrectionTask): boolean {
  return task.task_type === UNDERLAY_CORRECTION_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status) &&
    ['invoiced', 'exported', 'locked'].includes(String(task.metadata?.reason))
}

export type UnderlayReleaseAction = 'void_draft' | 'cancel_export' | 'release_price'
/** Underlaget är redan avgjort, till exempel efter ett dubbelklick. Ingenting har ändrats. */
export const UNDERLAY_RELEASE_SETTLED = 'corrected_release_not_applicable'
/** Besked om ett sparat beslut. Alla andra koder är avslag. */
export const UNDERLAY_DECISION_SAVED: readonly string[] = ['invoice_stands', 'credited', 'void_draft', 'cancel_export', 'release_price', 'released_still_held']

/** Sidan visar bara dessa besked; adressfältet bär koden, aldrig texten. */
export const UNDERLAY_DECISION_MESSAGES: Readonly<Record<string, string>> = {
  invoice_stands: 'Fakturan står fast. Den rättade uppgiften är avgjord.',
  credited: 'Fakturan är registrerad som krediterad. Beräkna månadens underlag på nytt.',
  billing_correction_decision_invalid: 'Ange en motivering på minst fem tecken. Vid kreditering krävs också kreditfakturans nummer.',
  billing_correction_decision_forbidden: 'Du saknar behörighet att besluta om fakturaunderlag i bolaget.',
  billing_correction_task_not_found: 'Uppgiften hittades inte i bolaget.',
  billing_correction_already_decided: 'Uppgiften är redan avgjord. Ladda om sidan.',
  billing_correction_decision_not_applicable: 'Uppgiften kan inte avgöras med ett fakturabeslut. Ladda om sidan.',
  billing_correction_full_credit_required: 'Det går inte att bekräfta att hela fakturan är krediterad. Kontrollera kreditfakturans nummer och belopp. Uppgiften är fortfarande öppen.',
  billing_correction_invoice_not_issued: 'Det finns ingen utfärdad faktura eller skickad export att låta stå fast eller kreditera. Makulera utkastet eller släpp priset i uppgiften om det går. Är perioden låst öppnar du den och beräknar månaden på nytt.',
  void_draft: 'Fakturautkastet är makulerat. Beräkna månadens underlag på nytt.',
  cancel_export: 'Exporten är avbruten. Beräkna månadens underlag på nytt.',
  release_price: 'Den låsta prissättningen är släppt. Beräkna månadens underlag på nytt.',
  released_still_held: 'Åtgärden är sparad, men något mer håller underlaget. Läs uppgiften innan du beräknar månaden på nytt.',
  corrected_release_invalid: 'Ange en motivering på minst fem tecken.',
  corrected_release_not_found: 'Underlaget hör inte till uppgiften. Ladda om sidan.',
  protected_customer_handler_required: 'Kundens uppgifter är begränsade. Åtgärden kräver en handläggare med särskild behörighet.',
  corrected_release_not_applicable: 'Det finns inget utkast, ingen stoppad export och inget låst pris kvar att ta bort för underlaget. Ingenting har ändrats.',
  corrected_draft_already_sent: 'Fakturan kan ha lämnat systemet och kan inte makuleras. Avgör om den står fast eller är krediterad när den är utfärdad.',
  corrected_draft_link_missing: 'Utkastet är inte kopplat till sin fakturarad. Det går därför inte att se om fakturan har skickats, och den makuleras inte. Kontakta supporten.',
  corrected_draft_in_file: 'Fakturan ligger i en fakturafil. Öppna filen under Fakturering, så stoppas den. Makulera sedan utkastet.',
  corrected_draft_in_group: 'Utkastet är en samlingsfaktura eller prisserie. En samlingsfaktura makuleras under Fakturering.',
  corrected_draft_restricted: 'Fakturan är spärrad för granskning (GDPR art. 18). Släpp spärren under Fakturering först.',
  corrected_export_confirmation_required: 'Kontrollera med fakturapartnern att raden inte har tagits emot och bekräfta det i rutan.',
  corrected_export_delivered: 'Fakturapartnern har tagit emot raden. Exporten kan inte avbrytas.',
  corrected_export_capway: 'Fakturan har registrerats för Capway och kan ha skickats dit. Exporten kan inte avbrytas.',
  corrected_export_in_progress: 'Exporten pågår fortfarande. Försök igen om en stund.',
  invoice_correction_source_busy: 'Underlaget ändras just nu. Försök igen om en stund.',
}
