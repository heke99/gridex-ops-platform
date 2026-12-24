-- Energidelning januari till mars 2027 (r4456: SV.10, R5.04, D26, NY.04).
--
-- En begäran om energidelning sänds som Z13V med S17 till och med den 31 mars 2027. S17 visar inte
-- ändamålet, så handläggaren kopplar delningsärendet till tjänsteuppdraget. Ett kopplat uppdrag får
-- sändas först när ärendet är bekräftat med samma startdatum som uppdraget, bolaget har en gällande
-- aktivering för P26, mätningen är per kvart, rollen är känd och starten ligger i fönstret. Från den 1 april krävs Z13S med S19 och
-- begäran hålls. Uppdrag utan koppling påverkas inte.
--
-- Startfönstret (tolkning): tidigast det senaste av tre år bakåt, nätavtalets start och 2027-01-01,
-- senast dagens datum. En framtida start väntar till startdagen. Gränserna läses ur regeln
-- ENERGIDELNING-STARTFONSTER, som publiceras först i filen.
--
-- Backa: ta bort raderna i energy_sharing_service_links, så gäller samma flöde som förut.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $pin$
DECLARE
  v_pin record;
BEGIN
  FOR v_pin IN SELECT * FROM (VALUES
    ('public.ediel_coordinate_service_permission_v1(uuid,uuid,uuid,bigint,text)', 'ad0f00720200fa422982bfc7b74d92d864c3375dcd763c8e5dc603887fde78ee'),
    ('public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid)', '0c6386f1e50f9a48b3e5436644c667a19e8a3af4b98edd9c6c597ebd11afccec'),
    ('gridex_ediel_transport.mutate_before_source_retry_v1(jsonb)', '969bdb3cfa624d51daf32ef20c6977c6ae571db4eae122060ebf4ba0c5a1791f'),
    ('public.gridex_sharing_start_basis_v1(uuid,uuid)', 'f609397e83c90d2371374c353e8ed9d488a0c5d6a2d13e693ea1feffc2ce43f4'),
    ('public.gridex_sharing_start_candidates_v1(integer)', 'cbb98239b026335167dbb466d2d895ff7ce26dc604046661f15540ba495dec95'),
    ('public.gridex_energy_sharing_register_v1(uuid,uuid,text,timestamptz,date,text)', 'c9fd6866f117197907e4c359041094b8047757c339fdc7bae17828a45ed88d8f')
  ) AS pins(signature, body_hash) LOOP
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_catalog.pg_proc p WHERE p.oid = v_pin.signature::regprocedure)
       IS DISTINCT FROM v_pin.body_hash THEN
      RAISE EXCEPTION 'energy_sharing_prerequisite_changed:%', v_pin.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$pin$;

