# Simulering 2026-12: rapport

Allt är påhittade uppgifter i en avskild lokal miljö. Ingen produktkod, migrering, prov eller CI-fil är ändrad.

## Steg 0: uppsättning (klart)

| Kontroll | Resultat |
|---|---|
| Main som provas | `206e96ead0d924cf971ac67209b93c79149343f1` (sammanslagningen av #1650) |
| `npm ci` | klart utan fel |
| Databas från tomt läge | klart: `scripts/gridex-aud-003-clean-replay.sh` gav PASS, schemats kontrollsumma stämmer |
| Migreringar | 2 168 tidsstämplade filer plus återskapad grund. Skriptet ersätter 17 och utesluter 3 äldre filer enligt repots egen lista. |
| Appen når inte internet | bevisat före första fallet, se nedan |
| Riktiga nycklar i miljön | inga; kommandona startar med tom miljö |

**Så är spärren bevisad.** Alla körningar går genom `miljo/sim-exec.sh`. `miljo/sparr.sh` släpper bara fram lokala portar för databas, app och provbrevlåda. `miljo/bevis-sparr.mjs` gjorde riktiga försök: webb, SMTP 25/465/587, IMAP, Postgres, DNS och den lokala utgående proxyn nekades alla. Lokala tjänster svarade. Databasens container nekades också utåt. Utfall: `bevis/steg0-sparr.txt` och `bevis/steg0-databas.txt`.

**Ersatt lokalt:** e-post går till GreenMail i samma dator. Lås och certifikat är egna provcertifikat.

Facit för alla 20 fall skrevs före körningen: `FACIT-steg1.sv.md`.

## Steg 1: pågår
