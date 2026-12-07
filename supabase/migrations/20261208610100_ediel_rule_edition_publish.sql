-- Publicerar Ediel-regelregistrets utgåva (genererad, ändra inte för hand).
-- Skapad med: node scripts/generate-ediel-rule-edition-sql.cjs --migration <denna fil>
-- Kontrolleras av: node scripts/generate-ediel-rule-edition-sql.cjs --check
-- BEGIN EDIEL RULE EDITION e5b7a50f40b332467e3e69496b71709717caca32bfa44d7fb94641cb889b2dd1
INSERT INTO gridex_ediel_rules.editions(edition_data_hash, edition_hash, edition)
SELECT value->>'editionDataHash', value->>'editionHash', value FROM (SELECT '{"editionDataHash":"e5b7a50f40b332467e3e69496b71709717caca32bfa44d7fb94641cb889b2dd1","editionHash":"83b91a6c9c1fbd896ac92ef96a1c4e356671205b16c4a910228aac2250270926","regler":{"ACK-FRIST-30MIN":{"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"enhet":"minuter","langd":30}}],"utvardering":"frist"},"Z04L-FRIST":{"perioder":[{"giltigFran":"2026-01-01","giltigTill":"2026-12-30","lage":"logg","params":{"ankare":"Z03L_LEVERANSTID","ankareSakerhet":"HÄRLEDD","enhet":"kalenderdagar","langd":3,"utlosandeVarianter":["Z03L"]}},{"giltigFran":"2026-12-31","giltigTill":null,"lage":"logg","params":{"ankare":"Z03L_LEVERANSTID","ankareSakerhet":"HÄRLEDD","enhet":"timmar","langd":24,"utlosandeVarianter":["Z03L"]}}],"utvardering":"frist"}},"schema":"gridex-ediel-rule-edition-v1"}'::jsonb value) edition;
-- END EDIEL RULE EDITION
