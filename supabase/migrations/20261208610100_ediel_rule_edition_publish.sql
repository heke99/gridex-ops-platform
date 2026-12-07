-- Publicerar Ediel-regelregistrets utgåva (genererad, ändra inte för hand).
-- Skapad med: node scripts/generate-ediel-rule-edition-sql.cjs --migration <denna fil>
-- Kontrolleras av: node scripts/generate-ediel-rule-edition-sql.cjs --check
-- BEGIN EDIEL RULE EDITION 431e14335f31eab74326c615bd55a769b05147dc915fef30c5acc6d54796e84f
INSERT INTO gridex_ediel_rules.editions(edition_hash, edition)
SELECT value->>'editionHash', value FROM (SELECT '{"editionHash":"431e14335f31eab74326c615bd55a769b05147dc915fef30c5acc6d54796e84f","regler":{"ACK-FRIST-30MIN":{"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","matrisId":["EIFS-D-01-04-002"],"params":{"enhet":"minuter","langd":30},"sakerhet":"KÄLLA"}]},"Z04L-FRIST":{"perioder":[{"giltigFran":"2026-01-01","giltigTill":"2026-12-30","lage":"logg","matrisId":["P-05","P-05-SVAR","Z04L-Z04LK-CONFIRM-3D","EIFS-D-11-06-001"],"params":{"ankare":"Z03L_LEVERANSTID","ankareSakerhet":"HÄRLEDD","enhet":"kalenderdagar","langd":3,"utlosandeVarianter":["Z03L"]},"sakerhet":"HÄRLEDD"},{"giltigFran":"2026-12-31","giltigTill":null,"lage":"logg","matrisId":["P-05-LUCKA","VD01-CAL","BD-03-LUCKA"],"params":{"ankare":"Z03L_LEVERANSTID","ankareSakerhet":"HÄRLEDD","enhet":"timmar","langd":24,"utlosandeVarianter":["Z03L"]},"sakerhet":"BESLUT"}]}},"schema":"gridex-ediel-rule-edition-v1"}'::jsonb value) edition;
-- END EDIEL RULE EDITION