-- 1. Regelutgåvan -------------------------------------------------------------------------------
-- BEGIN EDIEL RULE EDITION e2f0de37e524f1f8df007e64922d31c4022691d3b4fb8705adae426374b4109f
INSERT INTO gridex_ediel_rules.editions(edition_data_hash, edition_hash, edition)
SELECT value->>'editionDataHash', value->>'editionHash', value FROM (SELECT '{"editionDataHash":"e2f0de37e524f1f8df007e64922d31c4022691d3b4fb8705adae426374b4109f","editionHash":"f84da7cd419d4952d542bace7d807c6668ac2db95a37238fd84128f30a9484b2","fullDataHash":"ba97b9c0d1ac59589fbcc8d1724321fbdf36da1b92a7df44932e74eed08eba69","regler":{"ACK-FRIST-30MIN":{"helgflytt":"ingen","kategori":"kvittens","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"enhet":"minuter","langd":30}}],"scope":{"familj":["CONTRL","APERAK","UTILTS_ERR"],"meddelanden":["CONTRL","APERAK","UTILTS ERR"],"riktning":"bada","roller":["DDQ","DGI","OMBUD"]},"steg":"kvittens","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"kvitteradAt"},"vidFel":{"beskrivning":"Ingen kvittenskod skickas för en överskriden frist; avvikelsen loggas för uppföljning.","typ":"IGNORE"}},"AGT-OMTEST-FRIST":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"ankare":"GODKANNANDE_BORTFALLET","enhet":"kalenderdagar","langd":14}}],"scope":{"familj":["PRODAT","UTILTS"],"meddelanden":["AKTORSTEST"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"godkandAt","villkor":[]},"vidFel":{"beskrivning":"Ingen kvittenskod. Meddelandetypen är Under test tills ett nytt godkännande är registrerat med bevis.","typ":"IGNORE"}},"AI-LISTA-TACKNING":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"X","plats":"LIN","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["AI"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["AI"]},"steg":"bevakning","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"Ingen kvittens; luckan bevakas och ny begäran övervägs.","typ":"IGNORE"}},"ANVISAD-INFO-FRIST":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":"2026-01-01","giltigTill":"2027-06-30","lage":"manuell","params":{"ankare":"Z04A_REGISTRERAD","ankareSakerhet":"HÄRLEDD","enhet":"kalenderdagar","langd":0,"upprepningManader":3}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["Z04A"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"informeradAt","villkor":[]},"vidFel":{"beskrivning":"Ingen kvittenskod. Utebliven information: skicka den omgående och registrera utskicket.","typ":"IGNORE"}},"BRP-BORTFALL-FRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":"2027-01-01","giltigTill":null,"lage":"aktiv","params":{"ankare":"FORSTA_UNDERRATTELSE","ankareSakerhet":"KÄLLA","enhet":"arbetsdagar","langd":10,"takEnhet":"kalenderdagar","takLangd":15}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z09"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z09B"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"aterstalldAt"},"vidFel":{"beskrivning":"Ingen kvittenskod. Utan återställt balansansvar efter fristen anvisar den systemansvariga en annan elleverantör (lag 2026:1282 16 §); kontakta balansansvarig och nätet omgående.","typ":"IGNORE"}},"CONTRL-FRIST-3MIN":{"helgflytt":"ingen","kategori":"kvittens","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"enhet":"minuter","langd":3}}],"scope":{"familj":["CONTRL"],"meddelanden":["CONTRL"],"riktning":"bada","roller":["DDQ","DGI","OMBUD"]},"steg":"kvittens","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"kvitteradAt"},"vidFel":{"beskrivning":"Ingen kvittenskod skickas för en överskriden normalfrist; avvikelsen mäts och loggas för uppföljning.","typ":"IGNORE"}},"CONTRL-VERSION":{"helgflytt":null,"kategori":"version","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"versioner":["EDIEL2"]}}],"scope":{"familj":["CONTRL"],"meddelanden":["CONTRL"],"riktning":"bada","roller":["DDQ","DGI","OMBUD"]},"steg":"kvittens","utvardering":{"typ":"version"},"vidFel":{"beskrivning":"Ingen kvittenskod från denna regel.","typ":"IGNORE"}},"E73-INTERN-SVARSFRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"enhet":"arbetsdagar","langd":5}}],"scope":{"familj":["UTILTS"],"meddelanden":["E73","E74"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"svarAt"},"vidFel":{"beskrivning":"Intern påminnelse och larm; ingen kvittens.","typ":"IGNORE"}},"E73-SVAR-DATA":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"245","plats":"DTM+324","saknas":"fel"}}],"scope":{"familj":["UTILTS"],"meddelanden":["E73"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"bevakning","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"Begäran registreras som besvarad utan (alla) data, larm går och delperioderna efterfrågas igen.","typ":"IGNORE"}},"E73-TIDIGAST-FRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"enhet":"arbetsdagar","langd":5}}],"scope":{"familj":["UTILTS"],"meddelanden":["E73"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"]},"steg":"sandning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"e73KoadAt"},"vidFel":{"beskrivning":"Ingen kvittenskod. Före den tidigaste dagen köas ingen E73; begäran görs vid nästa körning.","typ":"IGNORE"}},"ENERGIDELNING-STARTFONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":"2027-01-01","giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":-3,"enhet":"ar"},"golv":"2027-01-01","till":{"antal":0,"enhet":"kalenderdagar"}}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z13"],"riktning":"skickar","roller":["DGI"],"varianter":["Z13V","Z13S"]},"steg":"sandning","utvardering":{"datum":"startdatum","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Begäran sänds inte förrän starten ligger i fönstret.","typ":"IGNORE"}},"KVITTENS-PATAL-FRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"enhet":"arbetsdagar","langd":3}}],"scope":{"familj":["PRODAT","UTILTS"],"meddelanden":["PRODAT","UTILTS"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"patalAt"},"vidFel":{"beskrivning":"Ingen kvittenskod: larm om påtalet inte gjorts i tid.","typ":"IGNORE"}},"PRODAT-MOTT-205-FRAMTID":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"205","plats":"DTM+137"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"205","plats":"DTM+137"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z02L","Z02LK","Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z05-Z25","Z05C","Z05L","Z05LK","Z06E","Z06F","Z06G","Z10M","Z14N","Z14V","Z14VH","Z15C","Z15V","Z15VH"]},"steg":"validering","utvardering":{"kontroll":"inteEfter","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 205: Felaktigt Meddelandedatum <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-208-FEL-MOTTAGARE":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"208","plats":"NAD","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT"],"riktning":"tar_emot","roller":["OMBUD"]},"steg":"kvittens","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK (BGM 27) från ombudet med ERC 42 och A904 208 per anläggning.","kod":"42","typ":"ERC"}},"PRODAT-MOTT-214-POSITIV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"214","plats":"CCI+Z02/CAV:3"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"214","plats":"CCI+Z02/CAV:3"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z06E","Z06F","Z06G","Z10M"]},"steg":"validering","utvardering":{"kontroll":"storreAnNoll","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 214: Felaktigt Konstant för mätare <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-217-EN-CAV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2027-03-31","lage":"logg","params":{"falt":"217","max":1,"plats":"CCI+Z04/CAV"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"217","max":1,"plats":"CCI+Z04/CAV"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10","PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 217: Fältet anges mer än en gång","kod":"42","typ":"ERC"}},"PRODAT-MOTT-217-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z01","Z02","Z03","Z04"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z01","Z02","Z03","Z04"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z06","PRODAT Z10","PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z02L","Z02LK","Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z06E","Z10M","Z14V","Z14VH"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 217: Felaktigt Mätmetod <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-218-POSITIV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"218","plats":"CCI+Z05/CAV:3"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"218","plats":"CCI+Z05/CAV:3"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z06E","Z06F","Z06G","Z10M"]},"steg":"validering","utvardering":{"kontroll":"storreAnNoll","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 218: Felaktigt Antal siffror, mätare <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-220-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"220","plats":"CCI+Z09/CAV:0","tillatna":["P","A"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"220","plats":"CCI+Z09/CAV:0","tillatna":["P","A"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z06E","Z06F","Z06G"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 220: Felaktigt Prioritet <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-222-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"222","plats":"CCI+Z12/CAV:3","tillatna":["D","W","M","Q","Y"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"222","plats":"CCI+Z12/CAV:3","tillatna":["D","W","M","Q","Y"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10","PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z06E","Z06F","Z06G","Z10M","Z14V","Z14VH"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 222: Felaktigt Rapporteringsfrekvens <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-227-KUNDID":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"227","format":{"1/260":"fodelsedatum","SE1/260":"orgnr","SE2/260":"personnummer"},"plats":"NAD+UD"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"227","format":{"1/260":"fodelsedatum","SE1/260":"orgnr","SE2/260":"personnummer"},"plats":"NAD+UD"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z02L","Z02LK","Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z05-Z25","Z05C","Z05L","Z05LK","Z06E","Z14V","Z14VH","Z15C","Z15V","Z15VH"]},"steg":"validering","utvardering":{"kontroll":"kundId","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 227: Felaktigt kund-id <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-227-Z06E-KRAV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"227","plats":"NAD+UD","saknas":"fel"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"227","plats":"NAD+UD","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z06"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z06E"]},"steg":"validering","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 41 med A904 227: Kund-id saknas","kod":"41","typ":"ERC"}},"PRODAT-MOTT-233-LIKA-209":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"annanPlats":"LIN:3:0","annatFalt":"209","falt":"233","plats":"NAD+IT"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"annanPlats":"LIN:3:0","annatFalt":"209","falt":"233","plats":"NAD+IT"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z02L","Z02LK","Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z05-Z25","Z05C","Z05L","Z05LK","Z06E","Z06F","Z06G","Z14V","Z14VH"]},"steg":"validering","utvardering":{"kontroll":"likaMed","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 233: Felaktigt Anläggnings-id <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-242-EN-CAV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2027-03-31","lage":"logg","params":{"falt":"242","max":1,"plats":"CCI+Z14/CAV"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"242","max":1,"plats":"CCI+Z14/CAV"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10","PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 242: Fältet anges mer än en gång","kod":"42","typ":"ERC"}},"PRODAT-MOTT-242-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"242","plats":"CCI+Z14/CAV:3","tillatna":["L633Q","L634Q","L635Q","L636Q","L637Q","L638Q","L639Q","L640Q","L641Q","L642Q","L651Q","L652Q","L653Q","L654Q","L917","6109","6113"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"242","plats":"CCI+Z14/CAV:3","tillatna":["L633Q","L634Q","L635Q","L636Q","L637Q","L638Q","L639Q","L640Q","L641Q","L642Q","L651Q","L652Q","L653Q","L654Q","L917","6109","6113"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z06E","Z06F","Z06G","Z10M"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 242: Felaktigt Produktkod <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-254-EN-CAV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2027-03-31","lage":"logg","params":{"falt":"254","max":1,"plats":"CCI+Z15/CAV"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"254","max":1,"plats":"CCI+Z15/CAV"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10","PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 254: Fältet anges mer än en gång","kod":"42","typ":"ERC"}},"PRODAT-MOTT-254-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"254","plats":"CCI+Z15/CAV:0","tillatna":["Z31","Z32"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"254","plats":"CCI+Z15/CAV:0","tillatna":["Z31","Z32"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z06E","Z10M"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 254: Felaktigt Avräkningsmetod <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-258-EXTRA":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"aktiv","params":{"extra":"ignoreras","falt":"258","plats":"LIN:4:1","saknas":"inget_fel"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"aktiv","params":{"extra":"ignoreras","falt":"258","plats":"LIN:4:1","saknas":"inget_fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z15C","Z15V","Z15VH"]},"steg":"validering","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"Extra information i ett oanvänt fält ger ingen negativ kvittens.","typ":"IGNORE"}},"PRODAT-MOTT-260-FORMAT":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"260","monster":"^[0-9A-ZÅÄÖ]{3}$","plats":"RFF+Z05"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"260","monster":"^[0-9A-ZÅÄÖ]{3}$","plats":"RFF+Z05"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z02L","Z02LK","Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z05-Z25","Z05C","Z05L","Z05LK","Z06E","Z06F","Z06G","Z10M","Z14V","Z14VH","Z15C","Z15V","Z15VH"]},"steg":"validering","utvardering":{"kontroll":"monster","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 260: Felaktigt Nätområdesid <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-310-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"310","plats":"CCI+Z17/CAV:0","tillatna":["Z41"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"310","plats":"CCI+Z17/CAV:0","tillatna":["Z41"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z05LK","Z06E"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 310: Felaktigt Kundstatus <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-311-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"311","plats":"UNB:7:0","tillatna":["23-DDQ-PRODAT","23-DGI-PRODAT","27-DDQ-PRODAT"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"311","plats":"UNB:7:0","tillatna":["23-DDQ-PRODAT","23-DGI-PRODAT","27-DDQ-PRODAT"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z02L","Z02LK","Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z05-Z25","Z05C","Z05L","Z05LK","Z06E","Z06F","Z06G","Z10M","Z14N","Z14V","Z14VH","Z15C","Z15V","Z15VH"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 311: Felaktigt Application Reference <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-313-KRAV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"aktiv","params":{"falt":"313","plats":"BGM:4","saknas":"inget_fel"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"aktiv","params":{"falt":"313","plats":"BGM:4","saknas":"inget_fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z02L","Z02LK","Z04-Z25","Z04A","Z04C","Z04D","Z04L","Z04LK","Z05-Z25","Z05C","Z05L","Z05LK","Z06E","Z06F","Z06G","Z10M","Z14N","Z14S","Z14V","Z14VH","Z15C","Z15S","Z15V","Z15VH"]},"steg":"validering","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"Saknat 313 är inget fel; APERAK sänds ändå (T 24.A r7 §2.2 s. 18; rättelsepost K-01).","typ":"IGNORE"}},"PRODAT-MOTT-319-EN-REFERENS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"319","max":1,"plats":"RFF+Z07"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"319","max":1,"plats":"RFF+Z07"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04D"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 319: Felaktigt Referens till anläggning <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-319-SKILD-FRAN-209":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"annanPlats":"LIN:3","annatFalt":"209","falt":"319","plats":"RFF+Z07"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"annanPlats":"LIN:3","annatFalt":"209","falt":"319","plats":"RFF+Z07"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z04D"]},"steg":"validering","utvardering":{"kontroll":"skildFran","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 319: Felaktigt Referens till anläggning <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-321-Z14VH-KRAV":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"321","plats":"DTM+91","saknas":"fel"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"321","plats":"DTM+91","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z14VH"]},"steg":"validering","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 41 med A904 321: Rapportslutdatum saknas","kod":"41","typ":"ERC"}},"PRODAT-MOTT-506-FEL":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"manuell","params":{"falt":"506","monster":"^[0-9]{13}$","plats":"CCI+Z14/CAV:4"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"manuell","params":{"falt":"506","monster":"^[0-9]{13}$","plats":"CCI+Z14/CAV:4"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z14V","Z14VH"]},"steg":"validering","utvardering":{"kontroll":"monster","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 506: Felaktigt Produkt id (Energiprodukt) <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-506-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"manuell","params":{"falt":"506","plats":"CCI+Z14/CAV:4","saknas":"fel"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"manuell","params":{"falt":"506","plats":"CCI+Z14/CAV:4","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z14V","Z14VH"]},"steg":"validering","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 41 med A904 506: Produkt id (Energiprodukt) saknas","kod":"41","typ":"ERC"}},"PRODAT-MOTT-513-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"513","plats":"CCI+Z22/CAV:0","tillatna":["E17","E18","E19"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"513","plats":"CCI+Z22/CAV:0","tillatna":["E17","E18","E19"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z14"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z14V","Z14VH"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 513: Felaktigt Riktning (Typ av anläggning) <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-FTX-HUVUD-MAX":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2027-03-31","lage":"logg","params":{"falt":"301","max":1,"plats":"FTX@huvud"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"301","max":1,"plats":"FTX@huvud"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.","typ":"IGNORE"}},"PRODAT-MOTT-FTX-SG8-MAX":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2027-03-31","lage":"logg","params":{"falt":"303","max":1,"plats":"FTX"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"303","max":1,"plats":"FTX"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.","typ":"IGNORE"}},"PRODAT-MOTT-KORRELATION-ORIGINAL":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"226","plats":"RFF+LI","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"affarsbeslut","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 226 för objektet.","kod":"42","typ":"ERC"}},"PRODAT-MOTT-L654Q-START":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":null,"lage":"logg","params":{"falt":"242","fran":{"L654Q":"2026-10-01"},"plats":"CCI+Z14/CAV:3"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04","PRODAT Z06","PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"produktFranDatum","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 242: Felaktigt Produktkod <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-SG4-MAX":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2027-03-31","lage":"logg","params":{"falt":"SG4","max":2,"plats":"NAD@huvud"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"SG4","max":2,"plats":"NAD@huvud"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.","typ":"IGNORE"}},"PRODAT-MOTT-SG6-MAX":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2027-03-31","lage":"logg","params":{"falt":"SG6","max":1,"plats":"RFF@huvud"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"SG6","max":1,"plats":"RFF@huvud"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02","PRODAT Z04","PRODAT Z05","PRODAT Z06","PRODAT Z10","PRODAT Z14","PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.","typ":"IGNORE"}},"PRODAT-MOTT-Z05H-FALTFEL":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"X","plats":"LIN","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z05"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["Z05H","Z05-Z25"]},"steg":"kvittens","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 41 eller 42 med A904 för det belagda fältet.","kod":"42","typ":"ERC"}},"PRODAT-MOTT-Z06-210-DATUM":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"210","plats":"DTM+92"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"210","plats":"DTM+92"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z06"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z06E","Z06F","Z06G"]},"steg":"validering","utvardering":{"kontroll":"giltigtDatum","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 210: Felaktigt Avtal, startdatum <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-Z06-217-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"aktiv","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z01","Z02","Z03","Z04"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"aktiv","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z01","Z02","Z03","Z04"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z06"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z06F","Z06G"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 217: Felaktigt Mätmetod <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-Z06-242-PRODUKTTABELL":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":null,"lage":"aktiv","params":{"alltidTillatna":{"217":["Z02"]},"falt":"242","giltiga":{"217":["Z01","Z02","Z03","Z04"],"254":["Z31","Z32"]},"plats":"CCI+Z14/CAV:3","tabell":{"L633Q":{"217":["Z04"],"254":["Z32"]},"L634Q":{"217":["Z04"],"254":["Z32"]},"L635Q":{"217":["Z04"],"254":["Z32"]},"L636Q":{"217":["Z04"],"254":["Z32"]},"L637Q":{"217":["Z04"],"254":["Z32"]},"L638Q":{"217":["Z04"],"254":["Z32"]},"L639Q":{"217":["Z04"],"254":["Z32"]},"L640Q":{"217":["Z04"],"254":["Z32"]},"L641Q":{"217":["Z04"],"254":["Z32"]},"L642Q":{"217":["Z04"],"254":["Z32"]},"L651Q":{"217":["Z04"],"254":["Z32"]},"L652Q":{"217":["Z04"],"254":["Z32"]},"L653Q":{"217":["Z04"],"254":["Z32"]},"L654Q":{"217":["Z04"],"254":["Z32"]},"L917":{"217":["Z01","Z04"],"254":["Z31"]}}}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z06"],"riktning":"bada","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"produkttabell","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 242: Felaktigt Produktkod <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-Z06-254-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"aktiv","params":{"falt":"254","plats":"CCI+Z15/CAV:0","tillatna":["Z31","Z32"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"aktiv","params":{"falt":"254","plats":"CCI+Z15/CAV:0","tillatna":["Z31","Z32"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z06"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z06F","Z06G"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 254: Felaktigt Avräkningsmetod <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-Z10-216-KLOCKSLAG":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"216","klockslag":"0000","plats":"DTM+157"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"216","klockslag":"0000","plats":"DTM+157"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z10M"]},"steg":"validering","utvardering":{"kontroll":"klockslag","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 216: Felaktigt Giltighetsdatum – giltig from <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-Z10-224-225":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"annanPlats":"RFF+Z02","annatFalt":"225","falt":"224","plats":"RFF+MG"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"annanPlats":"RFF+Z02","annatFalt":"225","falt":"224","plats":"RFF+MG"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"],"varianter":["Z10M"]},"steg":"validering","utvardering":{"kontroll":"skildFran","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 224: Felaktigt Mätarnummer <värde>","kod":"42","typ":"ERC"}},"PRODAT-MOTT-Z15C-693-ORIGINAL":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"annanPlats":"DTM+693","annatFalt":"326","falt":"326","plats":"DTM+693"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z15"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"affarsbeslut","utvardering":{"kontroll":"likaMed","typ":"faltkontroll"},"vidFel":{"beskrivning":"Ingen avvisning; avvikelsen går till handläggning (F-014).","typ":"IGNORE"}},"PRODAT-SAND-226-ENTYDIG":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"226","max":1,"plats":"RFF+LI"}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"226","max":1,"plats":"RFF+LI"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z08","PRODAT Z09"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z08H","Z09B"]},"steg":"sandning","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"Ingen kvittenskod: meddelandet stoppas före kön när regeln blir aktiv.","typ":"IGNORE"}},"PRODAT-SAND-Z03-217-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z03","Z04"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z03","Z04"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z03"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"],"varianter":["Z03-Z25","Z03C","Z03L","Z03LK"]},"steg":"sandning","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 217: Motparten avvisar en ogiltig kod","kod":"42","typ":"ERC"}},"PRODAT-SAND-Z09-217-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z04"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"217","plats":"CCI+Z04/CAV:0","tillatna":["Z04"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z09"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"],"varianter":["Z09F","Z09G"]},"steg":"sandning","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 217: Motparten avvisar en ogiltig kod","kod":"42","typ":"ERC"}},"PRODAT-SAND-Z13-222-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"222","plats":"CCI+Z12/CAV:3","tillatna":["D","W","M","Q","Y"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"222","plats":"CCI+Z12/CAV:3","tillatna":["D","W","M","Q","Y"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z13"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"],"varianter":["Z13V","Z13VH"]},"steg":"sandning","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 222: Motparten avvisar en ogiltig kod","kod":"42","typ":"ERC"}},"PRODAT-SAND-Z13-506-KOD":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"falt":"506","plats":"CCI+Z14/CAV:4","tillatna":["8716867000030"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"logg","params":{"falt":"506","plats":"CCI+Z14/CAV:4","tillatna":["8716867000030"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z13"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"],"varianter":["Z13V","Z13VH"]},"steg":"sandning","utvardering":{"kontroll":"kodlista","typ":"faltkontroll"},"vidFel":{"beskrivning":"ERC 42 med A904 506: Motparten avvisar en ogiltig kod","kod":"42","typ":"ERC"}},"PRODAT-VERSION-MOTTAG":{"helgflytt":null,"kategori":"version","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"logg","params":{"versioner":["E2SE6A"]}},{"giltigFran":"2027-04-01","giltigTill":"2027-04-14","lage":"logg","params":{"versioner":["E2SE7A","E2SE6A"]}},{"giltigFran":"2027-04-15","giltigTill":null,"lage":"logg","params":{"versioner":["E2SE7A"]}}],"scope":{"familj":["PRODAT","APERAK"],"meddelanden":["PRODAT","APERAK"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"typ":"version"},"vidFel":{"beskrivning":"APERAK med BGM 27, ERC 42, A904 312 och A905 ”Felaktigt Version <värde>” (Svk13).","kod":"42","typ":"ERC"}},"PRODAT-VERSION-SAND":{"helgflytt":null,"kategori":"version","kraverBilateral":false,"perioder":[{"giltigFran":"2026-04-01","giltigTill":"2027-03-31","lage":"aktiv","params":{"anvisning":"26-A","faltmatris":"certifierad","revision":4,"versioner":["E2SE6A"]}},{"giltigFran":"2027-04-01","giltigTill":null,"lage":"aktiv","params":{"anvisning":"27-A","faltmatris":"certifierad","revision":1,"versioner":["E2SE7A"]}}],"scope":{"familj":["PRODAT","APERAK"],"meddelanden":["PRODAT","APERAK"],"riktning":"skickar","roller":["DDQ","DGI","OMBUD"]},"steg":"sandning","utvardering":{"typ":"version"},"vidFel":{"beskrivning":"Ingen kvittenskod. Ett meddelande med annan version byggs inte.","typ":"IGNORE"}},"SISTAHAND-Z04A-FONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":"2027-07-01","giltigTill":null,"lage":"manuell","params":{"fran":{"antal":1,"enhet":"kalenderdagar"},"till":null}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["Z04A"]},"steg":"bevakning","utvardering":{"datum":"sanddag","referens":"inflyttsdag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Ett för tidigt Z04A för sistahand utreds manuellt.","typ":"IGNORE"}},"UPPSAGNING-ANMALAN-FRIST":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":"2027-01-01","giltigTill":null,"lage":"manuell","params":{"ankare":"UPPSAGNING_GJORD","ankareSakerhet":"KÄLLA","enhet":"kalenderdagar","langd":0}}],"scope":{"familj":["PRODAT"],"meddelanden":["ANMALAN UPPSAGNING"],"riktning":"skickar","roller":["DDQ","OMBUD"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"anmaldAt","villkor":[]},"vidFel":{"beskrivning":"Ingen kvittenskod. Saknad anmälan efter fristen: anmäl omgående och spara kvitto med tidsstämpel (Svk37).","typ":"IGNORE"}},"UTILTS-KVITTENS-PER-ORIGINAL":{"helgflytt":null,"kategori":"kvittens","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"X","max":1,"plats":"IDE"}}],"scope":{"familj":["UTILTS"],"meddelanden":["UTILTS"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"kvittens","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"Ingen felkod: kvittenserna grupperas per original när regeln blir aktiv.","typ":"IGNORE"}},"UTILTS-MOTT-202-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"202","koder":["E30","E31","E66","E72","E73","E74","S01","S02","S03","S04","S05","S06","S07","ERR"],"niva":"huvud","utdrag":{"element":1,"komponent":0,"segment":"BGM"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["UTILTS"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 202 för okänd dokumentkod.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-203-UNIK":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"203","max":1,"plats":"BGM"}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"maxAntal","typ":"faltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 203.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-206-SVENSK-OFFSET":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"206","koder":["+0100"],"niva":"huvud","utdrag":{"namngivet":"svenskAvsandareOffset"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["UTILTS"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 206.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-208-FEL-MOTTAGARE":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"208","plats":"NAD","saknas":"fel"}}],"scope":{"familj":["UTILTS"],"meddelanden":["UTILTS"],"riktning":"tar_emot","roller":["OMBUD"]},"steg":"kvittens","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK (BGM 313) från ombudet med ERC 42 och A904 208 på meddelandenivå.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-223-3055":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"223","koder":["260"],"niva":"transaktion","utdrag":{"del":"huvud","element":3,"komponent":2,"kval":{"element":1,"komponent":0,"varde":"7"},"segment":"STS"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 223 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-223-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"223","koder":["E03","E20","E23","E24","E25","E43","E44","E64","E67","E77","E88","Z01"],"niva":"transaktion","utdrag":{"del":"huvud","element":3,"komponent":0,"kval":{"element":1,"komponent":0,"varde":"7"},"segment":"STS"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 223 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-254-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"254","koder":["E01","E02"],"niva":"transaktion","utdrag":{"efterCci":"E02","element":1,"komponent":0,"segment":"CAV"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S03","S05"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 254 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-254-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"254","niva":"transaktion","utdrag":{"efterCci":"E02","element":1,"komponent":0,"segment":"CAV"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S03"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 254 för transaktionen.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-264-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"264","koder":["KWH","KVR","KVA","KWT","MAW","3B","GWH","K3","MWH","E08","MQH","MTQ","E46","D90","P1","HTZ"],"niva":"transaktion","utdrag":{"del":"huvud","element":3,"komponent":0,"kval":{"element":1,"komponent":0,"varde":"AAZ"},"segment":"MEA"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 264 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-311-BPI":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"311","koderPerTyp":{"E31":["23-DDQ-E31-S","23-DDK-E31-S","23-DDX-E31-S"],"E66":["23-DEA-E66-S","23-DEA-E66-T","23-DDQ-E66-S","23-DDQ-E66-T","23-DEC-E66-S","23-DEC-E66-T","23-DGI-E66-S","23-DGI-E66-T","23-DDK-E66-S","23-DDK-E66-T","23-PQ-E66-T","23-EZ-E66-T"],"S02":["23-DDQ-S02-S"],"S03":["23-DDQ-S03-S","23-DDK-S03-S","23-DDX-S03-S"],"S05":["23-DDQ-S05-S","23-DDQ-S05-A01","23-DDQ-S05-A05","23-DDQ-S05-A06","23-DDQ-S05-A08","23-DDQ-S05-A17","23-DDQ-S05-A27","23-DDQ-S05-A40","23-DDQ-S05-A47","23-DDQ-S05-A51","23-DDQ-S05-A52","23-DDQ-S05-Z05"],"S07":["23-DDQ-S07-S","23-DDQ-S07-T","23-DEC-S07-S","23-DEC-S07-T","23-DDK-S07-S","23-DDK-S07-T"]},"niva":"huvud","utdrag":{"element":7,"komponent":0,"segment":"UNB"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 311 för en otillåten Application Reference.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-311-ROLL":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"311","niva":"huvud","utdrag":{"namngivet":"bpiRollMot509"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"lika","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 311 när 311 och 509 var för sig är giltiga men oförenliga (lucka L-Svk24, tillfälligt val).","kod":"42","typ":"ERC"}},"UTILTS-MOTT-311-UPPLOSNING":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"311","niva":"transaktion","par":[["T","806"],["T","804"],["S","802"],["S","801"]],"utdrag":{"namngivet":"bpiSuffixMotUpplosning"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"tillatnaPar","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 311 för BPI som bryter mot upplösningen (Gridex tolkning i Svk30-LUCKA).","kod":"42","typ":"ERC"}},"UTILTS-MOTT-312-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"312","koder":["E5SE5A"],"niva":"huvud","utdrag":{"element":2,"komponent":4,"segment":"UNH"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 312 för otillåten version.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-313-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"falt":"313","koder":["AB","NA"],"niva":"huvud","utdrag":{"element":4,"komponent":0,"segment":"BGM"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 313 för en otillåten kod i BGM/4343.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-502-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"falt":"502","koder":["E02","E03","E04"],"niva":"huvud","utdrag":{"element":2,"komponent":0,"segment":"MKS"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 502.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-502-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"falt":"502","niva":"huvud","utdrag":{"element":2,"komponent":0,"segment":"MKS"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 41 och A904 502.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-502-TYP":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"502","koderPerTyp":{"E31":["E02","E03"],"E66":["E02","E03"],"S02":["E04"],"S03":["E04"],"S05":["E03"],"S07":["E03"]},"niva":"huvud","utdrag":{"element":2,"komponent":0,"segment":"MKS"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 och A904 502 för skede som inte passar typen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-506-3055":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"506","koder":["9"],"niva":"transaktion","utdrag":{"element":3,"komponent":3,"segment":"LIN"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 506 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-506-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"506","koder":["8716867000016","8716867000023","8716867000030","8716867000047","8716867000054","8716867000061","8716867000078","8716867000085","8716867000139","8716867000146","5410000100016","7331507000013","7331507000020","7331507000051"],"niva":"transaktion","utdrag":{"element":3,"komponent":0,"segment":"LIN"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 506 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-507B-VILLKOR":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"507b","niva":"transaktion","utdrag":{"namngivet":"villkor507b"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["S03","E31"],"riktning":"tar_emot","roller":["DDQ","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"lika","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 507b.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-508-PAR":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"508","niva":"transaktion","par":[["801","1"],["802","1"],["804","1"],["806","15"],["806","60"]],"utdrag":{"namngivet":"upplosning"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"tillatnaPar","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 508 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-509-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"509","niva":"huvud","utdrag":{"namngivet":"underordnadRoll"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 41 och A904 509.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-511-7143":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"511","koder":["PC","PT","OT","LOD","BAP"],"niva":"transaktion","utdrag":{"element":[2,3,4,5,6],"komponent":1,"segment":"PIA"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S03","S05"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 511 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-512-FRAMTID":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"512","niva":"transaktion","utdrag":{"del":"huvud","komponent":1,"kval":{"element":1,"komponent":0,"varde":"597"},"segment":"DTM"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E66","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"ejFramtid","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 512 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-513-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"513","niva":"transaktion","utdrag":{"efterCci":"E12","element":1,"komponent":0,"segment":"CAV"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S03","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 513 för transaktionen.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-514-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"514","niva":"transaktion","utdrag":{"element":2,"komponent":0,"segment":"SEQ"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 514 för transaktionen.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-530A-FRAMTID":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"530a","niva":"transaktion","utdrag":{"del":"observation","efterQty":"220","komponent":1,"kval":{"element":1,"komponent":0,"varde":"597"},"segment":"DTM"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E66","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"ejFramtid","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 530a för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-530B-FRAMTID":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"530b","niva":"transaktion","utdrag":{"del":"observation","efterQty":"42","komponent":1,"kval":{"element":1,"komponent":0,"varde":"597"},"segment":"DTM"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E66"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"ejFramtid","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 530b för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-532-FRAMTID":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"532","niva":"transaktion","utdrag":{"del":"huvud","komponent":1,"kval":{"element":1,"komponent":0,"varde":"368"},"segment":"DTM"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S02","S03","S05"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"ejFramtid","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 532 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-532-PERIODSLUT":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"532","niva":"transaktion","utdrag":{"namngivet":"periodslutMot532"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["S05"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"inteSenareAn","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"UTILTS-ERR med avvisningsorsak E50 i fält 531 för transaktionen (U 25.A-5 Bilaga 2 s. 130).","kod":"E50","typ":"531"}},"UTILTS-MOTT-E10-OKAND":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"209","koder":["KAND"],"niva":"transaktion","utdrag":{"namngivet":"anlaggningKand"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["S02","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"UTILTS-ERR med avvisningsorsak E10 i fält 531 för transaktionen (U 25.A-5 Bilaga 2 s. 130).","kod":"E10","typ":"531"}},"UTILTS-MOTT-E47-BYTE":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"210","koder":["BYTE"],"niva":"transaktion","utdrag":{"namngivet":"pagaendeByte"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["S02"],"riktning":"tar_emot","roller":["DDQ","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"UTILTS-ERR med avvisningsorsak E47 i fält 531 för transaktionen.","kod":"E47","typ":"531"}},"UTILTS-MOTT-E50-LEVERANS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"245","niva":"transaktion","utdrag":{"namngivet":"leveransperiod"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E66"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"inomPeriod","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"UTILTS-ERR med avvisningsorsak E50 i fält 531 för transaktionen (U 25.A-5 Bilaga 2 s. 130–131).","kod":"E50","typ":"531"}},"UTILTS-MOTT-E87-ANTAL":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"515","niva":"transaktion","utdrag":{"namngivet":"observationerMotPeriod"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S03","S02"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"lika","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"UTILTS-ERR med avvisningsorsak E87 i fält 531 för transaktionen.","kod":"E87","typ":"531"}},"UTILTS-MOTT-E98-AGGREGAT":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2026-09-30","lage":"logg","params":{"falt":"516","koder":["EJ_NEGATIV"],"niva":"transaktion","utdrag":{"namngivet":"negativKvantitet"}}},{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"516","koder":["RATT_TECKEN"],"niva":"transaktion","utdrag":{"energi":{"E31":{"falt":"516","kval":"136","minus":[39,40,45,46,52,55,56,57,60,61,119,122],"plus":[33,34,35,36,37,38,41,42,43,44]},"S03":{"falt":"515","kval":"135","minus":[48,51,59,115,118],"plus":[]},"S05":{"falt":"516","kval":"136","minus":[58],"plus":[]}},"katalogSha256":"53034f2fd3de416a84f755b454fc72378930126446909cee5eae968111db816b","namngivet":"aggregatTecken"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S03","S05"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"UTILTS-ERR med avvisningsorsak E98 i fält 531 för transaktionen.","kod":"E98","typ":"531"}},"UTILTS-MOTT-ERR-504-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"504","niva":"transaktion","utdrag":{"namngivet":"errOriginalReferens"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["ERR"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 504 för transaktionen.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-ERR-528-KOD":{"helgflytt":null,"kategori":"kodlista","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"528","koder":["41"],"niva":"transaktion","utdrag":{"element":2,"komponent":0,"kval":{"element":1,"komponent":0,"varde":"E01"},"segment":"STS"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["ERR"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 42 och A904 528 för transaktionen.","kod":"42","typ":"ERC"}},"UTILTS-MOTT-ERR-529-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"529","niva":"transaktion","utdrag":{"element":1,"komponent":1,"kval":{"element":1,"komponent":0,"varde":"TN"},"segment":"RFF"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["ERR"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 529 för transaktionen.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-ERR-531-SAKNAS":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"531","niva":"transaktion","utdrag":{"element":3,"komponent":0,"kval":{"element":1,"komponent":0,"varde":"E01"},"segment":"STS"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["ERR"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"obligatorisk","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 531 för transaktionen.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-PRODUKT-262":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"262","niva":"transaktion","utdrag":{"faltNr":"262","namngivet":"produktIdentitet"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S03","S05"],"riktning":"tar_emot","roller":["DDQ","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"lika","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 262 när produkten kräver fältet.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-PRODUKT-510":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"510","niva":"transaktion","utdrag":{"faltNr":"510","namngivet":"produktIdentitet"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","S03","S05"],"riktning":"tar_emot","roller":["DDQ","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"lika","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt APERAK med ERC 41 och A904 510 när produkten kräver fältet.","kod":"41","typ":"ERC"}},"UTILTS-MOTT-S02-AVTAL":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"207","koder":["AVTAL"],"niva":"huvud","utdrag":{"namngivet":"bilateraltAvtal"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["S02"],"riktning":"tar_emot","roller":["DDQ","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Positiv APERAK; prognosen hålls i karantän och larm går (beslut E31).","typ":"IGNORE"}},"UTILTS-MOTT-S02-NEGATIV":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"515","koder":["EJ_NEGATIV"],"niva":"transaktion","utdrag":{"namngivet":"negativKvantitet"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["S02"],"riktning":"tar_emot","roller":["DDQ","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Ingen felkod; prognosen blir inte gällande och larm går (Svk31).","typ":"IGNORE"}},"UTILTS-MOTT-S02-TOLV-MANADER":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"falt":"515","koderPerTyp":{"S02":["12"]},"niva":"transaktion","utdrag":{"namngivet":"antalObservationer"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["S02"],"riktning":"tar_emot","roller":["DDQ","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"kodlista","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"UTILTS-ERR med avvisningsorsak E87 i fält 531 för transaktionen.","kod":"E87","typ":"531"}},"UTILTS-MOTT-UNH-KATALOG":{"helgflytt":null,"kategori":"falt","kraverBilateral":false,"perioder":[{"giltigFran":"2026-10-01","giltigTill":null,"lage":"logg","params":{"falt":"UNH/S009","niva":"huvud","par":[["0065","UTILTS"],["0052","D"],["0054","02B"],["0051","UN"]],"utdrag":{"namngivet":"unhKatalog"}}}],"scope":{"familj":["UTILTS"],"meddelanden":["E31","E66","S02","S03","S05","S07"],"riktning":"tar_emot","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"kontroll":"tillatnaPar","typ":"utiltsfaltkontroll"},"vidFel":{"beskrivning":"Negativt huvud-APERAK med ERC 42 för fel meddelandeidentitet i UNH (matrisen anger inget fältnummer, \"-\").","kod":"42","typ":"ERC"}},"UTILTS-VERSION":{"helgflytt":null,"kategori":"version","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":"2026-09-30","lage":"aktiv","params":{"anvisning":"25-A-3","mottagAnvisningar":["25-A-3"],"versioner":["E5SE5A"]}},{"giltigFran":"2026-10-01","giltigTill":"2026-10-14","lage":"aktiv","params":{"anvisning":"25-A-5","mottagAnvisningar":["25-A-5","25-A-3"],"versioner":["E5SE5A"]}},{"giltigFran":"2026-10-15","giltigTill":null,"lage":"aktiv","params":{"anvisning":"25-A-5","mottagAnvisningar":["25-A-5"],"versioner":["E5SE5A"]}}],"scope":{"familj":["UTILTS","UTILTS_ERR","APERAK"],"meddelanden":["UTILTS","UTILTS ERR","APERAK"],"riktning":"bada","roller":["DDQ","DGI","OMBUD"]},"steg":"validering","utvardering":{"typ":"version"},"vidFel":{"beskrivning":"Ingen kvittenskod från denna regel; avvisning av otillåten UTILTS-version (fel-ID F-312) hör till UTILTS-mottagningen.","typ":"IGNORE"}},"Z02-SVAR-FRIST":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"ankare":"Z01_SANDTID","ankareSakerhet":"HÄRLEDD","enhet":"minuter","langd":30,"utlosandeVarianter":["Z01L","Z01LK"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z02"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["Z02L","Z02LK"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"z02MottagenAt","villkor":[{"falt":"utlosandeVariant","iParam":"utlosandeVarianter"}]},"vidFel":{"beskrivning":"Ingen kvittenskod. Uteblivet Z02 efter fristen larmas av Gridex bevakning (TM-Z02).","typ":"IGNORE"}},"Z03C-SANDFONSTER-L":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":4,"enhet":"kalenderdagar"},"till":null}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z03"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z03C"]},"steg":"sandning","utvardering":{"datum":"leveransstart","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Efter fristen skickas återtagandet ändå omedelbart så långt det går (TF-05).","typ":"IGNORE"}},"Z03C-SANDFONSTER-LK":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":0,"enhet":"kalenderdagar"},"till":null}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z03"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z03C"]},"steg":"sandning","utvardering":{"datum":"leveransstart","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Efter fristen skickas återtagandet ändå omedelbart så långt det går (TF-05).","typ":"IGNORE"}},"Z03L-SANDFONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":14,"enhet":"kalenderdagar"},"till":{"antal":14,"enhet":"manader"}}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z03"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z03L"]},"steg":"sandning","utvardering":{"datum":"leveransstart","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Utanför fönstret sänds inte Z03L; operatören väljer en annan leveransstart.","typ":"IGNORE"}},"Z03LK-SANDFONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":0,"enhet":"kalenderdagar"},"till":{"antal":14,"enhet":"manader"}}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z03"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z03LK"]},"steg":"sandning","utvardering":{"datum":"leveransstart","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Utanför fönstret sänds inte Z03LK.","typ":"IGNORE"}},"Z04L-FRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":"2026-01-01","giltigTill":"2026-12-30","lage":"aktiv","params":{"ankare":"Z03L_LEVERANSTID","ankareSakerhet":"HÄRLEDD","enhet":"kalenderdagar","langd":3,"utlosandeVarianter":["Z03L"]}},{"giltigFran":"2026-12-31","giltigTill":null,"lage":"aktiv","params":{"ankare":"Z03L_LEVERANSTID","ankareSakerhet":"HÄRLEDD","enhet":"timmar","langd":24,"utlosandeVarianter":["Z03L"]}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z04"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["Z04L"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"z04lMottagenAt","villkor":[{"falt":"utlosandeVariant","iParam":"utlosandeVarianter"},{"falt":"z03lStatus","lika":"aktiv"}]},"vidFel":{"beskrivning":"Ingen kvittenskod. Uteblivet Z04L efter fristen: kontakta nätet omgående (bygghandbok 13_Z04, rad 59).","typ":"IGNORE"}},"Z06F-MATMETOD-FRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"ankare":"Z09F_FULLSTANDIG_MOTTAGEN","ankareSakerhet":"HÄRLEDD","enhet":"kalenderdagar","langd":40}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z06"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["Z06F"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"z06fMottagenAt"},"vidFel":{"beskrivning":"Ingen kvittenskod. Uteblivet Z06F efter fristen larmas av Gridex bevakning (TM-METHOD40).","typ":"IGNORE"}},"Z08H-SANDFONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":0,"enhet":"kalenderdagar"},"till":null}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z08"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z08H"]},"steg":"sandning","utvardering":{"datum":"startdatum","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Efter hävningsdagen sänds ingen Z08H; ärendet går till manuell hantering.","typ":"IGNORE"}},"Z09FG-SANDFONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":0,"enhet":"kalenderdagar"},"till":null}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z09"],"riktning":"skickar","roller":["DDQ","OMBUD"],"varianter":["Z09F","Z09G"]},"steg":"sandning","utvardering":{"datum":"startdatum","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Ett retroaktivt datum sänds inte; ärendet går till manuell hantering.","typ":"IGNORE"}},"Z10M-FRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"ankare":"MATARBYTESDAG","ankareSakerhet":"KÄLLA","enhet":"arbetsdagar","langd":10}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z10"],"riktning":"tar_emot","roller":["DDQ","OMBUD"],"varianter":["Z10M"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"z10mMottagenAt"},"vidFel":{"beskrivning":"Ingen kvittenskod. Uteblivet Z10M efter fristen: kontakta nätet.","typ":"IGNORE"}},"Z13-KUNDINFO-MINASIDOR":{"helgflytt":null,"kategori":"process","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"manuell","params":{"falt":"X","plats":"LIN","saknas":"fel"}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z13"],"riktning":"skickar","roller":["DGI","OMBUD"],"varianter":["Z13V","Z13VH"]},"steg":"affarsbeslut","utvardering":{"kontroll":"krav","typ":"faltkontroll"},"vidFel":{"beskrivning":"Ingen Ediel-effekt: handläggaren informerar kunden.","typ":"IGNORE"}},"Z13-UPPREPNING-FRIST":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"enhet":"kalenderdagar","langd":21}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z13"],"riktning":"skickar","roller":["DGI","OMBUD"],"varianter":["Z13V","Z13VH","Z13S"]},"steg":"sandning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"nyZ13At"},"vidFel":{"beskrivning":"Ingen kvittenskod. Inom fristen sänds ingen ny Z13; begäran hålls tills fristen löpt ut.","typ":"IGNORE"}},"Z13V-STARTFONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":-3,"enhet":"ar"},"till":{"antal":0,"enhet":"kalenderdagar"}}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z13"],"riktning":"skickar","roller":["DGI","OMBUD"],"varianter":["Z13V"]},"steg":"sandning","utvardering":{"datum":"startdatum","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Utanför fönstret sänds inte Z13V.","typ":"IGNORE"}},"Z13VH-PERIODFONSTER":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"fran":{"antal":-3,"enhet":"ar"},"till":{"antal":-1,"enhet":"kalenderdagar"}}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z13"],"riktning":"skickar","roller":["DGI","OMBUD"],"varianter":["Z13VH"]},"steg":"sandning","utvardering":{"datum":"startdatum","referens":"sanddag","typ":"datumfonster"},"vidFel":{"beskrivning":"Ingen kvittenskod. Utanför fönstret sänds inte Z13VH.","typ":"IGNORE"}},"Z14-326-TREVECKOR":{"helgflytt":"ingen","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"logg","params":{"enhet":"kalenderdagar","langd":21}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z14"],"riktning":"tar_emot","roller":["DGI","OMBUD"],"varianter":["Z14V","Z14VH"]},"steg":"affarsbeslut","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"godkandAt"},"vidFel":{"beskrivning":"Teknisk positiv kvittens; inget giltigt tillstånd, handläggning och ny begäran (D11).","typ":"IGNORE"}},"Z14-SVAR-FRIST":{"helgflytt":"sfs1930_173","kategori":"frist","kraverBilateral":false,"perioder":[{"giltigFran":null,"giltigTill":null,"lage":"aktiv","params":{"ankare":"Z13_SANDTID","ankareSakerhet":"HÄRLEDD","enhet":"kalenderdagar","langd":21}}],"scope":{"familj":["PRODAT"],"meddelanden":["PRODAT Z14"],"riktning":"tar_emot","roller":["DGI","OMBUD"],"varianter":["Z14V","Z14VH","Z14N"]},"steg":"bevakning","utvardering":{"kontroll":"kontrolleradAt","typ":"frist","utford":"z14MottagenAt"},"vidFel":{"beskrivning":"Ingen kvittenskod. Uteblivet Z14 efter fristen larmas av Gridex bevakning (TM-ESCO21).","typ":"IGNORE"}}},"schema":"gridex-ediel-rule-edition-v1"}'::jsonb value) edition;
-- END EDIEL RULE EDITION

