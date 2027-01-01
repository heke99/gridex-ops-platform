/** Besked efter en makulering. Adressfältet bär koden, aldrig texten. */
export const INVOICE_DRAFT_VOIDED: readonly string[] = ['voided', 'voided_still_held']

export const INVOICE_DRAFT_VOID_MESSAGES: Readonly<Record<string, string>> = {
  voided: 'Utkastet är makulerat och priset är släppt. Beräkna månadens underlag på nytt och förbered sedan fakturorna igen.',
  voided_still_held: 'Utkastet är makulerat, men en annan faktura eller export använder underlaget. Kontrollera den innan månaden räknas om.',
  invoice_rejection_confirmation_required: 'Kontrollera med fakturapartnern att ingen faktura har skapats och bekräfta det i rutan.',
  invoice_rejection_unconfirmed: 'Det går inte att styrka ett entydigt avslag. Utkastet är kvar. Kontakta supporten för avstämning.',
  invoice_draft_void_forbidden: 'Du saknar behörighet att makulera fakturautkast i valt bolag.',
  invoice_draft_void_input_invalid: 'Ange en motivering på 5 till 1000 tecken.',
  invoice_draft_void_not_found: 'Fakturan finns inte i valt bolag.',
  invoice_draft_void_not_draft: 'Fakturan är inte längre ett utkast och kan inte makuleras.',
  invoice_draft_void_use_task: 'Mätvärdena är rättade. Makulera utkastet i uppgiften om det rättade underlaget.',
  invoice_group_issue_period_locked: 'Fakturaperioden är låst. Öppna perioden och makulera sedan utkastet.',
  invoice_group_period_busy: 'Månadens fakturor ändras just nu. Försök igen om en stund.',
  invoice_group_source_busy: 'Underlaget ändras just nu. Försök igen om en stund.',
  invoice_correction_source_busy: 'Underlaget ändras just nu. Försök igen om en stund.',
  protected_customer_handler_required: 'Kundens uppgifter är begränsade. Åtgärden kräver en handläggare med särskild behörighet.',
  corrected_draft_already_sent: 'Fakturan kan ha lämnat systemet och kan inte makuleras.',
  corrected_draft_link_missing: 'Utkastet är inte kopplat till sin fakturarad. Det går därför inte att se om fakturan har skickats, och den makuleras inte. Kontakta supporten.',
  corrected_draft_in_file: 'Fakturan ligger i en fakturafil och kan inte makuleras.',
  corrected_draft_in_group: 'Utkastet är en samlingsfaktura eller prisserie och kan inte makuleras här.',
  corrected_draft_restricted: 'Fakturan är spärrad för granskning (GDPR art. 18). Släpp spärren under Fakturering först.',
}
