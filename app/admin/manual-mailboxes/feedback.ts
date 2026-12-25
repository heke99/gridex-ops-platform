// r4456: 19.4
// Endast kända formulärbesked får följa med i adressen och visas på sidan.
const validation = new Set([
  'Ange ett namn på brevlådan.', 'Ogiltig brevlådetyp.', 'Ogiltig miljö.',
  'Ange en giltig avsändaradress.', 'Ange en giltig svarsadress.',
  'Adressen är konfigurerad för Ediel/EDIFACT och får inte användas som manuell avsändare.',
  'Brevlåda saknas eller är ogiltig.', 'Ogiltig IMAP-port.',
  'IMAP i klartext kan inte väljas; använd IMAPS (993) eller STARTTLS.',
  'IMAP-certifikatverifiering kan inte stängas av.', 'Brevlådan måste använda IMAPS eller STARTTLS.',
  'Ange en hänvisning till en miljövariabel som börjar med env:.',
  'Lösenord får inte sparas i databasen. Ange bara en hänvisning till miljövariabeln.',
])

export function mailboxFeedback(status: string, message: string) {
  if (status === 'success') {
    return message === 'Manuell brevlåda sparad.' || message === 'Manuell brevlåda uppdaterad.'
      ? message : 'Läs in sidan på nytt för att kontrollera brevlådan.'
  }
  if (validation.has(message)) return message
  return 'Ändringen kunde inte bekräftas. Kontrollera brevlådans inställningar och läs in sidan på nytt.'
}
