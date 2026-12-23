export const UNDERLAY_CORRECTION_TASK_TYPE = 'billing_underlay_correction_review'
export type UnderlayCorrectionDecision = 'invoice_stands' | 'credited'
export type UnderlayDecisionReceipt = UnderlayCorrectionDecision | 'credited_rebill'
type CorrectionTask = { task_type: string; status: string; metadata?: Record<string, unknown> | null }

/** Uppgiften gäller ett fakturerat, exporterat eller låst underlag och avgörs av en persons beslut. Beslutet stänger
 * uppgiften i samma steg; uppgifter i metadata räknas inte, eftersom personal kan ändra dem direkt. */
export function needsUnderlayCorrectionDecision(task: CorrectionTask): boolean {
  return task.task_type === UNDERLAY_CORRECTION_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status) &&
    ['invoiced', 'exported', 'locked'].includes(String(task.metadata?.reason))
}

/** Underlaget är en omfakturering som inte är fakturerad: det räknas om på sin egen sida, och då stängs uppgiften. */
export function underlayToRecalculate(task: CorrectionTask): string | null {
  const id = task.metadata?.billingUnderlayId
  return task.task_type === UNDERLAY_CORRECTION_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status) &&
    task.metadata?.reason === 'rebill_recalculate' && typeof id === 'string' ? id : null
}

/** Sidan visar bara dessa besked; adressfältet bär koden, aldrig texten. */
export const UNDERLAY_DECISION_MESSAGES: Readonly<Record<string, string>> = {
  invoice_stands: 'Fakturan står fast. Den rättade uppgiften är avgjord.',
  credited: 'Fakturan är registrerad som krediterad. Beräkna månadens underlag på nytt. Är månaden låst väljer du Fakturera om på fakturan i stället.',
  credited_rebill: 'Fakturan är registrerad som krediterad. Välj Fakturera om på den krediterade fakturan för att fakturera perioden på nytt.',
  billing_correction_decision_invalid: 'Ange en motivering på minst fem tecken. Vid kreditering krävs också kreditfakturans nummer.',
  billing_correction_decision_forbidden: 'Du saknar behörighet att besluta om fakturaunderlag i bolaget.',
  billing_correction_task_not_found: 'Uppgiften hittades inte i bolaget.',
  billing_correction_already_decided: 'Uppgiften är redan avgjord. Ladda om sidan.',
  billing_correction_decision_not_applicable: 'Uppgiften kan inte avgöras med ett fakturabeslut. Ladda om sidan.',
  billing_correction_full_credit_required: 'Fakturan är inte helt krediterad i systemet. Kreditera först det som återstår av fakturan och registrera sedan beslutet.',
  billing_correction_invoice_not_issued: 'Fakturan är inte utfärdad än. Ett utkast med den gamla mängden kan varken stå fast eller krediteras.',
}
