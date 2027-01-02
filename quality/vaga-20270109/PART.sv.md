# 58. Part eller ombud på nätägaravtal

Öppna **Avtal → Nätägaravtal och ombud** i valt bolag. Ta fram det undertecknade originalet. Kontrollera nätägare, avtalsnummer och underskriftsdatum. Välj parten själv eller ett ombud, skriv namnet som står i originalet, kryssa i att du har jämfört och bekräfta. Vid fel kan den avtalsansvariga göra om kontrollen. Den gamla uppgiften och den nya sparas i bolagets granskningslogg. Den befintliga nedladdningen av handlingar för plattformens administratörer har oförändrad behörighet.

Bolaget får se sina avtal med läsrätt för avtal. För att bekräfta behövs även rätt att ändra avtal, aktivt medlemskap och rätt bolag valt. Ett pausat bolag eller en gammal version av formuläret stoppas. Även plattformens register visar om uppgiften kommer från samma original. Nätägare och nätägardubbletter ändras inte.

## När systemet fyller i uppgiften

- Bolag, nätägare, avtalstyp, omfattning, avtalsnummer, referens, datum och dokument måste stämma överens. Dokumentet måste ha samma identitet eller samma sökväg för just bolaget och nätägaren.
- Endast en manuellt bekräftad uppgift får användas som källa. Två motstridiga uppgifter ger inget förval. Ett förval får aldrig bli källa för ett annat förval.
- Förval beräknas vid läsning, även för äldre avtal. Därför försvinner de om källan ändras eller arkiveras. Om avtalets original eller parter ändras krävs en ny bekräftelse.
- Saknas underlag för automatisk ifyllnad behöver bolaget kontrollera uppgiften mot originalet. För en manuell bekräftelse krävs datum och antingen dokument eller externt avtalsnummer. Vi granskar inte dokumentinnehåll automatiskt.

**Två passande avtal stoppar fortfarande sändningen.** Uppgiften beskriver endast vem som företräder avtalsparten. Ingen adress, meddelandeväg eller nätägarkod används för att gissa. Ett ombud får ingen behörighet genom registreringen.

## Kontroll

[Databasprovet](../../__tests__/grid-owner-contract-party-sql.test.ts) använder två påhittade bolag och två nätägare. I det ena bolaget finns två aktiva avtal med samma original. Efter olika bekräftelser för dem försvinner det automatiska förvalet på en tredje rad. Det befintliga avtalsvalet svarar fortfarande att fler än ett avtal passar. Provet omfattar även obehörigt bolag, nekad ändringsrätt, saknad bekräftelse, gammal version, ändrad referens och granskningslogg.

[Sidprovet](../../__tests__/grid-owner-contract-party-ui.test.ts) kontrollerar vad som visas för en läsare respektive en avtalsansvarig. Inga verkliga avtal öppnades och inget skickades.
