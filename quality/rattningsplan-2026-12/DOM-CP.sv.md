# Spår CP: spärrlistor för godkända certifikatutfärdare

## Vad som gäller när en lista har gått ut (SV.03)

Den nya tillitskällan följer samma regel som de två äldre. Källorna säger samma sak.

- **SV.03**, byggplanen avsnitt 8: "Går den inte att hämta gäller C06: sänd med föregående lista och larma. Det är beslutat av bolaget (SV.03)."
- **SV.03**, övergången från R44.4: "beslutat den 21 december 2026. Sändningen fortsätter med föregående spärrlista och larm. Driftsättning godkänns separat."
- **C06**: "Fortsätt sända med föregående lista, även när den har gått ut. Använd bara certifikat som är giltiga och inte finns i listan. Logga listans tid och resultat och larma direkt." Och: "Saknas även en tidigare lista stoppas sändningen."
- **Teknisk Ediel-anvisning 24.A r7, A.3.2.1 s. 44**: "Om det inte går att hämta ny CRL från någon CDP så används närmast föregående CRL, även om dess giltighetstid har gått ut. Detta är en händelse som skall generera ett larm till administratören så att problemet kan åtgärdas."

Den äldre koden, `crlTransportDecision` i `lib/ediel/security/crl/crlRefresh.ts`:

```ts
if (!input.snapshot || !(input.snapshot.thisUpdate.getTime() <= at)) return { action: 'hold', code: 'crl_missing_encrypted_send_stopped' }
return at < input.snapshot.nextUpdate.getTime() ? { action: 'encrypt' } : { action: 'encrypt', previousCrl: true }
```

Samma funktion prövar även den nya källans lista vid varje sändning. Databasen kräver bara att en lista är hämtad och har börjat gälla.

| Läge | Utfall |
|---|---|
| Listan har gått ut | Sändningen fortsätter. Larmet `crl_overdue` kommer direkt, och en påminnelse efter den inställda tiden. |
| Ingen lista har hämtats | Stopp, som tidigare. |
| Certifikatet finns i en hämtad lista | Stopp, även om listan har gått ut. |
| En ny väg ska godkännas | Båda utfärdarnas listor måste gälla just då. |

## Hämtning minst en gång per dygn

Det befintliga jobbet hämtar utfärdarnas listor senast 24 timmar efter den senaste lyckade kontrollen, och som tidigare från tre minuter före listans slut (SV.15). En oförändrad lista är inget fel. En misslyckad förtida hämtning provas igen efter en timme. Den sparade listan används under tiden.

Anvisningen s. 45 säger: "Om giltig CRL ej är inom marginaltiden, dvs CRL är ej på väg att gå ut, skall sökning i katalogen ej ske." Den dagliga hämtningen är en egen driftregel som går längre än så, men bara för en lista som gäller längre än ett dygn. En vanlig lista gäller i 24 timmar enligt A.3.5 och hämtas då redan enligt SV.15.

## Certifikat som byts ut

| Läge | Utfall |
|---|---|
| Ett godkänt certifikat har gått ut, ett annat godkänt gäller | Det utgångna faller bort. Sändningen fortsätter med det andra. |
| Ett nytt certifikat har tillkommit | De godkända används vidare. Det nya används först efter en ny kontroll och ett nytt godkännande. |
| Ett certifikat är spärrat, borttaget eller ändrat före sitt slut | Stopp, som tidigare. |
| Det sista godkända certifikatet går ut inom 14 dagar | Driften får ett larm, och ett till om det går ut. |

Tiden 14 dagar är den befintliga inställningen `critical_days_before_expiry` på certifikatet.

## Vad ändringen efter första granskningen rör

| Fil | Ändring |
|---|---|
| `supabase/migrations/20270120680220_issuer_crl_lists.sql` | Kontrolltid för oförändrad lista, larm enligt SV.03, samma storleksgräns som hämtningen, kontroll av föregående funktioner. |
| `supabase/migrations/20270120680221_registered_recipient_trust.sql` | Se nedan. |
| `supabase/migrations/20270120680222_existing_recipient_receipts.sql` | Bara kontroll av föregående funktioner. |
| `lib/ediel/security/crl/crlFetch.ts`, `crlRefresh.ts`, `issuerLists.ts` | Storleksgräns, daglig hämtning och enklare texter. |
| `lib/ediel/operations/alarmMail.ts` | Texter för larmen. |
| `app/admin/ediel/certificate-trust/platform/recipients/IssuerLists.tsx` | Texter, kontrolltid och "Uppgifter till driften". |
| `docs/production-runbook.md` | Daglig hämtning. |
| `__tests__/ediel-registered-recipient-trust.test.ts`, `ediel-r4456-crl-refresh-times.test.ts`, `ediel-registry-recipient-view.test.ts` | Prov för ändringarna. |

I grenen för flytt av gamla vägar rörs dessutom `supabase/migrations/20270120680225_certificate_route_move.sql`
(det gemensamma låset tas före tabellerna, så att registerimporten inte avbryts) och `RouteMoves.tsx` (länk till verifieringen).

### Varför 680221 omarbetades

1. En utgången spärrlista stoppade all krypterad sändning. Det var en ny hård spärr och stred mot SV.03.
2. Avtrycket byggde på de certifikat som gällde just då. När ett gammalt certifikat gick ut, eller ett nytt kom till,
   stämde det inte längre och hela nätägaren stoppades. Nu bygger det på kvittots uppsättning, och varje godkänt
   certifikat har ett eget avtryck.
3. Ett nyare kvitto som inte var godkänt tog över från det godkända. Nu gäller det godkända kvittot.
4. Inget larm kom innan det sista godkända certifikatet gick ut.

Ingen av migreringarna var driftsatt när de ändrades.

## När en nätägare byter adress

Tidigare fastnade kontrollen för gott: de sparade certifikaten hörde till den gamla adressen, och den nattliga
sökningen hoppade över nätägaren eftersom certifikaten fortfarande gällde.

1. Den nya adressen måste först vara bekräftad i elregistret.
2. Sidan för nätägarnas certifikat visar då nätägaren under "Nätägare som har bytt adress".
3. Superadministratören hämtar certifikatet för den nya adressen. Den sparade uppsättningen blir exakt katalogens svar.
   Certifikat som inte ingår arkiveras. Allt sparas i ett kvitto som inte kan ändras.
4. Sedan krävs den vanliga kontrollen, ett nytt kvitto och ett nytt godkännande. Den gamla vägen öppnas aldrig.

Finns en spärr, en oklar rad eller ett certifikat för den nuvarande adressen erbjuds inget byte. Ger katalogen inget svar ändras inget.
Går adressen tillbaka återtas det arkiverade certifikatet, men bara om inget annat har stoppat det.
Ändringen finns i `20270120680226_recipient_address_change.sql`.
