# 81. Övervakning av schemalagda körningar

Superadmin ser pågående avbrott på **Systemstatus**. Varje rad namnger en schemalagd körning, anger svensk tid och föreslår nästa steg. För varje schemapost finns ett beständigt tillstånd. Upprepade fel behåller den första feltiden. Ett senare lyckat anrop stänger avbrottet. Svar från äldre anrop skriver inte över ett nyare resultat. Efter [uppgift 90](SAMTIDIGA-JOBB.sv.md) använder panelens larm också den befintliga driftmejlkön.

## När raden visas

- Misslyckat HTTP-svar, delvis misslyckad körning eller undantag visas när kvittot registreras.
- En utebliven körning saknar kvitto. Vyn beräknar första förväntade start efter senaste kvitto i UTC enligt `vercel.json`. För en aldrig startad körning utgår den från när övervakningen aktiverades. Förseningsmarginalen är fem minuter eftersom flera jobb kan ta upp till fem minuter.
- En avbruten körning utan slutkvitto och en misslyckad skrivning av kvittot hanteras som saknat svar. En otillgänglig databas visas som okänd status.
- Vyn visar nuläget när sidan öppnas. Den är inte en historik över redan åtgärdade fel. Läs om sidan för att uppdatera uppgifterna.

De 37 posterna går till 35 olika vägar. Inkorgen för prov hålls skild från inkorgen för drift. Aktörskontrollens båda lägen följs separat. Enbart anrop med rätt schemaadress, giltig schemabehörighet och [schemaläggarens kännetecken](https://vercel.com/docs/schedules/cron-jobs) räknas. Varje väg behåller sin egen behörighetskontroll. Manuella prov får inte dölja en utebliven ordinarie körning.

## Så provas ändringen

`scheduled-job-watch.test.ts` jämför schemat med SQL-registret, de anslutna vägarna och de svenska åtgärderna. Provet kör isolerad PGlite med projektets verkliga rollkontroller. Det kontrollerar sena och dubbla kvitton, återhämtning, avvisad administratör, aldrig startade jobb, månadsskifte, sommartid, söndagsbyte till normaltid och nekad direkt åtkomst. Den riktiga vägen för driftkontroll körs två gånger med simulerat fel. Den renderade panelen ska ha en enda rad med nästa steg. För övriga jobb provas kvittot med syntetiska svar. Ingen verklig schemaläggare, extern tjänst eller leverans ingår.

När ett jobb läggs till behöver det en svensk rubrik och åtgärd i `lib/ops/scheduledJobStatus.ts`, kvitto i vägens GET-funktion och en ny schemapost i en framåtriktad migrering. Den nya postens aktiveringstid hindrar att tidigare perioder felaktigt räknas som missade.

## Lokalt resultat

Med en arbetare och blockerade externa nätanrop gick 303 av 303 prov i nio filer igenom, däribland de 53 nya övervakningsproven. Övriga prov omfattar schemats vägar, behörighet för Ediel, fakturakörningar, bolagsisolering, månadsval och prognoser utan underlag. Typkontrollen för de fyra nya TypeScript-filerna var grön. Kontrollen av alla 2 505 migreringsfiler verifierade summorna. Ingen tidsmätning av hela schemat har gjorts om efter tillägget av ett skrivande databasanrop per jobb.

## Tillägg efter granskning

Ett lyckat HTTP-svar kan innehålla delfel. Granskningen av de 35 vägarna omfattade även sådana svar. Övervakningen läser sammanfattningarna för leveranser till anslutna system, driftlarm, mottagarkontroller och inkommande nätägarsvar. I e-postköerna registreras delfel direkt i körningen när de saknas i det publika svaret. Ett misslyckat eller uppskjutet förberedelsesteg hindrar därför inte att resten av kön behandlas, men avbrottet visas ändå.

I omprovet gick 149 av 149 prov i fem filer igenom, däribland 69 övervakningsprov. De två verkliga kövägarna kördes med simulerad förberedelse och leverans. Delfelen i de övriga vägarna provades med syntetiska sammanfattningar. Ingen förfrågan eller svarstext sparas i övervakningen. Även de fyra ändrade TypeScript-filerna klarade typkontrollen.