-- Samma prövning som lib/ediel/energySharing/startWindow.ts. p_start är dagen i fält 302 (UTC+1)
-- och p_day är dagens datum i Sverige. Okänd start på nätavtalet släpps.
CREATE FUNCTION public.gridex_energy_sharing_start_window_v1(p_start date, p_day date, p_network_start date) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
DECLARE
  -- Före ikraftträdandet gäller regelns första period, så att en start i januari kan sparas i december.
  v_at timestamptz := (greatest(p_day, DATE '2027-01-01') + TIME '12:00') AT TIME ZONE 'UTC';
  v_from jsonb;
  v_to jsonb;
  v_send date;
  v_earliest date;
BEGIN
  IF p_start IS NULL OR p_day IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_day) OR NOT isfinite(coalesce(p_network_start, p_day)) THEN
    RAISE EXCEPTION 'energy_sharing_start_window_input_invalid' USING ERRCODE = '22023';
  END IF;
  v_from := gridex_ediel_rules.param('ENERGIDELNING-STARTFONSTER', 'fran', v_at);
  v_to := gridex_ediel_rules.param('ENERGIDELNING-STARTFONSTER', 'till', v_at);
  IF v_to ->> 'enhet' IS DISTINCT FROM 'kalenderdagar' OR v_from ->> 'enhet' NOT IN ('kalenderdagar', 'manader', 'ar') THEN
    RAISE EXCEPTION 'energy_sharing_start_window_rule_invalid' USING ERRCODE = '55000';
  END IF;
  v_send := greatest(p_day, p_start - (v_to ->> 'antal')::integer);
  v_earliest := greatest((v_send + CASE v_from ->> 'enhet'
      WHEN 'ar' THEN make_interval(years => (v_from ->> 'antal')::integer)
      WHEN 'manader' THEN make_interval(months => (v_from ->> 'antal')::integer)
      ELSE make_interval(days => (v_from ->> 'antal')::integer) END)::date,
    (gridex_ediel_rules.param('ENERGIDELNING-STARTFONSTER', 'golv', v_at) #>> '{}')::date, p_network_start);
  RETURN jsonb_build_object('result', CASE WHEN p_start < v_earliest THEN 'outside' WHEN v_send > p_day THEN 'wait' ELSE 'ok' END,
    'earliest', v_earliest, 'sendDay', CASE WHEN p_start >= v_earliest THEN v_send END);
END;
$$;

-- 2. Kopplingen mellan delningsärende och tjänsteuppdrag ------------------------------------------
CREATE TABLE public.energy_sharing_service_links (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  company_id uuid NOT NULL,
  case_id uuid NOT NULL,
  assignment_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  -- Startdagens senaste försök, och varför det hölls. Tomt när begäran gick iväg.
  last_attempt_at timestamp with time zone,
  last_hold text[],
  -- Ett uppdrag gäller ett ärende. Ett ärende kan få ett nytt uppdrag när det gamla har upphört.
  CONSTRAINT energy_sharing_service_links_assignment_key UNIQUE (company_id, assignment_id),
  -- Kopplingen gallras med ärendet, som punkterna.
  CONSTRAINT energy_sharing_service_links_case_fkey FOREIGN KEY (company_id, case_id)
    REFERENCES public.energy_sharing_cases(company_id, id) ON DELETE CASCADE,
  CONSTRAINT energy_sharing_service_links_assignment_fkey FOREIGN KEY (company_id, assignment_id)
    REFERENCES public.ediel_service_assignments(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX energy_sharing_service_links_case_idx ON public.energy_sharing_service_links (company_id, case_id);
ALTER TABLE public.energy_sharing_service_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.energy_sharing_service_links FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.energy_sharing_service_links FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.energy_sharing_service_links TO authenticated, service_role;
CREATE POLICY energy_sharing_service_links_company_read ON public.energy_sharing_service_links
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY energy_sharing_service_links_company_guard ON public.energy_sharing_service_links
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
CREATE POLICY energy_sharing_service_links_permission_fence ON public.energy_sharing_service_links
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));
CREATE POLICY protected_customer_select_guard ON public.energy_sharing_service_links AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))));
CREATE POLICY protected_customer_update_guard ON public.energy_sharing_service_links AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT (case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('energy_sharing_service_links', 'tenant', 'Kopplar ett ärende om energidelning till ett tjänsteuppdrag i samma bolag; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261230600000')
ON CONFLICT (table_name) DO NOTHING;

-- Ärendets anläggningar hos samma kund och nätföretag, med roll (NY.04). Andra kunders punkter i
-- delningen räknas inte. "own" är null när kunden eller nätföretaget är okänt.
CREATE FUNCTION public.gridex_energy_sharing_own_points_v1(p_company_id uuid, p_case_id uuid)
    RETURNS TABLE(metering_point_id text, point_type text, valid_from date, valid_to date, own boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT p.metering_point_id, p.point_type, p.valid_from, p.valid_to,
      CASE WHEN p.metering_point_id = c.metering_point_id THEN true
        WHEN site.customer_id <> c.customer_id OR site.grid_owner <> main.grid_owner THEN false
        ELSE site.customer_id = c.customer_id AND site.grid_owner = main.grid_owner END
    FROM public.energy_sharing_cases c
    JOIN public.energy_sharing_case_points p ON p.company_id = c.company_id AND p.case_id = c.id
    LEFT JOIN LATERAL (SELECT m.customer_id, coalesce(m.grid_owner_ediel_id, g.ediel_id) AS grid_owner
      FROM public.metering_points m LEFT JOIN public.grid_owners g ON g.id = m.grid_owner_id
      WHERE m.company_id = c.company_id AND p.metering_point_id IN (m.ediel_metering_point_id, m.metering_point_id, m.meter_point_id)
      ORDER BY m.archived_at NULLS FIRST, m.id LIMIT 1) site ON true
    LEFT JOIN LATERAL (SELECT coalesce(m.grid_owner_ediel_id, g.ediel_id) AS grid_owner
      FROM public.metering_points m LEFT JOIN public.grid_owners g ON g.id = m.grid_owner_id
      WHERE m.company_id = c.company_id AND c.metering_point_id IN (m.ediel_metering_point_id, m.metering_point_id, m.meter_point_id)
      ORDER BY m.archived_at NULLS FIRST, m.id LIMIT 1) main ON true
   WHERE c.company_id = p_company_id AND c.id = p_case_id
$$;

-- Fält 513: tar emot = E17, delar = E18, båda hos nätföretaget = E19. Null när rollen är okänd.
CREATE FUNCTION public.gridex_energy_sharing_direction_v1(p_company_id uuid, p_case_id uuid, p_day date) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT CASE WHEN NOT coalesce(bool_or(p.metering_point_id = c.metering_point_id), false) THEN NULL
      WHEN bool_or(p.own AND p.point_type = 'uttag') AND bool_or(p.own AND p.point_type = 'inmatning') THEN 'E19'
      -- En punkt med okänd kund eller okänt nätföretag kan ändra svaret.
      WHEN bool_or(p.own IS NULL) THEN NULL
      WHEN bool_or(p.own AND p.point_type = 'uttag') THEN 'E17'
      WHEN bool_or(p.own AND p.point_type = 'inmatning') THEN 'E18' END
    FROM public.energy_sharing_cases c
    CROSS JOIN LATERAL public.gridex_energy_sharing_own_points_v1(c.company_id, c.id) p
   WHERE c.company_id = p_company_id AND c.id = p_case_id
     AND p.valid_from <= p_day AND (p.valid_to IS NULL OR p.valid_to >= p_day)
$$;

-- Samma bolag, kund, miljö och anläggning, och löpande begäran (V). S18 används aldrig för delning.
CREATE FUNCTION public.gridex_energy_sharing_link_fits_v1(p_case public.energy_sharing_cases, p_assignment public.ediel_service_assignments) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT coalesce(p_case.company_id = p_assignment.company_id AND p_case.customer_id = p_assignment.customer_id
    AND p_assignment.mode = 'V' AND p_case.metering_point_id = ANY (p_assignment.object_ids)
    AND p_assignment.object_ids <@ (ARRAY[p_case.metering_point_id] || ARRAY(
      SELECT p.metering_point_id FROM public.gridex_energy_sharing_own_points_v1(p_case.company_id, p_case.id) p WHERE p.own))
    AND p_assignment.environment = (SELECT CASE WHEN bool_and(m.is_test_data) THEN 'test' WHEN NOT bool_or(m.is_test_data) THEN 'production' END
      FROM public.metering_points m WHERE m.company_id = p_case.company_id AND m.archived_at IS NULL
        AND p_case.metering_point_id IN (m.ediel_metering_point_id, m.metering_point_id, m.meter_point_id)), false)
$$;

-- Nätavtalets start ur uppdragets styrkta underlag. Null när den är okänd eller inte entydig; en
-- begäran utan entydigt underlag hålls ändå av tidskvittot.
CREATE FUNCTION public.gridex_energy_sharing_network_start_v1(p_company_id uuid, p_assignment_id uuid) RETURNS date
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT CASE WHEN count(DISTINCT e.permission_network_contract_start) = 1 THEN min(e.permission_network_contract_start) END
    FROM public.ediel_service_assignments a
    JOIN public.ediel_service_evidence e ON e.company_id = a.company_id AND e.assignment_id = a.id
   WHERE a.company_id = p_company_id AND a.id = p_assignment_id AND e.kind = 'dso_contract' AND e.status = 'verified'
     AND e.approved_assignment_version = a.scope_basis_version AND gridex_ediel_services.review_current_v1(e) IS TRUE
$$;
CREATE FUNCTION public.gridex_energy_sharing_case_network_start_v1(p_company_id uuid, p_case_id uuid) RETURNS date
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT max(public.gridex_energy_sharing_network_start_v1(l.company_id, l.assignment_id))
    FROM public.energy_sharing_service_links l WHERE l.company_id = p_company_id AND l.case_id = p_case_id
$$;

-- 3. Prövningen av ett kopplat uppdrag ------------------------------------------------------------
-- Null när uppdraget inte är kopplat. Annars 'authorized' eller 'held' med allt som saknas.
CREATE FUNCTION public.gridex_energy_sharing_request_state_v1(p_company_id uuid, p_assignment_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_case public.energy_sharing_cases%ROWTYPE;
  v_assignment public.ediel_service_assignments%ROWTYPE;
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_start date;
  v_window jsonb;
  v_send date;
  v_direction text;
  v_missing text[] := '{}';
BEGIN
  SELECT c.* INTO v_case FROM public.energy_sharing_service_links l
    JOIN public.energy_sharing_cases c ON c.company_id = l.company_id AND c.id = l.case_id
   WHERE l.company_id = p_company_id AND l.assignment_id = p_assignment_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT a.* INTO STRICT v_assignment FROM public.ediel_service_assignments a WHERE a.company_id = p_company_id AND a.id = p_assignment_id;
  -- Fält 302 har fast normaltid (UTC+1). Dagen jämförs med dagens datum i Sverige.
  v_start := (v_assignment.data_start AT TIME ZONE INTERVAL '01:00')::date;
  BEGIN
    v_window := public.gridex_energy_sharing_start_window_v1(v_start, v_day, public.gridex_energy_sharing_network_start_v1(p_company_id, p_assignment_id));
  EXCEPTION WHEN data_exception THEN
    -- Ett orimligt datum håller den egna begäran. Det får inte stoppa svepet för andra bolag.
    v_window := '{"result":"outside","sendDay":null}'::jsonb;
  END;
  v_send := coalesce((v_window ->> 'sendDay')::date, v_day);
  v_direction := public.gridex_energy_sharing_direction_v1(p_company_id, v_case.id, v_send);

  IF v_case.status <> 'bekraftad' THEN v_missing := array_append(v_missing, 'energy_sharing_case_not_confirmed'); END IF;
  -- Mätvärden begärs från den dag delningen börjar, varken tidigare eller senare.
  IF v_case.sharing_start_date IS NULL THEN v_missing := array_append(v_missing, 'energy_sharing_case_start_missing');
  ELSIF v_case.sharing_start_date IS DISTINCT FROM v_start THEN v_missing := array_append(v_missing, 'energy_sharing_case_start_mismatch'); END IF;
  IF NOT public.gridex_energy_sharing_link_fits_v1(v_case, v_assignment) THEN v_missing := array_append(v_missing, 'energy_sharing_link_scope_mismatch'); END IF;
  IF v_window ->> 'result' = 'outside' THEN v_missing := array_append(v_missing, 'energy_sharing_start_outside_window'); END IF;
  IF v_window ->> 'result' = 'wait' THEN v_missing := array_append(v_missing, 'energy_sharing_waiting_for_start_day'); END IF;
  IF public.gridex_ediel_smode_effective_v1(v_send::timestamp AT TIME ZONE 'Europe/Stockholm') THEN
    -- D26, D27: från den 1 april 2027 används Z13S med S19.
    v_missing := array_append(v_missing, 'sharing_s19_required');
  ELSE
    -- Aktiveringen måste gälla den dag begäran sänds.
    SELECT x.* INTO v_activation FROM public.ediel_energy_sharing_s_activations x
      WHERE x.company_id = p_company_id AND x.environment = v_assignment.environment AND x.edition = 'P26'
        AND x.revoked_at IS NULL AND x.effective_from <= v_send
        AND public.gridex_ediel_smode_version_tested_v1(x.tested_association_code, (v_send + TIME '12:00') AT TIME ZONE 'Europe/Stockholm')
      ORDER BY x.effective_from DESC, x.id LIMIT 1;
    IF NOT FOUND THEN v_missing := array_append(v_missing, 'energy_sharing_activation_required'); END IF;
  END IF;
  -- Bara mätvärden per kvart.
  IF (SELECT array_agg(DISTINCT e.permission_requested_method) FROM public.ediel_service_evidence e
       WHERE e.company_id = p_company_id AND e.assignment_id = p_assignment_id AND e.kind = 'end_user_contract' AND e.status = 'verified'
         AND e.approved_assignment_version = v_assignment.scope_basis_version) IS DISTINCT FROM ARRAY['Z04'] THEN
    v_missing := array_append(v_missing, 'energy_sharing_quarter_metering_required');
  END IF;
  IF v_direction IS NULL THEN v_missing := array_append(v_missing, 'energy_sharing_role_unknown'); END IF;

  RETURN jsonb_build_object('status', CASE WHEN cardinality(v_missing) = 0 THEN 'authorized' ELSE 'held' END, 'missing', to_jsonb(v_missing),
    'caseId', v_case.id, 'environment', v_assignment.environment, 'startDate', v_start, 'sendDay', v_window -> 'sendDay',
    'installationDirection', v_direction, 'dgiEdielId', v_activation.dgi_ediel_id);
END;
$$;

-- Har uppdragets Z13 lämnat utkastet prövas den inte igen här; svar och omfrågor går som vanligt.
CREATE FUNCTION public.gridex_energy_sharing_requested_v1(p_company_id uuid, p_assignment_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (SELECT FROM gridex_service_permission.origins o JOIN public.ediel_messages m ON m.company_id = o.company_id AND m.id = o.message_id
    WHERE o.company_id = p_company_id AND o.assignment_id = p_assignment_id AND o.message_code = 'Z13' AND m.status <> 'draft')
$$;
CREATE FUNCTION public.gridex_energy_sharing_request_gate_v1(p_company_id uuid, p_assignment_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT CASE WHEN public.gridex_energy_sharing_requested_v1(l.company_id, l.assignment_id) THEN jsonb_build_object('status', 'requested', 'caseId', l.case_id)
      ELSE public.gridex_energy_sharing_request_state_v1(l.company_id, l.assignment_id) END
    FROM public.energy_sharing_service_links l WHERE l.company_id = p_company_id AND l.assignment_id = p_assignment_id
$$;

-- Sista spärren innan ett eget Z13 får ett utkast. Låset möter kopplingen, så att ett uppdrag
-- aldrig kopplas samtidigt som dess okopplade begäran skapas.
CREATE FUNCTION public.gridex_energy_sharing_origin_gate_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_gate jsonb;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('energy_sharing_link:' || NEW.company_id::text || ':' || NEW.assignment_id::text, 0));
  v_gate := public.gridex_energy_sharing_request_gate_v1(NEW.company_id, NEW.assignment_id);
  IF v_gate ->> 'status' = 'held' THEN
    RAISE EXCEPTION 'energy_sharing_request_held:%', v_gate -> 'missing' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER service_permission_origin_energy_sharing BEFORE INSERT ON gridex_service_permission.origins
  FOR EACH ROW WHEN (NEW.message_code = 'Z13') EXECUTE FUNCTION public.gridex_energy_sharing_origin_gate_v1();

-- Prövas när försöket förbereds och när det börjar: en Z13V som ligger i kön vid midnatt den 1 april
-- sänds inte, och fält 513 måste stämma med ärendets punkter.
CREATE FUNCTION public.gridex_energy_sharing_require_send_v1(p_company_id uuid, p_message_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_source uuid := p_message_id;
  v_operation uuid;
  v_assignment uuid;
  v_state jsonb;
  v_token jsonb;
  v_attribute text;
  v_directions text[] := '{}';
BEGIN
  -- En rättad sändning bär ursprungets uppdrag.
  SELECT o.id INTO v_operation FROM gridex_received_sources.prodat_recovery_messages r
    JOIN gridex_received_sources.prodat_recovery_operations o ON o.id = r.operation_id
   WHERE r.message_id = p_message_id AND o.company_id = p_company_id;
  IF v_operation IS NOT NULL THEN
    v_source := (gridex_received_sources.qualified_recovery_origin_v1(p_company_id, v_operation) ->> 'sourceOriginMessageId')::uuid;
  END IF;
  SELECT o.assignment_id INTO v_assignment FROM gridex_service_permission.origins o
    JOIN public.energy_sharing_service_links l ON l.company_id = o.company_id AND l.assignment_id = o.assignment_id
   WHERE o.company_id = p_company_id AND o.message_id = v_source AND o.message_code = 'Z13';
  IF NOT FOUND THEN RETURN; END IF;
  v_state := public.gridex_energy_sharing_request_state_v1(p_company_id, v_assignment);
  IF v_state ->> 'status' IS DISTINCT FROM 'authorized' THEN
    RAISE EXCEPTION 'energy_sharing_request_held:%', v_state -> 'missing' USING ERRCODE = '55000';
  END IF;
  FOR v_token IN SELECT t.value FROM public.ediel_messages m
      CROSS JOIN LATERAL jsonb_array_elements(gridex_received_sources.wire_tokens_bounded_v1(m.raw_payload, 999999)) t
     WHERE m.company_id = p_company_id AND m.id = p_message_id LOOP
    IF v_token ->> 'tag' = 'CCI' THEN v_attribute := v_token #>> '{elements,2,0}';
    ELSIF v_token ->> 'tag' = 'CAV' AND v_attribute = 'Z22' THEN v_directions := array_append(v_directions, v_token #>> '{elements,1,0}'); v_attribute := NULL;
    END IF;
  END LOOP;
  IF cardinality(v_directions) = 0 OR EXISTS (SELECT FROM unnest(v_directions) d WHERE d IS DISTINCT FROM v_state ->> 'installationDirection') THEN
    RAISE EXCEPTION 'energy_sharing_direction_mismatch' USING ERRCODE = '55000';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.ediel_coordinate_service_permission_v1(p_provider_company_id uuid, p_assignment_id uuid, p_actor_user_id uuid, p_expected_version bigint, p_command text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$DECLARE timing jsonb;result jsonb;gate jsonb;BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'ediel_service_manual_service_required' USING ERRCODE='42501';END IF;
 PERFORM gridex_service_permission.lock_request_writer_v1();
 IF p_command IS DISTINCT FROM 'request_access' THEN RETURN gridex_service_administration.coordinate_before_source_timing_v1(p_provider_company_id,p_assignment_id,p_actor_user_id,p_expected_version,p_command);END IF;
 -- Energidelning (D26, SV.10): ett kopplat uppdrag prövas före tidskvittot, som aldrig kan ändras.
 gate:=public.gridex_energy_sharing_request_gate_v1(p_provider_company_id,p_assignment_id);
 IF gate->>'status'='held' THEN RETURN jsonb_build_object('status','held','permissionId',NULL,'missing',gate->'missing','sendDay',gate->'sendDay');END IF;
 timing:=gridex_service_permission.current_request_timing_v1(p_provider_company_id,p_assignment_id,p_actor_user_id,p_expected_version,false);
 IF timing->>'status' IS DISTINCT FROM 'authorized' THEN RETURN jsonb_build_object('status','held','permissionId',NULL,'missing',timing->'missing');END IF;
 IF timing->>'permissionId' IS NOT NULL THEN
  -- Immutable current retry calls only the retained protected resolver. It does
  -- not re-enter the original coordinator's INSERT ON CONFLICT link path.
  RETURN public.ediel_resolve_service_permission_command_v1(p_provider_company_id,p_assignment_id,p_actor_user_id,p_expected_version,(timing->>'permissionId')::uuid);
 END IF;
 BEGIN
  result:=gridex_service_administration.coordinate_before_source_timing_v1(p_provider_company_id,p_assignment_id,p_actor_user_id,p_expected_version,p_command);
  IF (result->>'status' IN('permission_required','reuse_permission')) IS NOT TRUE OR result->>'permissionId' IS NULL THEN RAISE EXCEPTION 'ediel_service_timing_predecessor_held' USING ERRCODE='P0917';END IF;
  INSERT INTO gridex_service_permission.request_timing_receipts(company_id,assignment_id,scope_basis_version,permission_id,scope,proof,request_day)
   VALUES(p_provider_company_id,p_assignment_id,(timing#>>'{proof,scopeBasisVersion}')::bigint,(result->>'permissionId')::uuid,timing->'scope',timing->'proof',(timing->>'requestDay')::date);
 EXCEPTION WHEN SQLSTATE 'P0917' THEN RETURN result;
 END;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.ediel_resolve_service_permission_command_v1(p_company_id uuid, p_assignment_id uuid, p_actor_user_id uuid, p_expected_version bigint, p_permission_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$DECLARE timing jsonb;result jsonb;gate jsonb;BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'ediel_service_manual_service_required' USING ERRCODE='42501';END IF;
 IF p_assignment_id IS NULL OR p_permission_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 THEN RAISE EXCEPTION 'ediel_service_permission_command_scope_required';END IF;
 PERFORM gridex_service_permission.lock_request_writer_v1();
 -- Energidelning (D26, SV.10): ett kopplat uppdrag prövas före tidskvittot, som aldrig kan ändras.
 gate:=public.gridex_energy_sharing_request_gate_v1(p_company_id,p_assignment_id);
 IF gate->>'status'='held' THEN RETURN jsonb_build_object('status','held','permissionId',NULL,'missing',gate->'missing','sendDay',gate->'sendDay');END IF;
 timing:=gridex_service_permission.current_request_timing_v1(p_company_id,p_assignment_id,p_actor_user_id,p_expected_version,false);
 IF timing->>'status' IS DISTINCT FROM 'authorized' THEN RETURN jsonb_build_object('status','held','permissionId',NULL,'missing',timing->'missing');END IF;
 -- A recorded immutable request binds this assignment scope to one permission.
 IF timing->>'permissionId' IS NOT NULL AND timing->>'permissionId' IS DISTINCT FROM p_permission_id::text THEN
  RETURN jsonb_build_object('status','held','permissionId',NULL,'missing',ARRAY['immutable_service_request_permission_mismatch']);
 END IF;
 result:=gridex_service_permission.resolve_before_request_timing_v1(p_company_id,p_assignment_id,p_actor_user_id,p_expected_version,p_permission_id);
 -- Bara en begäran som ska sändas bär ärendet och riktningen i fält 513 (NY.04).
 IF gate->>'status'='authorized' AND result->>'status'='permission_required' THEN RETURN result||jsonb_build_object('energySharing',gate);END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION gridex_ediel_transport.mutate_before_source_retry_v1(p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$ BEGIN
 IF p_input->>'action' IN ('prepare','enter') THEN PERFORM public.ediel_require_service_permission_origin_current_v1((p_input->>'companyId')::uuid,(p_input->>'messageId')::uuid); END IF;
 -- Energidelning (D26, SV.10, NY.04): kopplad begäran prövas igen när den lämnar oss.
 IF p_input->>'action' IN ('prepare','enter') THEN PERFORM public.gridex_energy_sharing_require_send_v1((p_input->>'companyId')::uuid,(p_input->>'messageId')::uuid); END IF;
 IF p_input->>'action' IN ('prepare','enter') THEN PERFORM public.ediel_reserve_wire_reference_namespace_v1((p_input->>'companyId')::uuid,(p_input->>'messageId')::uuid); END IF;
 RETURN gridex_ediel_transport.mutate_before_service_origin_v1(p_input);
END $$;

-- 4. Handläggarens koppling -----------------------------------------------------------------------
-- Ligger starten framåt sänds begäran automatiskt på startdagen. Därför krävs också rätten att
-- begära mätvärden.
CREATE FUNCTION public.gridex_energy_sharing_link_service_v1(p_company_id uuid, p_case_id uuid, p_assignment_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_case public.energy_sharing_cases%ROWTYPE;
  v_assignment public.ediel_service_assignments%ROWTYPE;
  v_link public.energy_sharing_service_links%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_case_id IS NULL OR p_assignment_id IS NULL THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF (public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage')
      AND public.gridex_actor_has_company_permission(v_actor, p_company_id, 'metering.write')) IS NOT TRUE THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('energy_sharing_link:' || p_company_id::text || ':' || p_assignment_id::text, 0));
  SELECT * INTO v_case FROM public.energy_sharing_cases WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, v_case.customer_id);
  IF v_case.status IN ('avvisad', 'avslutad') THEN RAISE EXCEPTION 'energy_sharing_case_closed' USING ERRCODE = '23514'; END IF;
  SELECT * INTO v_assignment FROM public.ediel_service_assignments WHERE id = p_assignment_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_assignment_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_assignment.status IN ('revoked', 'ended') OR NOT public.gridex_energy_sharing_link_fits_v1(v_case, v_assignment) THEN
    RAISE EXCEPTION 'energy_sharing_link_scope_mismatch' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_link FROM public.energy_sharing_service_links l WHERE l.company_id = p_company_id AND l.assignment_id = p_assignment_id FOR UPDATE;
  IF v_link.case_id = p_case_id THEN RETURN v_link.id; END IF;
  -- Kopplingen måste finnas innan begäran skapas, annars vore den redan sänd utan prövningen.
  IF EXISTS (SELECT FROM gridex_service_permission.origins o WHERE o.company_id = p_company_id AND o.assignment_id = p_assignment_id AND o.message_code = 'Z13') THEN
    RAISE EXCEPTION 'energy_sharing_link_already_requested' USING ERRCODE = '23514';
  END IF;
  IF v_link.id IS NOT NULL THEN
    -- Bara ett stängt ärende lämnar ifrån sig uppdraget.
    IF EXISTS (SELECT FROM public.energy_sharing_cases c WHERE c.company_id = p_company_id AND c.id = v_link.case_id AND c.status NOT IN ('avvisad', 'avslutad')) THEN
      RAISE EXCEPTION 'energy_sharing_already_linked' USING ERRCODE = '23505';
    END IF;
    UPDATE public.energy_sharing_service_links SET case_id = p_case_id, created_by = v_actor, created_at = now(), last_attempt_at = NULL, last_hold = NULL WHERE id = v_link.id;
  ELSE
    INSERT INTO public.energy_sharing_service_links (company_id, case_id, assignment_id, created_by)
    VALUES (p_company_id, p_case_id, p_assignment_id, v_actor) RETURNING * INTO v_link;
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', p_case_id::text, 'energy_sharing.service_linked',
    jsonb_build_object('link_id', v_link.id, 'assignment_id', p_assignment_id, 'previous_case_id', nullif(v_link.case_id, p_case_id)),
    jsonb_build_object('finding', 'SV.10', 'manual', true));
  RETURN v_link.id;
END
$$;

-- Sidan för energidelning: kopplingarnas läge och uppdrag som går att koppla.
CREATE FUNCTION public.gridex_energy_sharing_link_overview_v1(p_company_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF (public.gridex_can_read_company(p_company_id)
      AND public.gridex_actor_has_company_permission(auth.uid(), p_company_id, 'ediel.energy_sharing.manage')) IS NOT TRUE THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH visible AS MATERIALIZED (
      SELECT c.* FROM public.energy_sharing_cases c WHERE c.company_id = p_company_id AND c.status NOT IN ('avvisad', 'avslutad')
        AND c.id NOT IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))
      ORDER BY c.notified_at DESC, c.id LIMIT 200)
    SELECT jsonb_build_object(
      'links', coalesce((SELECT jsonb_agg(jsonb_build_object('caseId', l.case_id, 'assignmentId', l.assignment_id,
          'startDate', (a.data_start AT TIME ZONE INTERVAL '01:00')::date, 'caseStartDate', v.sharing_start_date,
          -- 'requested' är sänd. En begäran som inte har lämnat oss är 'queued', 'stopped' (får inte
          -- sändas), 'failed' (sändningen misslyckades) eller 'cancelled'.
          'status', CASE WHEN g.unsent IS NULL THEN g.gate ->> 'status' WHEN g.unsent = 'cancelled' THEN g.unsent
            WHEN g.gate ->> 'status' = 'held' THEN 'stopped' ELSE g.unsent END,
          'missing', coalesce(g.gate -> 'missing', '[]'::jsonb), 'sendDay', g.gate -> 'sendDay',
          'reason', CASE WHEN g.unsent IS NOT NULL THEN g.reason END, 'lastAttemptAt', l.last_attempt_at, 'lastHold', coalesce(to_jsonb(l.last_hold), '[]'::jsonb)) ORDER BY l.created_at, l.id)
        FROM visible v JOIN public.energy_sharing_service_links l ON l.company_id = v.company_id AND l.case_id = v.id
        JOIN public.ediel_service_assignments a ON a.company_id = l.company_id AND a.id = l.assignment_id
        CROSS JOIN LATERAL (SELECT CASE WHEN bool_or(gridex_service_permission.message_may_have_left_v1(o.company_id, o.message_id)) THEN NULL
              WHEN bool_and(m.status = 'cancelled') THEN 'cancelled'
              WHEN bool_or(m.status IN ('failed', 'validation_failed') OR x.failed) THEN 'failed'
              WHEN count(*) > 0 THEN 'queued' END AS unsent, max(coalesce(m.failure_reason, x.reason)) AS reason
            FROM gridex_service_permission.origins o JOIN public.ediel_messages m ON m.company_id = o.company_id AND m.id = o.message_id
            CROSS JOIN LATERAL (SELECT coalesce(bool_or(b.status IN ('failed', 'blocked', 'blocked_tenant_state')) AND NOT bool_or(b.status IN ('prepared', 'queued', 'sending')), false) AS failed, max(coalesce(b.last_error, b.blocked_reason)) AS reason
              FROM public.ediel_outbox b WHERE b.company_id = o.company_id AND b.ediel_message_id = o.message_id) x
           WHERE o.company_id = l.company_id AND o.assignment_id = l.assignment_id AND o.message_code = 'Z13' AND m.status <> 'draft') q
        CROSS JOIN LATERAL (SELECT q.unsent, q.reason, CASE WHEN q.unsent IS NOT NULL THEN public.gridex_energy_sharing_request_state_v1(l.company_id, l.assignment_id)
            ELSE public.gridex_energy_sharing_request_gate_v1(l.company_id, l.assignment_id) END AS gate) g), '[]'::jsonb),
      'options', coalesce((SELECT jsonb_agg(jsonb_build_object('caseId', v.id, 'assignmentId', a.id, 'environment', a.environment,
          'startDate', (a.data_start AT TIME ZONE INTERVAL '01:00')::date) ORDER BY a.data_start, a.id)
        FROM visible v JOIN public.ediel_service_assignments a ON a.company_id = v.company_id AND a.customer_id = v.customer_id
          AND a.status NOT IN ('revoked', 'ended') AND v.metering_point_id = ANY (a.object_ids)
        WHERE NOT EXISTS (SELECT FROM public.energy_sharing_service_links l JOIN public.energy_sharing_cases c ON c.company_id = l.company_id AND c.id = l.case_id
            WHERE l.company_id = a.company_id AND l.assignment_id = a.id AND c.status NOT IN ('avvisad', 'avslutad'))
          AND NOT EXISTS (SELECT FROM gridex_service_permission.origins o WHERE o.company_id = a.company_id AND o.assignment_id = a.id AND o.message_code = 'Z13')
          AND public.gridex_energy_sharing_link_fits_v1((SELECT c FROM public.energy_sharing_cases c WHERE c.id = v.id), a)), '[]'::jsonb)));
END
$$;

-- Registreringen, oförändrad förutom att orimliga datum nekas.
CREATE OR REPLACE FUNCTION public.gridex_energy_sharing_register_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id text, p_notified_at timestamp with time zone, p_sharing_start_date date, p_note text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_notified_at IS NULL OR p_metering_point_id IS NULL
     OR p_metering_point_id !~ '^[0-9]{18}$' OR length(coalesce(p_note, '')) > 1000 THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Ett oändligt eller orimligt datum kan inte prövas mot startfönstret.
  IF p_notified_at NOT BETWEEN '2000-01-01Z' AND '2100-01-01Z' THEN
    RAISE EXCEPTION 'energy_sharing_notified_at_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_sharing_start_date NOT BETWEEN DATE '2000-01-01' AND DATE '2100-01-01' THEN
    RAISE EXCEPTION 'energy_sharing_start_date_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, p_customer_id);
  IF p_customer_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id
  ) THEN
    RAISE EXCEPTION 'energy_sharing_customer_not_in_company' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.energy_sharing_cases (company_id, customer_id, metering_point_id, notified_at,
    sharing_start_date, handler_note, created_by)
  VALUES (p_company_id, p_customer_id, p_metering_point_id, p_notified_at, p_sharing_start_date,
    nullif(btrim(p_note), ''), v_actor)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', v_id::text, 'energy_sharing.registered',
    jsonb_build_object('status', 'anmald', 'metering_point_id', p_metering_point_id),
    jsonb_build_object('finding', 'V2-ED-DDQ', 'manual', true));
  RETURN v_id;
END
$_$;

-- Handläggaren fyller i eller rättar startdatumet. Så länge en fråga om datumet är öppen är det
-- låst av triggern energy_sharing_cases_start_question_tg.
CREATE FUNCTION public.gridex_energy_sharing_set_start_v1(p_company_id uuid, p_case_id uuid, p_sharing_start_date date) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_case public.energy_sharing_cases%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_case_id IS NULL THEN RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023'; END IF;
  IF public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  IF (p_sharing_start_date BETWEEN DATE '2000-01-01' AND DATE '2100-01-01') IS NOT TRUE THEN
    RAISE EXCEPTION 'energy_sharing_start_date_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_case FROM public.energy_sharing_cases WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, v_case.customer_id);
  IF v_case.status IN ('avvisad', 'avslutad') THEN RAISE EXCEPTION 'energy_sharing_case_closed' USING ERRCODE = '23514'; END IF;
  IF v_case.sharing_start_date IS NOT DISTINCT FROM p_sharing_start_date THEN RETURN v_case.id; END IF;
  UPDATE public.energy_sharing_cases SET sharing_start_date = p_sharing_start_date, updated_at = now() WHERE id = v_case.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', v_case.id::text, 'energy_sharing.start_date_set',
    jsonb_build_object('sharing_start_date', v_case.sharing_start_date), jsonb_build_object('sharing_start_date', p_sharing_start_date),
    jsonb_build_object('finding', 'SV.10', 'manual', true));
  RETURN v_case.id;
END
$$;

-- 5. Startdagen -----------------------------------------------------------------------------------
-- Kopplingar som gjordes före startdagen och nu får sändas. En koppling med en start som redan
-- hade passerat sänds bara av handläggaren.
CREATE FUNCTION public.gridex_energy_sharing_due_requests_v1(p_environment text, p_limit integer)
    RETURNS TABLE(company_id uuid, assignment_id uuid, assignment_version bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT l.company_id, l.assignment_id, a.version
    FROM public.energy_sharing_service_links l
    JOIN public.energy_sharing_cases c ON c.company_id = l.company_id AND c.id = l.case_id AND c.status = 'bekraftad'
    JOIN public.ediel_service_assignments a ON a.company_id = l.company_id AND a.id = l.assignment_id AND a.status = 'active' AND a.environment = p_environment
   WHERE (l.created_at AT TIME ZONE 'Europe/Stockholm')::date < (a.data_start AT TIME ZONE INTERVAL '01:00')::date
     AND (a.data_start AT TIME ZONE INTERVAL '01:00')::date <= (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date
     AND public.gridex_energy_sharing_request_gate_v1(l.company_id, l.assignment_id) ->> 'status' = 'authorized'
   -- Den som senast prövades går sist, så att begäranden som hålls varje dag, till exempel av
   -- spärren mot upprepning, inte tränger undan nya.
   ORDER BY l.last_attempt_at NULLS FIRST, a.data_start, l.created_at, l.id
   LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- Utfallet av startdagens försök: null när begäran gick iväg, annars varför den hölls.
CREATE FUNCTION public.gridex_energy_sharing_record_attempt_v1(p_company_id uuid, p_assignment_id uuid, p_hold text[]) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  UPDATE public.energy_sharing_service_links SET last_attempt_at = now(), last_hold = p_hold
   WHERE company_id = p_company_id AND assignment_id = p_assignment_id
$$;

-- Startdagens problem larmas som andra driftlarm, alltid för bolaget. Bara larmtypen läggs till.
ALTER TABLE public.ediel_drift_alarms DROP CONSTRAINT ediel_drift_alarms_alarm_kind_check;
ALTER TABLE public.ediel_drift_alarms ADD CONSTRAINT ediel_drift_alarms_alarm_kind_check CHECK (alarm_kind IN (
  'cron_missed', 'poll_failed', 'queue_growing', 'ack_deadline_overdue', 'negative_ack_ratio', 'smtp_from_fallback',
  'crl_send_stopped', 'rule_reserve_hold', 'held_dgi_e66_sweep', 'energy_sharing_start_day'
));

-- 6. Sak.S07 bara utanför fönstret ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gridex_sharing_start_basis_v1(p_company_id uuid, p_case_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  v_basis jsonb;
  v_requests jsonb := '[]'::jsonb;
BEGIN
  SELECT jsonb_build_object('companyId', c.company_id, 'caseId', c.id, 'customerId', c.customer_id, 'caseStatus', c.status,
      'purpose', c.purpose, 'notifiedAt', c.notified_at, 'sharingStartDate', c.sharing_start_date, 'confirmedAt', c.confirmed_at,
      'createdBy', c.created_by, 'pointReference', c.metering_point_id, 'meteringPointId', p.id, 'meteringMethod', p.metering_method,
      -- SV.10: nätavtalets start är känd först när ärendet är kopplat till ett tjänsteuppdrag.
      'networkStart', public.gridex_energy_sharing_case_network_start_v1(c.company_id, c.id),
      'gridOwnerEdielId', coalesce(p.grid_owner_ediel_id, g.ediel_id),
      'environment', CASE WHEN p.is_test_data THEN 'test' ELSE 'production' END)
    INTO v_basis
    FROM public.energy_sharing_cases c
    LEFT JOIN LATERAL (
      SELECT m.* FROM public.metering_points m
       WHERE m.company_id = c.company_id AND coalesce(m.metering_point_id, m.meter_point_id) = c.metering_point_id
       ORDER BY m.archived_at NULLS FIRST, m.id LIMIT 1
    ) p ON true
    LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id
   WHERE c.company_id = p_company_id AND c.id = p_case_id;
  IF v_basis IS NULL THEN RETURN NULL; END IF;
  IF to_regclass('public.ediel_energy_sharing_s_requests') IS NOT NULL THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(jsonb_build_object('requestId', r.id, 'reference', r.reference, 'principal', r.principal,
        'counterpart', r.counterpart, 'requestedStart', r.requested_start, 'subtype', r.transaction_type, 'edition', r.edition,
        'measurementMethod', r.measurement_method, 'environment', r.environment, 'status', r.status, 'sentAt', r.sent_at,
        'preparedAt', r.prepared_at, 'preparedBy', r.prepared_by) ORDER BY r.prepared_at, r.id), '[]'::jsonb)
        FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = $1 AND r.case_id = $2
    $q$ INTO v_requests USING p_company_id, p_case_id;
  END IF;
  RETURN v_basis || jsonb_build_object('requests', v_requests, 'reviews', (
    SELECT coalesce(jsonb_object_agg(r.subject_key, jsonb_build_object('documentation', r.documentation, 'lockedFacts', r.locked_facts)), '{}'::jsonb)
      FROM public.ediel_rule_reviews r WHERE r.company_id = p_company_id AND r.rule_id = 'Sak.S07' AND r.subject_type = 'sharing_start'
       AND split_part(r.subject_key, ':', 1) = p_case_id::text));
END;
$_$;

-- Null när datumen inte går att pröva. Ett sådant ärende får inte fälla svepet för alla bolag.
CREATE FUNCTION public.gridex_energy_sharing_start_outside_v1(p_start text, p_day date, p_network_start date) RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
BEGIN
  RETURN public.gridex_energy_sharing_start_window_v1(p_start::date, p_day, p_network_start) ->> 'result' = 'outside';
EXCEPTION WHEN data_exception THEN
  RETURN NULL;
END;
$$;

-- Ärenden med en start utanför fönstret, S-begäranden som hålls för Sak.S07 med en start utanför
-- fönstret och öppna frågor att pröva om. Äldst prövad först. En start före anmälan räcker inte.
CREATE OR REPLACE FUNCTION public.gridex_sharing_start_candidates_v1(p_limit integer)
    RETURNS TABLE(company_id uuid, case_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_held uuid[] := '{}';
BEGIN
  IF to_regclass('public.ediel_energy_sharing_s_requests') IS NOT NULL THEN
    -- Hållna begäranden som ännu inte har en egen fråga.
    EXECUTE $q$ SELECT coalesce(array_agg(DISTINCT r.case_id), '{}') FROM public.ediel_energy_sharing_s_requests r
      WHERE r.hold_reason = 'retroactive_sak_s07' AND NOT EXISTS (SELECT FROM public.ediel_rule_reviews v WHERE v.company_id = r.company_id
        AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start' AND v.subject_key = r.case_id::text || ':' || r.id::text)
        AND public.gridex_energy_sharing_start_outside_v1(left(r.requested_start, 8),
          (coalesce(r.sent_at, r.prepared_at) AT TIME ZONE 'Europe/Stockholm')::date,
          public.gridex_energy_sharing_case_network_start_v1(r.company_id, r.case_id)) IS DISTINCT FROM false $q$ INTO v_held;
  END IF;
  RETURN QUERY
  SELECT c.company_id, c.id
    FROM public.energy_sharing_cases c
    LEFT JOIN LATERAL (
      SELECT max(r.last_reviewed_at) AS reviewed_at, count(*) AS n, count(*) FILTER (WHERE r.status IN ('watch', 'action_required', 'late')) AS open
        FROM public.ediel_rule_reviews r
       WHERE r.company_id = c.company_id AND r.rule_id = 'Sak.S07' AND r.subject_type = 'sharing_start'
         AND split_part(r.subject_key, ':', 1) = c.id::text
    ) known ON true
    CROSS JOIN LATERAL (SELECT CASE WHEN known.n = 0 AND c.status NOT IN ('avvisad', 'avslutad') AND c.sharing_start_date IS NOT NULL THEN
        public.gridex_energy_sharing_start_outside_v1(c.sharing_start_date::text, (c.notified_at AT TIME ZONE 'Europe/Stockholm')::date,
          public.gridex_energy_sharing_case_network_start_v1(c.company_id, c.id)) ELSE false END AS outside) start
   WHERE known.open > 0 OR c.id = ANY (v_held) OR start.outside IS DISTINCT FROM false
   -- Ett ärende som inte går att pröva kommer sist, så att det inte tränger undan andra.
   ORDER BY (start.outside IS NULL), known.reviewed_at NULLS FIRST, c.notified_at, c.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500);
END;
$$;

-- Rättigheter: de inre funktionerna anropas bara av andra funktioner i databasen.
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_start_window_v1(date, date, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_own_points_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_direction_v1(uuid, uuid, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_link_fits_v1(public.energy_sharing_cases, public.ediel_service_assignments) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_network_start_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_case_network_start_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_request_state_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_requested_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_request_gate_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_origin_gate_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_require_send_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_due_requests_v1(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_due_requests_v1(text, integer) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_link_service_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_link_service_v1(uuid, uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_start_outside_v1(text, date, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_record_attempt_v1(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_record_attempt_v1(uuid, uuid, text[]) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_set_start_v1(uuid, uuid, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_set_start_v1(uuid, uuid, date) TO authenticated;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_link_overview_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_link_overview_v1(uuid) TO authenticated;
