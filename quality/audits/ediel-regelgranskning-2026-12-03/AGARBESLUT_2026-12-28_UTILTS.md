# Ägarbeslut om UTILTS till nätägare den 28 december 2026

Ägaren ändrar **B5** (`V55-BESLUT-UTILTS-SMIME`) och därmed tolkningen av **B3** för UTILTS till nätägare. För dessa meddelanden krävs alltid TLS. S/MIME används dessutom endast när bolaget har en registrerad överenskommelse med den aktuella nätägaren. Saknas ett giltigt mottagarcertifikat för ett avtalat utskick stoppas det. Ingen automatisk övergång till enbart TLS får ske.

Generella tekniska regler 24.A rev. 7 § 3.1 s. 20–21 kräver TLS för automatisk svensk SMTP-trafik och medger bilateral överenskommelse för andra meddelanden än PRODAT. PRODAT behåller sitt certifikatkrav och tidigare särskilda kontroller enligt A.3.2.1. Ett misslyckat kataloguppslag ger inget undantag. Kvittenserna CONTRL, APERAK och UTILTS-ERR går med TLS utan S/MIME. Beslutet ändrar inga andra motparter eller behörigheter.

Detta beslut ersätter B5 från den 7 december inom den angivna omfattningen. [Besluten i den låsta v55-exporten](regelmatris-v55/AGARBESLUT_v55.md) ligger kvar som historik. [Regelregistrets tillägg](../../../lib/ediel/rules/overrides/utilts-smime.json) tillämpar ändringen på V55-BESLUT-UTILTS-SMIME.
