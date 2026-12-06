# Anmärkningar mot byggmatris v54 från jämförelsen

Jämförelsen ändrar inte matrisen (JAMFORELSE_INSTRUKTION §6). Här står de punkter där felkontrollen kom fram till att matrisen bör rättas eller avgränsas. De tas upp i en egen omgång 20, med källkontroll och oberoende granskning, när ägaren säger till.

| # | Rader | Anmärkning | Föreslagen åtgärd |
|---|---|---|---|
| M1 | 70 (C2, sakfråga C2-7111-CONTRL) | Enligt matrisen ska en produktkod i fel komponent (7111, an..3) ge APERAK 41/242. Alla verkliga produktkoder har 4–5 tecken, så ett formatfel uppstår. T 24.A r7 §2.1.2 s. 12–13 säger att CONTRL kontrollerar att dataelementens format stämmer. Negativt CONTRL är därför rätt. | Rätta det förväntade utfallet till negativt CONTRL |
| M2 | 11 (B1, B2 och D, sakfråga V2-316) | Fält 316 i Z14/Z15 är gråmarkerat. "Behöver inte kontrolleras" befriar mottagaren från kontrollen men förbjuder den inte. §2.2 anger 316 som obligatoriskt, så avvisning med 41/316 är tillåten. Matrisen säger "ingen kontroll". | Ändra till "kontroll frivillig, 41/316 tillåtet" |
| M3 | 1 (P26-R4-10-NO-OLD-METER) | Raden säger emot sig själv. Regeln säger 41/225, men kolumnen Förväntat källutfall säger positiv APERAK eftersom fältet är grått. Bilaga 4 s. 125 säger "behöver inte kontrolleras", och det är inget förbud. | Rätta kolumnen till samma utfall som regeln (41/225 tillåtet) |
| M4 | 123 (E, sakfråga E-ALLMAN-APERAK-05B) | Allmän APERAK 05.B för DELFOR/MSCONS ligger utanför rollerna DDQ och DGI. | Flytta till arkivet (UTANFÖR) |
| M5 | 20 (E; sakfrågorna E-AI-NATFALT 17 och E-BI-D06 3) | AI-detalj 12–17 och BI-detalj 6 är nätföretagets sändkrav. Gridex behöver ingen kontroll av dem. | Flytta till UTANFÖR, eller märk som nätets krav |
| M6 | 579 (F; sakfrågorna F-E74 492 och F-S07 87) | E74 och S07 ingår i rollen men är bilaterala. Main hanterar dem medvetet manuellt. I jämförelsen står de som SAKNAS I KODEN med allvarlighet LÅG. | Märk som bilaterala med manuell hantering (beslut AP-B6) |
| M7 | 140 (F, sakfråga F-REGKOD) | Det är nätet som väljer räkneverkskod. Mottagarens kontroll mot strukturinformation (E62) finns redan. | Märk som nätets val. Mottagarregeln står kvar. |
| M8 | 37 (C1, C2 och G; sakfrågorna C1-24H-NAT 29, C2-Z04AD-FRIST 5 och G-Z04L-24H 3) | Sändfristerna för Z04L, Z05L, Z04A och Z04D är nätets skyldighet. För Gridex gäller bara bevakningen. | Skilj nätets frist från Gridex bevakning i raderna |
| M9 | 44 (D, sakfråga V2-ED-UTANFOR) | Energidelning: överlåtarens, organisatörens och nätets skyldigheter. | Flytta till UTANFÖR |
| M10 | 17 (G och D) | 17 masterplan-ID (P-01–P-15 m.fl.) finns också som v54-ID och betyder något annat. Två exempel är masterplan P-05 (fält 314/258) och v54 P-05 (frist för Z04L). | Inför namnrymd för alias (`mp:`) i registret; matrisen behöver inte ändras |

| M11 | 306 (G 174, F 128, E 4) | Provsteg och regler för rollerna nätägare och BRP, samt nätföretagets skyldigheter. Upptäckt vid slutgranskningen. | Flytta till UTANFÖR, eller märk som en annan roll |

Raderna i M1–M5, M7–M9 och M11 är omklassade i jämförelsen (OK eller UTANFÖR-ANM). M6 står som SAKNAS I KODEN med allvarlighet LÅG. Se `FALSKA_POSITIVA.md` och fältet `fp_skal`.
