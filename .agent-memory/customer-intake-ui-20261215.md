# Kundregistrering och avtalsutskick — UI-genomgång 2026-12-15

Uppdrag (användaren): granska UI för "Registrera kund", särskilt hur ett avtal skickas ut från registreringen, samt andra admin-UI som ser fel ut. Gren `claude/happy-albattani-uq13mu`, bas main `cd2a1d49`. Ingen Masterplan-regel/-kontrakt berörs; inga #766-claims behövs. Ingen databas-, migrations- eller produktionsändring.

Skill-routing: web-design-guidelines (tillgänglighet/etiketter), systematic-debugging + test-driven-development (bekräftade fel), verification-before-completion (tester/typer/lint), browser-e2e (syntetisk rendering av formuläret). Överhoppat: Supabase/säkerhet/prestanda/Ediel — inga frågor, grants, scheman eller regler ändras.

Bekräftade fel i `components/admin/customers/CustomerIntakeForm.tsx` / `CustomerIntakeEnhancer.tsx`:
- Avtalsmallens sammanfattning och "Fälten nedan fylls nu automatiskt" renderades längst ned i formuläret, efter sektion 7 — fälten låg ovanför.
- Val "Skicka avtal för signering" kunde väljas utan e-post; kunden skapades och länken hoppades tyst över (`no_email`).
- Efter skapande saknades länk till avtalets signeringssida; signeringsutfallet var inbakat i en lång meddelandesträng.
- Ett tiotal fält utan etikett (endast placeholder): priser/avgifter, bindning/uppsägning, grön el-värde, fakturafält, flyttar-från-fält.
- Redundant kryssruta "Nuvarande leverantör är okänd" bredvid listvalet "Okänd nuvarande leverantör" (servern ORar båda).

Ytterligare bekräftade och rättade fel:
- Förbättraren återställde serverns värden vid varje mallbyte efter ett valideringsfel – nytt mallval hoppade tillbaka. Nu en gång per svar.
- Avmarkerad mall lämnade avtalstyp/priser i fälten, så servern skapade ett engångsavtal ändå. Fälten töms nu.
- `setFieldValue` skrev värdet i första radioknappen (t.ex. blev "Skicka för signering" en dubblett av "utkast"). Radio/kryssrutor kryssas nu i stället.
- Kundkortets avtal: råa enumvärden (faktureringssätt, enhet, grön avgift, händelsetyp), engelska etiketter (Override, Auto renew), saknade enheter, oetiketterade kommentarsfält; signeringssidans rubrik "Ingen manuell signering". Avtalsregistret: råa kundtyp/juridik/avtalstyp.

Verifiering (lokalt, Node 22, `xlsx` ej installerat – blockerad värd):
- 30 testfiler / 601 tester gröna (alla som berör ändrade filer), inkl. 2 nya röd→gröna för e-postkravet.
- App-typkontroll 0; testtypkontroll endast 3 `xlsx`-modulfel (miljö); scoped eslint 0; `git diff --check` 0.
- Statiska regressionsskript: oförändrat utfall mot main (5 redan röda med identisk utskrift), RBAC-audit 0.
- Syntetisk webbläsare (Vite-fixtur med stubbade actions, ej live): 24/24 scenarier, 390 px utan overflow, alla kontroller etiketterade, axe WCAG A/AA 0 produktfynd.

Kvar (ej rättat, separat scope): döda `#switch-operations`-länkar (rollberoende mål), ca 25 oetiketterade fält i drift-/plattformssidor, `/admin/outbound/${id}` 404 (plattform), gdpr-tabeller utan overflow.
