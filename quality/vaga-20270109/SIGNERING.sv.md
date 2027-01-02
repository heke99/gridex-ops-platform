# 44. Vem får be om underskrift?

Enligt [beslutet i #1655](https://github.com/heke99/gridex-ops-platform/issues/1655#issuecomment-8287589969) får ägare, bolagsansvarig, kundtjänst och kundtjänstchef be om underskrift av ett sparat avtal i sitt bolag. Även plattformens superadministratör har behörighet. [Den nya migreringen](../../supabase/migrations/20270120680651_request_saved_contract_signature.sql) kopplar rätten till de gemensamma rollerna, även för kommande bolag.

Kundkortet visar länken till signering. Ett avtal som saknar färdiga priser eller villkor behöver först färdigställas av en avtalsansvarig. Kunden behöver ha en sparad e-postadress. Den som bara har rätt att begära underskrift kan varken byta mottagare i formuläret eller ange en annan adress vid själva begäran. Rätten medger inte att skapa eller ändra avtal, priser och villkor. Äldre behörighet att skriva och skapa avtal finns kvar.

Samma bolag, kund och avtal måste stämma både när länken beställs och när den förbereds. En avslutad medlem får ingen åtkomst. Kontrollerna av bland annat bolagets status, skyddade uppgifter, anläggning, avsändare, tidigare länk och godkännande av första mejlet står kvar. Provkörningen gör inga utskick.
