export const UNDERLAY_CORRECTION_TASK_TYPE = 'billing_underlay_correction_review'
export type UnderlayCorrectionDecision = 'invoice_stands' | 'credited'
type CorrectionTask = { task_type: string; status: string; metadata?: Record<string, unknown> | null }

/** Uppgiften gäller ett fakturerat, exporterat eller låst underlag och avgörs av en persons beslut. Beslutet stänger
 * uppgiften i samma steg; uppgifter i metadata räknas inte, eftersom personal kan ändra dem direkt. */
export function needsUnderlayCorrectionDecision(task: CorrectionTask): boolean {
  return task.task_type === UNDERLAY_CORRECTION_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status) &&
    ['invoiced', 'exported', 'locked'].includes(String(task.metadata?.reason))
}

/** Sidan visar bara dessa besked; adressfältet bär koden, aldrig texten. */
export const UNDERLAY_DECISION_MESSAGES: Readonly<Record<string, string>> = {
  invoice_stands: 'Fakturan står fast. Den rättade uppgiften är avgjord.',
  credited: 'Fakturan är registrerad som krediterad. Beräkna månadens underlag på nytt.',
  billing_correction_decision_invalid: 'Ange en motivering på minst fem tecken. Vid kreditering krävs också kreditfakturans nummer.',
  billing_correction_decision_forbidden: 'Du saknar behörighet att besluta om fakturaunderlag i bolaget.',
  billing_correction_task_not_found: 'Uppgiften hittades inte i bolaget.',
  billing_correction_already_decided: 'Uppgiften är redan avgjord. Ladda om sidan.',
  billing_correction_decision_not_applicable: 'Uppgiften kan inte avgöras med ett fakturabeslut. Ladda om sidan.',
  billing_correction_invoice_not_issued: 'Fakturan är inte utfärdad än. Ett utkast med den gamla mängden kan varken stå fast eller krediteras.',
}
