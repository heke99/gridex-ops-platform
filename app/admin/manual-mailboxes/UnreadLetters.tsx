import type { UnreadLetter } from '@/lib/inbound-mail/unreadManualLetters'

const SHOWN = 20

/** Vilka brev som saknas i OPS och när de prövas igen. */
export default function UnreadLetters({ letters, showSender, now, formatDate }: {
  letters: UnreadLetter[]; showSender: boolean; now: number; formatDate: (value: string) => string
}) {
  if (!letters.length) return null
  const next = (letter: UnreadLetter) => !letter.nextAttemptAt ? 'Inget nytt försök är planerat. Brevlådan måste vara aktiv och verifierad.'
    : Date.parse(letter.nextAttemptAt) <= now ? 'Nytt försök görs vid nästa hämtning.' : `Nästa försök tidigast ${formatDate(letter.nextAttemptAt)}.`
  return (
    <div className="space-y-2">
      <p className="font-bold">{letters.length === 1 ? '1 brev gick inte att läsa.' : `${letters.length} brev gick inte att läsa.`}</p>
      <p>Breven ligger kvar i brevlådan. Öppna dem där om de är brådskande.</p>
      <ul className="space-y-1">
        {letters.slice(0, SHOWN).map(letter => (
          <li key={letter.number}>
            {letter.receivedAt ? `Kom ${formatDate(letter.receivedAt)}` : 'Okänt datum'}
            {showSender ? `, från ${letter.sender ?? 'okänd avsändare'}` : ''}. {next(letter)}
          </li>
        ))}
      </ul>
      {letters.length > SHOWN ? <p>{`Och ${letters.length - SHOWN} brev till.`}</p> : null}
      {showSender ? null : <p>Avsändaren visas inte här, eftersom den kan vara en kund med skyddade uppgifter.</p>}
    </div>
  )
}
