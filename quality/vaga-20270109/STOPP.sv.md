# 56. Gemensamt stopp för alla bolag

Det tidigare stoppet i `platform_outbound_state` läses redan vid mejlutskick. En befintlig markering där får varken rensas eller plötsligt gälla alla andra kanaler. Därför lämnas den raden och samtliga bolagsinställningar orörda. Den nya knappen har ett eget läge. Den är av när den införs. Den kan bara stoppa något som annars skulle vara tillåtet.

## Så används knappen

1. Öppna **Starta bolag i drift** som superadministratör i plattformsvyn. Kontrollera både det gemensamma stoppet och mejlspärren.
2. Ange varför stoppet ska ändras, utan kunduppgifter. Bekräfta att det gäller alla bolag. Ett föråldrat formulär nekas.
3. Kontrollera nytt läge och historik. De senaste 20 ändringarna visas med tid, ansvarig och orsak. Alla ändringar sparas tillsammans med det nya läget i samma databastransaktion.
4. Innan stoppet hävs, kontrollera även köer och tidsfrister. Redan överlämnade utskick kan inte tas tillbaka. Väntande försök kan återupptas när övriga villkor är uppfyllda.

## Vad som stoppas

- Vid kontrollen före sändning gäller stoppet mejl, automatiska besked till anslutna tjänster, marknadsmeddelanden inklusive föreskrivna svar samt fakturaexport. Även Ediels gemensamma kontroll för provkörning ger nej under stoppet.
- Databasen kontrollerar även mejltransporten och båda vägarna för att reservera överlämning till Capway. Ett redan påbörjat anrop kan avslutas.
- En tidigare spärr för bolag, kanal eller mejl ligger kvar när det gemensamma stoppet hävs. Kontroll av kundintag och inbjudan har kvar sina egna villkor.

Lägg in 680658 före den nya programversionen. Om stoppets läge inte kan läsas får sändningen inte fortsätta. Kontrollera att knappen är av och att befintliga spärrar är oförändrade. Inga ändringar i drift ingår i denna leverans.

## Vad händer med kön?

En ny anmälan på bolagets hemsida tas emot under ett gemensamt stopp om de vanliga villkoren är uppfyllda. Bekräftelsen får vänta. Mejl, automatiska webbesked och Ediel ligger kvar utan att förbruka försök. Om ett stopp märks först efter att en arbetare tagit en rad kan den lämna tillbaka sitt eget arbete före överlämning. Osäker leverans ska fortfarande utredas.

När stoppet hävs görs vanliga kontroller på nytt. En giltig rad kan då skickas en gång. Exempelvis ska en begäran om underskrift som hunnit gå ut inte skickas. Äldre rader som redan har blockerats eller lämnats till en mottagare startas inte om av införandet.

Även 680664 och 680665 ska ingå före programbytet. De skiljer stoppet från andra hinder vid kontroll av Ediel och mejl. Köproven använder simulerade mottagare.
