-- Testfallens register och maskinbeviset för Ediel-tester.
-- Registret i databasen skrivs om efter kodens testfall (agtRegistry och tgtRegistry): riktning, facit, variant
-- och varje steg. Beviset prövar sedan stegen ett och ett. Befintliga intyg och godkännanden ändras inte.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TEMP TABLE gridex_case_facts(suite_key text,code text,name text,actor_role text,family text,message_code text,
 subtype text,direction text,contrl text,aperak text,utilts_err text) ON COMMIT DROP;
CREATE TEMP TABLE gridex_step_facts(suite_key text,code text,step_no integer,family text,step_code text,direction text,
 outcome text,required boolean,variants text,title text) ON COMMIT DROP;
INSERT INTO pg_temp.gridex_case_facts VALUES
 ('AGT_PRODAT_SUPPLIER','L1','PRODAT L1 · Z03','supplier','PRODAT','Z03',null,'actor_to_portal','positive','negative','not_expected'),
 ('AGT_PRODAT_SUPPLIER','L2','PRODAT L2 · Z04','supplier','PRODAT','Z04',null,'portal_to_actor','positive','negative','not_expected'),
 ('AGT_PRODAT_SUPPLIER','L3','PRODAT L3 · Z05','supplier','PRODAT','Z05',null,'portal_to_actor','positive','negative','not_expected'),
 ('AGT_PRODAT_SUPPLIER','L4','PRODAT L4 · Z06','supplier','PRODAT','Z06',null,'portal_to_actor','positive','negative','not_expected'),
 ('AGT_PRODAT_SUPPLIER','L5','PRODAT L5 · Z10','supplier','PRODAT','Z10',null,'portal_to_actor','positive','negative','not_expected'),
 ('AGT_PRODAT_SUPPLIER','L7','PRODAT L7 · Z09','supplier','PRODAT','Z09','G','actor_to_portal','positive','negative','not_expected'),
 ('AGT_UTILTS_SUPPLIER','UL1','UTILTS UL1 · S03','supplier','UTILTS','S03',null,'portal_to_actor','positive','not_expected','expected'),
 ('AGT_UTILTS_SUPPLIER','UL2','UTILTS UL2 · E66 KVART','supplier','UTILTS','E66','KVART','portal_to_actor','positive','not_expected','expected'),
 ('AGT_UTILTS_SUPPLIER','UL3','UTILTS UL3 · E66 SCH','supplier','UTILTS','E66','SCH','portal_to_actor','positive','not_expected','expected'),
 ('AGT_UTILTS_SUPPLIER','UL4','UTILTS UL4 · S02','supplier','UTILTS','S02',null,'portal_to_actor','positive','not_expected','expected'),
 ('AGT_UTILTS_SUPPLIER','UL6','UTILTS UL6 · E31 SCH','supplier','UTILTS','E31','SCH','portal_to_actor','positive','not_expected','expected'),
 ('TGT_PRODAT_SUPPLIER','1.1.1','Z01 – begäran om kunduppgifter och mottagning av Z02','supplier','PRODAT','Z01',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.2.1','Z03L extra info → positiv APERAK → Z04L → positiv APERAK','supplier','PRODAT','Z03',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.2.2','Z03LK minsta info → positiv APERAK → Z04LK → positiv APERAK','supplier','PRODAT','Z03',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.2.5','Z04D mottagningspliktig mikroproduktion med två register','supplier','PRODAT','Z03',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.3.1','Negativ APERAK efter Z03: felaktigt anläggnings-id','supplier','PRODAT','Z03',null,'actor_to_portal','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.5','Syntaxfel → negativ CONTRL','supplier','PRODAT','Z03',null,'actor_to_portal','negative','not_expected','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1','Mottagning av korrekt UTILTS E66','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2','Mottagning av felaktig UTILTS E66','supplier','UTILTS','E66',null,'portal_to_actor','positive','depends','depends'),
 ('TGT_PRODAT_SUPPLIER','1.3.2','Negativ APERAK efter Z03LK: fel nätområdesid','supplier','PRODAT','Z03',null,'actor_to_portal','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.3.3','Negativ APERAK efter Z03L: fel transaktionstyp, saknad ärendereferens, fel balansansvarig','supplier','PRODAT','Z03',null,'actor_to_portal','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.3.4','Negativ APERAK efter Z03: felaktigt datum, flera anläggningar','supplier','PRODAT','Z03',null,'actor_to_portal','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.3.4B','Negativ APERAK efter Z03: avvisad på felaktigt datum','supplier','PRODAT','Z03',null,'actor_to_portal','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.4.2','Skicka negativ APERAK på inkommande felaktig Z04 med flera anläggningar','supplier','PRODAT','Z03',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.4.2B','Skicka negativ APERAK på inkommande felaktig Z04','supplier','PRODAT','Z03',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.4.3','Skicka negativ APERAK på Z04D saknad anläggningsreferens','supplier','PRODAT','Z04',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','1.5.1','Syntaxfel på Z04 → negativ CONTRL → omsändning','supplier','PRODAT','Z03',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.1.1','Mottagning av PRODAT Z06F – ändrad avräkningsmetod, mätmetod och rapporteringsfrekvens','supplier','PRODAT','Z06',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.1.2','Mottagning av PRODAT Z06F – ändrad räkneverkskod','supplier','PRODAT','Z06',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.1.3','Mottagning av PRODAT Z06G – ändring av anläggningsadress','supplier','PRODAT','Z06',null,'portal_to_actor','positive','positive','not_expected'),
 ('AGT_PRODAT_ESCO','E3','PRODAT Z13V','energy_service_company','PRODAT','Z13','V','actor_to_portal','positive','negative','not_expected'),
 ('AGT_PRODAT_ESCO','E4','PRODAT Z13VH','energy_service_company','PRODAT','Z13','VH','actor_to_portal','positive','negative','not_expected'),
 ('AGT_PRODAT_ESCO','E5','PRODAT Z14V','energy_service_company','PRODAT','Z14','V','portal_to_actor','positive','negative','not_expected'),
 ('AGT_PRODAT_ESCO','E6','PRODAT Z14N','energy_service_company','PRODAT','Z14','N','portal_to_actor','positive','negative','not_expected'),
 ('AGT_PRODAT_ESCO','E7','PRODAT Z15V','energy_service_company','PRODAT','Z15','V','portal_to_actor','positive','negative','not_expected'),
 ('AGT_PRODAT_ESCO','E8','PRODAT Z18V','energy_service_company','PRODAT','Z18','V','actor_to_portal','positive','negative','not_expected'),
 ('AGT_UTILTS_ESCO','UE1','UTILTS E66-KVART','energy_service_company','UTILTS','E66','KVART','portal_to_actor','positive','not_expected','expected'),
 ('AGT_UTILTS_ESCO','UE2','UTILTS E66-SCH','energy_service_company','UTILTS','E66','SCH','portal_to_actor','positive','not_expected','expected'),
 ('TGT_PRODAT_ESCO','8.1.1','PRODAT Z13V och positivt Z14V','energy_service_company','PRODAT','Z13','V','actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_ESCO','8.1.2','PRODAT Z13V och Z14N','energy_service_company','PRODAT','Z13','V','actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_ESCO','8.1.3','PRODAT Z13VH och positivt Z14','energy_service_company','PRODAT','Z13','VH','actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_ESCO','8.2.1','Negativ APERAK – Z14V','energy_service_company','PRODAT','Z14','V','portal_to_actor','positive','negative','not_expected'),
 ('TGT_PRODAT_ESCO','9.1.1','PRODAT Z15V','energy_service_company','PRODAT','Z15','V','portal_to_actor','positive','positive','not_expected'),
 ('TGT_PRODAT_ESCO','9.1.2','PRODAT Z18V och Z15V','energy_service_company','PRODAT','Z18','V','actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_ESCO','9.2.1','Negativ APERAK – Z15V','energy_service_company','PRODAT','Z15','V','portal_to_actor','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.2.1','Z06F – felaktigt anläggningsid','supplier','PRODAT','Z06',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.2.2','Z06F – antal siffror saknas','supplier','PRODAT','Z06',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.3.1','Z10M – mätarbyte','supplier','PRODAT','Z10',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.3.2','Z10M – mätarbyte','supplier','PRODAT','Z10',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.4.1','Z10M – felaktigt mätarbyte','supplier','PRODAT','Z10',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.4.2','Z10M – konstant saknas','supplier','PRODAT','Z10',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.5.1','Z09F','supplier','PRODAT','Z09',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.5.2','Z09G','supplier','PRODAT','Z09',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','2.5.3','Z09D – nytt avtal om mikroproduktion','supplier','PRODAT','Z09',null,'actor_to_portal','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','3.1.1','Z05L','supplier','PRODAT','Z05',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','3.1.2','Z05LK','supplier','PRODAT','Z05',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_PRODAT_SUPPLIER','3.2.1','Z05LK – felaktigt anläggningsid','supplier','PRODAT','Z05',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U1.1.1','Korrekt UTILTS-S02','supplier','UTILTS','S02',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1','Felaktig UTILTS-S02 – anvisningsfel','supplier','UTILTS','S02',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2','Felaktig UTILTS-S02 – funktionsfel','supplier','UTILTS','S02',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1','Korrekt UTILTS-S03','supplier','UTILTS','S03',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U1.4.1','Felaktig UTILTS-S03 – anvisningsfel','supplier','UTILTS','S03',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U1.4.2','Felaktig UTILTS-S03 – funktionsfel','supplier','UTILTS','S03',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1b','Felaktig UTILTS-S02 – anvisningsfel b-testfall','supplier','UTILTS','S02',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2b','Felaktig UTILTS-S02 – funktionsfel b-testfall','supplier','UTILTS','S02',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1b','Korrekt UTILTS-S03 – b-testfall','supplier','UTILTS','S03',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.1','Korrekt UTILTS-E66, periodisk månadsavläsning SCH','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.2','Korrekt UTILTS-E66, två register SCH','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4','Korrekt UTILTS-E66, saknat värde SCH','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.5','Korrekt UTILTS-E66, energi per kvart','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.6','Korrekt UTILTS-E66, dygnsavräknad kvart','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.7','Korrekt UTILTS-E66, dygnsavräknad kvart utan mätarställning','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8','Korrekt UTILTS-E66, mätarbyte kvartsmätare','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1','Felaktigt UTILTS-E66, anvisningsfel SCH','supplier','UTILTS','E66',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2.2','Felaktigt UTILTS-E66, anvisningsfel kvart','supplier','UTILTS','E66',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3','Felaktigt UTILTS-E66, funktionsfel SCH','supplier','UTILTS','E66',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4','Felaktigt UTILTS-E66, funktionsfel kvart','supplier','UTILTS','E66',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_SUPPLIER','U2.3.2','Korrekt UTILTS-E31, slutliga andelstal (SCH)','supplier','UTILTS','E31',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.4.1','Felaktigt UTILTS-E31, anvisningsfel (SCH)','supplier','UTILTS','E31',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.4.3','Felaktigt UTILTS-E31, funktionsfel (SCH)','supplier','UTILTS','E31',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_ESCO','U3.1.1','Korrekt UTILTS-E66, periodisk månadsavl. (SCH)','energy_service_company','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_ESCO','U3.1.2','Korrekt UTILTS-E66, dygnsavräknad (kvart)','energy_service_company','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_ESCO','U3.2.1','Felaktig UTILTS-E66, anvisningsfel (Kvart)','energy_service_company','UTILTS','E66',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_ESCO','U3.2.2','Felaktig UTILTS-E66, funktionsfel (Kvart)','energy_service_company','UTILTS','E66',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4b','Korrekt UTILTS-E66, saknat värde SCH – b-testfall','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8b','Korrekt UTILTS-E66, mätarbyte kvartsmätare – b-testfall','supplier','UTILTS','E66',null,'portal_to_actor','positive','positive','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1b','Felaktigt UTILTS-E66, anvisningsfel SCH – b-testfall','supplier','UTILTS','E66',null,'portal_to_actor','positive','negative','not_expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3b','Felaktigt UTILTS-E66, funktionsfel SCH – b-testfall','supplier','UTILTS','E66',null,'portal_to_actor','positive','not_expected','expected'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4b','Felaktigt UTILTS-E66, funktionsfel kvart – b-testfall','supplier','UTILTS','E66',null,'portal_to_actor','positive','not_expected','expected');
INSERT INTO pg_temp.gridex_step_facts VALUES
 ('AGT_PRODAT_SUPPLIER','L1',1,'PRODAT','Z03','outbound',null,true,null,'Leverantören skickar Z03'),
 ('AGT_PRODAT_SUPPLIER','L1',2,'CONTRL','CONTRL','inbound','positive',true,null,'Edielportalen skickar positiv CONTRL om begärd'),
 ('AGT_PRODAT_SUPPLIER','L1',3,'APERAK','APERAK','inbound','negative',true,null,'Edielportalen skickar negativ APERAK'),
 ('AGT_PRODAT_SUPPLIER','L2',1,'PRODAT','Z04','inbound',null,true,null,'Edielportalen skickar Z04'),
 ('AGT_PRODAT_SUPPLIER','L2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L2',3,'APERAK','APERAK','outbound','negative',true,null,'Negativ APERAK till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L3',1,'PRODAT','Z05','inbound',null,true,null,'Edielportalen skickar Z05'),
 ('AGT_PRODAT_SUPPLIER','L3',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L3',3,'APERAK','APERAK','outbound','negative',true,null,'Negativ APERAK till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L4',1,'PRODAT','Z06','inbound',null,true,null,'Edielportalen skickar Z06'),
 ('AGT_PRODAT_SUPPLIER','L4',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L4',3,'APERAK','APERAK','outbound','negative',true,null,'Negativ APERAK till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L5',1,'PRODAT','Z10','inbound',null,true,null,'Edielportalen skickar Z10'),
 ('AGT_PRODAT_SUPPLIER','L5',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L5',3,'APERAK','APERAK','outbound','negative',true,null,'Negativ APERAK till Edielportalen'),
 ('AGT_PRODAT_SUPPLIER','L7',1,'PRODAT','Z09','outbound',null,true,'G','Leverantören skickar Z09F/Z09G'),
 ('AGT_PRODAT_SUPPLIER','L7',2,'CONTRL','CONTRL','inbound','positive',true,null,'Edielportalen skickar positiv CONTRL om begärd'),
 ('AGT_PRODAT_SUPPLIER','L7',3,'APERAK','APERAK','inbound','negative',true,null,'Edielportalen skickar negativ APERAK'),
 ('AGT_UTILTS_SUPPLIER','UL1',1,'UTILTS','S03','inbound',null,true,null,'Edielportalen skickar S03'),
 ('AGT_UTILTS_SUPPLIER','UL1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL1',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Negativ UTILTS/UTILTS_ERR till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL1',4,'APERAK','APERAK','inbound',null,true,null,'Edielportalen skickar APERAK på negativ UTILTS'),
 ('AGT_UTILTS_SUPPLIER','UL2',1,'UTILTS','E66','inbound',null,true,'KVART','Edielportalen skickar E66 KVART'),
 ('AGT_UTILTS_SUPPLIER','UL2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL2',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Negativ UTILTS/UTILTS_ERR till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL2',4,'APERAK','APERAK','inbound',null,true,null,'Edielportalen skickar APERAK på negativ UTILTS'),
 ('AGT_UTILTS_SUPPLIER','UL3',1,'UTILTS','E66','inbound',null,true,'SCH','Edielportalen skickar E66 SCH'),
 ('AGT_UTILTS_SUPPLIER','UL3',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL3',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Negativ UTILTS/UTILTS_ERR till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL3',4,'APERAK','APERAK','inbound',null,true,null,'Edielportalen skickar APERAK på negativ UTILTS'),
 ('AGT_UTILTS_SUPPLIER','UL4',1,'UTILTS','S02','inbound',null,true,null,'Edielportalen skickar S02'),
 ('AGT_UTILTS_SUPPLIER','UL4',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL4',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Negativ UTILTS/UTILTS_ERR till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL4',4,'APERAK','APERAK','inbound',null,true,null,'Edielportalen skickar APERAK på negativ UTILTS'),
 ('AGT_UTILTS_SUPPLIER','UL6',1,'UTILTS','E31','inbound',null,true,'SCH','Edielportalen skickar E31 SCH'),
 ('AGT_UTILTS_SUPPLIER','UL6',2,'CONTRL','CONTRL','outbound','positive',true,null,'Positiv CONTRL till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL6',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Negativ UTILTS/UTILTS_ERR till Edielportalen'),
 ('AGT_UTILTS_SUPPLIER','UL6',4,'APERAK','APERAK','inbound',null,true,null,'Edielportalen skickar APERAK på negativ UTILTS'),
 ('TGT_PRODAT_SUPPLIER','1.1.1',1,'PRODAT','Z01','outbound',null,true,null,'Skicka PRODAT Z01'),
 ('TGT_PRODAT_SUPPLIER','1.1.1',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.1.1',3,'PRODAT','Z02','inbound',null,true,null,'Ta emot PRODAT Z02'),
 ('TGT_PRODAT_SUPPLIER','1.1.1',4,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.1.1',5,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.2.1',1,'PRODAT','Z03','outbound',null,true,null,'Skicka PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.2.1',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.2.1',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.2.1',4,'PRODAT','Z04','inbound',null,true,null,'Ta emot PRODAT Z04'),
 ('TGT_PRODAT_SUPPLIER','1.2.1',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL på Z04'),
 ('TGT_PRODAT_SUPPLIER','1.2.1',6,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på Z04'),
 ('TGT_PRODAT_SUPPLIER','1.2.2',1,'PRODAT','Z03','outbound',null,true,null,'Skicka PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.2.2',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.2.2',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.2.2',4,'PRODAT','Z04','inbound',null,true,null,'Ta emot PRODAT Z04'),
 ('TGT_PRODAT_SUPPLIER','1.2.2',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL på Z04'),
 ('TGT_PRODAT_SUPPLIER','1.2.2',6,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på Z04'),
 ('TGT_PRODAT_SUPPLIER','1.2.5',1,'PRODAT','Z03','outbound',null,true,null,'Skicka PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.2.5',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.2.5',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.2.5',4,'PRODAT','Z04','outbound',null,true,null,'Skicka PRODAT Z04D mikroproduktion'),
 ('TGT_PRODAT_SUPPLIER','1.2.5',5,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.2.5',6,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.3.1',1,'PRODAT','Z03','outbound',null,true,null,'Skicka felaktig PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.3.1',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.3.1',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.5',1,'PRODAT','Z03','outbound',null,true,null,'Skicka syntaxfelaktig PRODAT'),
 ('TGT_PRODAT_SUPPLIER','1.5',2,'CONTRL','CONTRL','inbound','negative',true,null,'Ta emot negativ CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.2',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2',3,'APERAK','APERAK','outbound','negative',false,null,'Skicka negativ APERAK vid formellt fel'),
 ('TGT_UTILTS_SUPPLIER','U2.2',4,'UTILTS_ERR','UTILTS_ERR','outbound','negative',false,null,'Skicka UTILTS-ERR vid process/funktionsfel'),
 ('TGT_PRODAT_SUPPLIER','1.3.2',1,'PRODAT','Z03','outbound',null,true,null,'Skicka felaktig PRODAT Z03LK'),
 ('TGT_PRODAT_SUPPLIER','1.3.2',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.3.2',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.3.3',1,'PRODAT','Z03','outbound',null,true,null,'Skicka manipulerad PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.3.3',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.3.3',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.3.4',1,'PRODAT','Z03','outbound',null,true,null,'Skicka PRODAT Z03 med flera anläggningar'),
 ('TGT_PRODAT_SUPPLIER','1.3.4',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.3.4',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.3.4B',1,'PRODAT','Z03','outbound',null,true,null,'Skicka PRODAT Z03 med fel datum'),
 ('TGT_PRODAT_SUPPLIER','1.3.4B',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.3.4B',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.4.2',1,'PRODAT','Z03','outbound',null,true,null,'Skicka korrekt PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.4.2',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.4.2',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.4.2',4,'PRODAT','Z04','inbound',null,true,null,'Ta emot felaktig PRODAT Z04 med flera anläggningar'),
 ('TGT_PRODAT_SUPPLIER','1.4.2',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.4.2',6,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.4.2B',1,'PRODAT','Z03','outbound',null,true,null,'Skicka korrekt PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.4.2B',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.4.2B',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.4.2B',4,'PRODAT','Z04','inbound',null,true,null,'Ta emot felaktig PRODAT Z04'),
 ('TGT_PRODAT_SUPPLIER','1.4.2B',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.4.2B',6,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.4.3',1,'PRODAT','Z04','inbound',null,true,null,'Ta emot felaktig PRODAT Z04D'),
 ('TGT_PRODAT_SUPPLIER','1.4.3',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.4.3',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.5.1',1,'PRODAT','Z03','outbound',null,true,null,'Skicka korrekt PRODAT Z03'),
 ('TGT_PRODAT_SUPPLIER','1.5.1',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.5.1',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','1.5.1',4,'PRODAT','Z04','inbound',null,true,null,'Ta emot syntaxfelaktig Z04'),
 ('TGT_PRODAT_SUPPLIER','1.5.1',5,'CONTRL','CONTRL','outbound','negative',true,null,'Skicka negativ CONTRL'),
 ('TGT_PRODAT_SUPPLIER','1.5.1',6,'PRODAT','Z04','inbound',null,true,null,'Ta emot korrigerad Z04'),
 ('TGT_PRODAT_SUPPLIER','1.5.1',7,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på korrigerad Z04'),
 ('TGT_PRODAT_SUPPLIER','2.1.1',1,'PRODAT','Z06','inbound',null,true,null,'Ta emot PRODAT Z06F'),
 ('TGT_PRODAT_SUPPLIER','2.1.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.1.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.1.2',1,'PRODAT','Z06','inbound',null,true,null,'Ta emot PRODAT Z06F'),
 ('TGT_PRODAT_SUPPLIER','2.1.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.1.2',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.1.3',1,'PRODAT','Z06','inbound',null,true,null,'Ta emot PRODAT Z06G'),
 ('TGT_PRODAT_SUPPLIER','2.1.3',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.1.3',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('AGT_PRODAT_ESCO','E3',1,'PRODAT','Z13','outbound',null,true,'V','Skicka PRODAT Z13V'),
 ('AGT_PRODAT_ESCO','E3',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL på Z13V'),
 ('AGT_PRODAT_ESCO','E3',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negative APERAK på Z13V'),
 ('AGT_PRODAT_ESCO','E4',1,'PRODAT','Z13','outbound',null,true,'VH','Skicka PRODAT Z13VH'),
 ('AGT_PRODAT_ESCO','E4',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL på Z13VH'),
 ('AGT_PRODAT_ESCO','E4',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negative APERAK på Z13VH'),
 ('AGT_PRODAT_ESCO','E5',1,'PRODAT','Z14','inbound',null,true,'V','Ta emot PRODAT Z14V'),
 ('AGT_PRODAT_ESCO','E5',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL på Z14V'),
 ('AGT_PRODAT_ESCO','E5',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negative APERAK på Z14V'),
 ('AGT_PRODAT_ESCO','E6',1,'PRODAT','Z14','inbound',null,true,'N','Ta emot PRODAT Z14N'),
 ('AGT_PRODAT_ESCO','E6',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL på Z14N'),
 ('AGT_PRODAT_ESCO','E6',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negative APERAK på Z14N'),
 ('AGT_PRODAT_ESCO','E7',1,'PRODAT','Z15','inbound',null,true,'V','Ta emot PRODAT Z15V'),
 ('AGT_PRODAT_ESCO','E7',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL på Z15V'),
 ('AGT_PRODAT_ESCO','E7',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negative APERAK på Z15V'),
 ('AGT_PRODAT_ESCO','E8',1,'PRODAT','Z18','outbound',null,true,'V','Skicka PRODAT Z18V'),
 ('AGT_PRODAT_ESCO','E8',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL på Z18V'),
 ('AGT_PRODAT_ESCO','E8',3,'APERAK','APERAK','inbound','negative',true,null,'Ta emot negative APERAK på Z18V'),
 ('AGT_UTILTS_ESCO','UE1',1,'UTILTS','E66','inbound',null,true,'KVART','Ta emot UTILTS E66-KVART'),
 ('AGT_UTILTS_ESCO','UE1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL på E66-KVART'),
 ('AGT_UTILTS_ESCO','UE1',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka negativ UTILTS_ERR på E66-KVART'),
 ('AGT_UTILTS_ESCO','UE1',4,'APERAK','APERAK','inbound',null,true,null,'Ta emot portalens APERAK på UTILTS_ERR'),
 ('AGT_UTILTS_ESCO','UE2',1,'UTILTS','E66','inbound',null,true,'SCH','Ta emot UTILTS E66-SCH'),
 ('AGT_UTILTS_ESCO','UE2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL på E66-SCH'),
 ('AGT_UTILTS_ESCO','UE2',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka negativ UTILTS_ERR på E66-SCH'),
 ('AGT_UTILTS_ESCO','UE2',4,'APERAK','APERAK','inbound',null,true,null,'Ta emot portalens APERAK på UTILTS_ERR'),
 ('TGT_PRODAT_ESCO','8.1.1',1,'PRODAT','Z13','outbound',null,true,'V','Skicka PRODAT Z13'),
 ('TGT_PRODAT_ESCO','8.1.1',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_ESCO','8.1.1',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_ESCO','8.1.1',4,'PRODAT','Z14','inbound',null,true,'V','Ta emot PRODAT Z14V'),
 ('TGT_PRODAT_ESCO','8.1.1',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL på Z14V'),
 ('TGT_PRODAT_ESCO','8.1.1',6,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på Z14V'),
 ('TGT_PRODAT_ESCO','8.1.2',1,'PRODAT','Z13','outbound',null,true,'V','Skicka PRODAT Z13'),
 ('TGT_PRODAT_ESCO','8.1.2',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_ESCO','8.1.2',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_ESCO','8.1.2',4,'PRODAT','Z14','inbound',null,true,'N','Ta emot PRODAT Z14N'),
 ('TGT_PRODAT_ESCO','8.1.2',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL på Z14N'),
 ('TGT_PRODAT_ESCO','8.1.2',6,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på Z14N'),
 ('TGT_PRODAT_ESCO','8.1.3',1,'PRODAT','Z13','outbound',null,true,'VH','Skicka PRODAT Z13'),
 ('TGT_PRODAT_ESCO','8.1.3',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_ESCO','8.1.3',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_ESCO','8.1.3',4,'PRODAT','Z14','inbound',null,true,'VH,V','Ta emot PRODAT Z14VH/Z14V'),
 ('TGT_PRODAT_ESCO','8.1.3',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL på Z14VH/Z14V'),
 ('TGT_PRODAT_ESCO','8.1.3',6,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på Z14VH/Z14V'),
 ('TGT_PRODAT_ESCO','8.2.1',1,'PRODAT','Z14','inbound',null,true,'V','Ta emot felaktig PRODAT Z14V'),
 ('TGT_PRODAT_ESCO','8.2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL på Z14V'),
 ('TGT_PRODAT_ESCO','8.2.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK på Z14V'),
 ('TGT_PRODAT_ESCO','9.1.1',1,'PRODAT','Z15','inbound',null,true,'V','Ta emot PRODAT Z15V'),
 ('TGT_PRODAT_ESCO','9.1.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL på Z15V'),
 ('TGT_PRODAT_ESCO','9.1.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på Z15V'),
 ('TGT_PRODAT_ESCO','9.1.2',1,'PRODAT','Z18','outbound',null,true,'V','Skicka PRODAT Z18V'),
 ('TGT_PRODAT_ESCO','9.1.2',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_ESCO','9.1.2',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_ESCO','9.1.2',4,'PRODAT','Z15','inbound',null,true,'V','Ta emot PRODAT Z15V'),
 ('TGT_PRODAT_ESCO','9.1.2',5,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka CONTRL på Z15V'),
 ('TGT_PRODAT_ESCO','9.1.2',6,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK på Z15V'),
 ('TGT_PRODAT_ESCO','9.2.1',1,'PRODAT','Z15','inbound',null,true,'V','Ta emot felaktig PRODAT Z15V'),
 ('TGT_PRODAT_ESCO','9.2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL på Z15V'),
 ('TGT_PRODAT_ESCO','9.2.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK på Z15V'),
 ('TGT_PRODAT_SUPPLIER','2.2.1',1,'PRODAT','Z06','inbound',null,true,null,'Ta emot felaktig PRODAT Z06'),
 ('TGT_PRODAT_SUPPLIER','2.2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.2.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.2.2',1,'PRODAT','Z06','inbound',null,true,null,'Ta emot felaktig PRODAT Z06'),
 ('TGT_PRODAT_SUPPLIER','2.2.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.2.2',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.3.1',1,'PRODAT','Z10','inbound',null,true,null,'Ta emot PRODAT Z10'),
 ('TGT_PRODAT_SUPPLIER','2.3.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.3.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.3.2',1,'PRODAT','Z10','inbound',null,true,null,'Ta emot PRODAT Z10'),
 ('TGT_PRODAT_SUPPLIER','2.3.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.3.2',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.4.1',1,'PRODAT','Z10','inbound',null,true,null,'Ta emot felaktig PRODAT Z10'),
 ('TGT_PRODAT_SUPPLIER','2.4.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.4.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.4.2',1,'PRODAT','Z10','inbound',null,true,null,'Ta emot felaktig PRODAT Z10'),
 ('TGT_PRODAT_SUPPLIER','2.4.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.4.2',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.5.1',1,'PRODAT','Z09','outbound',null,true,null,'Skicka PRODAT Z09'),
 ('TGT_PRODAT_SUPPLIER','2.5.1',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.5.1',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.5.2',1,'PRODAT','Z09','outbound',null,true,null,'Skicka PRODAT Z09'),
 ('TGT_PRODAT_SUPPLIER','2.5.2',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.5.2',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','2.5.3',1,'PRODAT','Z09','outbound',null,true,null,'Skicka PRODAT Z09'),
 ('TGT_PRODAT_SUPPLIER','2.5.3',2,'CONTRL','CONTRL','inbound','positive',true,null,'Ta emot positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','2.5.3',3,'APERAK','APERAK','inbound','positive',true,null,'Ta emot positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','3.1.1',1,'PRODAT','Z05','inbound',null,true,null,'Ta emot PRODAT Z05'),
 ('TGT_PRODAT_SUPPLIER','3.1.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','3.1.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','3.1.2',1,'PRODAT','Z05','inbound',null,true,null,'Ta emot PRODAT Z05'),
 ('TGT_PRODAT_SUPPLIER','3.1.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','3.1.2',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_PRODAT_SUPPLIER','3.2.1',1,'PRODAT','Z05','inbound',null,true,null,'Ta emot felaktig PRODAT Z05'),
 ('TGT_PRODAT_SUPPLIER','3.2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_PRODAT_SUPPLIER','3.2.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U1.1.1',1,'UTILTS','S02','inbound',null,true,null,'Ta emot UTILTS S02'),
 ('TGT_UTILTS_SUPPLIER','U1.1.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.1.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1',1,'UTILTS','S02','inbound',null,true,null,'Ta emot felaktig UTILTS S02'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2',1,'UTILTS','S02','inbound',null,true,null,'Ta emot felaktig UTILTS S02'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1',1,'UTILTS','S03','inbound',null,true,null,'Ta emot UTILTS S03'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U1.4.1',1,'UTILTS','S03','inbound',null,true,null,'Ta emot felaktig UTILTS S03'),
 ('TGT_UTILTS_SUPPLIER','U1.4.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.4.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U1.4.2',1,'UTILTS','S03','inbound',null,true,null,'Ta emot felaktig UTILTS S03'),
 ('TGT_UTILTS_SUPPLIER','U1.4.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.4.2',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U1.4.2',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1b',1,'UTILTS','S02','inbound',null,true,null,'Ta emot felaktig UTILTS S02'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.2.1b',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2b',1,'UTILTS','S02','inbound',null,true,null,'Ta emot felaktig UTILTS S02'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2b',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U1.2.2b',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1b',1,'UTILTS','S03','inbound',null,true,null,'Ta emot UTILTS S03'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U1.3.1b',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.1',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.2',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.2',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.5',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.5',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.5',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.6',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.6',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.6',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.7',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.7',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.7',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.2.2',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2.2',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.3.2',1,'UTILTS','E31','inbound',null,true,null,'Ta emot UTILTS E31'),
 ('TGT_UTILTS_SUPPLIER','U2.3.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.3.2',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.4.1',1,'UTILTS','E31','inbound',null,true,null,'Ta emot felaktig UTILTS E31'),
 ('TGT_UTILTS_SUPPLIER','U2.4.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.4.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.4.3',1,'UTILTS','E31','inbound',null,true,null,'Ta emot felaktig UTILTS E31'),
 ('TGT_UTILTS_SUPPLIER','U2.4.3',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.4.3',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.4.3',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_ESCO','U3.1.1',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_ESCO','U3.1.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_ESCO','U3.1.1',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_ESCO','U3.1.2',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_ESCO','U3.1.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_ESCO','U3.1.2',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_ESCO','U3.2.1',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_ESCO','U3.2.1',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_ESCO','U3.2.1',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_ESCO','U3.2.2',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_ESCO','U3.2.2',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_ESCO','U3.2.2',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_ESCO','U3.2.2',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4b',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.4b',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8b',1,'UTILTS','E66','inbound',null,true,null,'Ta emot UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.1.8b',3,'APERAK','APERAK','outbound','positive',true,null,'Skicka positiv APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1b',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2.1b',3,'APERAK','APERAK','outbound','negative',true,null,'Skicka negativ APERAK'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3b',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3b',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.2.3b',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4b',1,'UTILTS','E66','inbound',null,true,null,'Ta emot felaktig UTILTS E66'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4b',2,'CONTRL','CONTRL','outbound','positive',true,null,'Skicka positiv CONTRL'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4b',3,'UTILTS_ERR','UTILTS_ERR','outbound','negative',true,null,'Skicka UTILTS-ERR'),
 ('TGT_UTILTS_SUPPLIER','U2.2.4b',4,'APERAK','APERAK','inbound',null,false,null,'Ta emot APERAK på UTILTS-ERR');

INSERT INTO public.ediel_test_suites(suite_key,name,category,actor_role,description) VALUES
 ('TGT_PRODAT_SUPPLIER','TGT PRODAT leverantör','tgt','supplier','Leverantörens TGT PRODAT 1.x-3.x.'),
 ('TGT_UTILTS_SUPPLIER','TGT UTILTS leverantör','tgt','supplier','Leverantörens TGT UTILTS U1.x-U2.x.')
ON CONFLICT (suite_key) DO NOTHING;

INSERT INTO public.ediel_test_cases(suite_id,suite_key,test_case_code,name,actor_role,message_family,message_code,subtype,
 direction,expected_contrl,expected_aperak,expected_utilts_err,expected_status,rule_version,test_data_source,notes)
SELECT s.id,c.suite_key,c.code,c.name,c.actor_role,c.family,c.message_code,c.subtype,c.direction,c.contrl,c.aperak,
 c.utilts_err,'passed','rulebook-2026A','code-registry','{"source":"code_registry"}'
FROM pg_temp.gridex_case_facts c JOIN public.ediel_test_suites s ON s.suite_key=c.suite_key
ON CONFLICT (suite_key,test_case_code) DO UPDATE SET name=excluded.name,actor_role=excluded.actor_role,
 message_family=excluded.message_family,message_code=excluded.message_code,subtype=excluded.subtype,
 direction=excluded.direction,expected_contrl=excluded.expected_contrl,expected_aperak=excluded.expected_aperak,
 expected_utilts_err=excluded.expected_utilts_err,expected_status=excluded.expected_status,
 rule_version=excluded.rule_version,test_data_source=excluded.test_data_source,
 notes=coalesce(public.ediel_test_cases.notes,'{}')||excluded.notes,is_active=true,updated_at=now();

DELETE FROM public.ediel_test_steps t USING public.ediel_test_cases c,pg_temp.gridex_case_facts f
WHERE t.test_case_id=c.id AND c.suite_key=f.suite_key AND c.test_case_code=f.code;
INSERT INTO public.ediel_test_steps(test_case_id,step_no,name,expected_family,expected_code,expected_direction,expected_ack,notes)
SELECT c.id,s.step_no,s.title,s.family,s.step_code,s.direction,s.outcome,
 jsonb_build_object('required',s.required,'variants',coalesce(to_jsonb(string_to_array(s.variants,',')),'[]'))
FROM pg_temp.gridex_step_facts s JOIN public.ediel_test_cases c ON c.suite_key=s.suite_key AND c.test_case_code=s.code;

-- Varianten står i originalet. Kolumnen message_subtype fylls inte av inläsningen, så originalet är källan.
CREATE FUNCTION gridex_ediel_readiness.test_message_variant_v1(p_raw text,p_family text,p_code text)
RETURNS text LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(p_raw); kinds text[]; reference text; resolutions text[];
BEGIN
 IF tokens IS NULL THEN RETURN NULL; END IF;
 IF upper(p_family)='PRODAT' THEN
  SELECT array_agg(DISTINCT cav.token#>>'{elements,1,0}') INTO kinds
  FROM jsonb_array_elements(tokens) WITH ORDINALITY cci(token,n)
  JOIN jsonb_array_elements(tokens) WITH ORDINALITY cav(token,n) ON cav.n=cci.n+1
  WHERE cci.token->>'tag'='CCI' AND cci.token#>>'{elements,2,0}'='Z13' AND cav.token->>'tag'='CAV';
  IF cardinality(kinds) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
  RETURN CASE kinds[1] WHEN 'Z22' THEN 'L' WHEN 'Z23' THEN 'LK' WHEN 'Z24' THEN 'C' WHEN 'Z25' THEN 'H' WHEN 'Z27' THEN 'B'
   WHEN 'Z70' THEN 'D' WHEN 'E34' THEN 'E' WHEN 'E64' THEN 'F' WHEN 'E32' THEN 'G' WHEN 'S17' THEN 'V' WHEN 'S18' THEN 'VH'
   WHEN 'S19' THEN 'S' WHEN 'Z96' THEN 'N' END;
 END IF;
 IF upper(p_family)<>'UTILTS' THEN RETURN NULL; END IF;
 IF upper(p_code)='E31' THEN RETURN 'SCH'; END IF;
 IF upper(p_code)<>'E66' THEN RETURN NULL; END IF;
 SELECT upper(max(t#>>'{elements,7,0}') FILTER (WHERE t->>'tag'='UNB')),
  array_agg(DISTINCT t#>>'{elements,1,1}')
   FILTER (WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'='354')
 INTO reference,resolutions FROM jsonb_array_elements(tokens) t;
 IF cardinality(resolutions)>1 THEN RETURN NULL; END IF;
 -- 23-...-E66-T är kvartsvärden och 23-...-E66-S är månadsvis avläsning. Filens upplösning får inte säga emot.
 IF reference LIKE '%E66-T%' OR (reference NOT LIKE '%E66-S%' AND resolutions[1] IN ('15','PT15M','15M')) THEN RETURN 'KVART'; END IF;
 IF reference LIKE '%E66-S%' AND resolutions[1] IN ('15','PT15M','15M') THEN RETURN NULL; END IF;
 IF reference LIKE '%E66-S%' OR resolutions[1] IS NOT NULL THEN RETURN 'SCH'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.test_message_variant_v1(text,text,text) FROM PUBLIC;

-- Transportjournalens kvitto för ett utgående meddelande. Ett nekat försök utan ett senare kvitto räcker inte.
CREATE FUNCTION gridex_ediel_readiness.test_transport_receipt_v1(p_company_id uuid,p_message_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN count(*)=0 THEN NULL ELSE jsonb_build_object('accepted',bool_or(accepted),'journal',
   (array_agg(journal ORDER BY at) FILTER (WHERE accepted))[1],'accepted_at',min(at) FILTER (WHERE accepted)) END
 FROM (SELECT a.classification='accepted' AS accepted,'smtp' AS journal,a.observed_at AS at
    FROM gridex_ediel_transport.attempts a
    WHERE a.company_id=p_company_id AND a.message_id=p_message_id AND a.classification IS NOT NULL
   UNION ALL
   SELECT e.facts->>'classification'='accepted','dispatch',e.observed_at FROM gridex_outbound_dispatch.events e
    WHERE e.company_id=p_company_id AND e.message_id=p_message_id AND e.kind='provider_result') r
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.test_transport_receipt_v1(uuid,uuid) FROM PUBLIC;

ALTER TABLE public.actor_test_attempt_evidence DROP CONSTRAINT actor_test_attempt_evidence_role_check;
ALTER TABLE public.actor_test_attempt_evidence ADD CONSTRAINT actor_test_attempt_evidence_role_check CHECK (evidence_role IN
 ('source_message','transport_acceptance','positive_contrl','negative_contrl','positive_aperak','negative_aperak',
  'utilts_inbound','utilts_error_outbound','final_portal_aperak','portal_identity','followup_message'));

-- Beviset följer definitionens steg. Regler som redan gällde för L2-L5 är oförändrade.
CREATE OR REPLACE FUNCTION public.canonical_record_actor_test_evidence(p_command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_company_id uuid:=(p_command->>'company_id')::uuid;
  v_run_id uuid:=(p_command->>'test_run_id')::uuid;
  v_actor_user_id uuid:=nullif(p_command->>'actor_user_id','')::uuid;
  v_test_case_code text:=upper(coalesce(p_command->>'test_case_code',p_command->>'test_case_key'));
  v_idempotency_key text:=p_command->>'idempotency_key';
  v_run public.ediel_test_runs%rowtype;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_test_case public.ediel_test_cases%rowtype;
  v_source public.ediel_messages%rowtype;
  v_contrl public.ediel_messages%rowtype;
  v_aperak public.ediel_messages%rowtype;
  v_utilts_err public.ediel_messages%rowtype;
  v_final_aperak public.ediel_messages%rowtype;
  v_actor_role text;
  v_expected_direction text;
  v_portal_ediel_id text;
  v_definition_count integer;
  v_match_count integer;
  v_step_count integer;
  v_step record;
  v_message public.ediel_messages%rowtype;
  v_business public.ediel_messages%rowtype;
  v_receipt jsonb;
  v_steps jsonb:='[]';
  v_links jsonb:='[]';
  v_attempt_id uuid;
  v_evidence jsonb;
  v_evidence_digest text;
  v_existing jsonb;
  v_result jsonb;
  v_event_id uuid;
begin
  if v_company_id is null or v_run_id is null or v_actor_user_id is null
     or nullif(v_test_case_code,'') is null
     or nullif(btrim(v_idempotency_key),'') is null then
    raise exception 'company_run_case_actor_and_idempotency_required';
  end if;

  if not public.gridex_actor_has_company_permission(
    v_actor_user_id,v_company_id,'ediel_testing.write'
  ) then
    raise exception using errcode='42501',message='ediel_testing_write_permission_denied';
  end if;

  select result_payload into v_existing from public.canonical_command_results
  where company_id=v_company_id and command_type='ediel.test.evidence.record' and idempotency_key=v_idempotency_key;
  if found then return v_existing; end if;

  select * into v_run from public.ediel_test_runs
  where id=v_run_id and company_id=v_company_id for update;
  if not found then raise exception 'tenant_scoped_test_run_not_found'; end if;
  if v_run.environment_type='production'::public.ediel_environment_type
     or lower(coalesce(v_run.environment,''))<>'test' then
    raise exception 'production_or_conflicting_run_cannot_be_test_evidence';
  end if;
  if upper(v_run.test_case_code)<>v_test_case_code then raise exception 'test_case_does_not_match_run'; end if;
  if nullif(btrim(v_run.test_suite),'') is null
     or nullif(btrim(v_run.setup_package),'') is null
     or nullif(btrim(v_run.message_family),'') is null
     or nullif(btrim(v_run.rulebook_version),'') is null then
    raise exception 'test_run_canonical_identity_incomplete';
  end if;

  v_actor_role:=case lower(coalesce(nullif(v_run.actor_role,''),v_run.role_code))
    when 'supplier' then 'supplier'
    when 'esco' then 'energy_service_company'
    when 'energy_service_company' then 'energy_service_company'
    else null
  end;
  if v_actor_role is null then raise exception 'unknown_actor_role_blocks_evidence'; end if;
  if lower(v_run.role_code) not in ('supplier','esco','energy_service_company') then
    raise exception 'unknown_role_code_blocks_evidence';
  end if;

  select count(*) into v_definition_count
  from public.ediel_test_cases tc
  where upper(tc.test_case_code)=v_test_case_code
    and tc.is_active
    and lower(tc.actor_role)=v_actor_role
    and upper(tc.message_family)=upper(v_run.message_family)
    and (
      (v_run.environment_type='agt_test'::public.ediel_environment_type and left(upper(tc.suite_key),4)='AGT_')
      or (v_run.environment_type='tgt_test'::public.ediel_environment_type and left(upper(tc.suite_key),4)='TGT_')
      or v_run.environment_type='bilateral_test'::public.ediel_environment_type
    );
  if v_definition_count<>1 then raise exception 'canonical_test_definition_missing_or_ambiguous'; end if;

  select * into strict v_test_case
  from public.ediel_test_cases tc
  where upper(tc.test_case_code)=v_test_case_code
    and tc.is_active
    and lower(tc.actor_role)=v_actor_role
    and upper(tc.message_family)=upper(v_run.message_family)
    and (
      (v_run.environment_type='agt_test'::public.ediel_environment_type and left(upper(tc.suite_key),4)='AGT_')
      or (v_run.environment_type='tgt_test'::public.ediel_environment_type and left(upper(tc.suite_key),4)='TGT_')
      or v_run.environment_type='bilateral_test'::public.ediel_environment_type
    );

  if v_test_case.rule_version is null
     or v_test_case.rule_version<>v_run.rulebook_version then
    raise exception 'test_definition_rulebook_does_not_match_run';
  end if;
  if v_test_case.subtype is not null
     and upper(split_part(coalesce(v_run.message_variant,''),' ',greatest(1,cardinality(string_to_array(v_run.message_variant,' ')))))<>upper(v_test_case.subtype) then
    raise exception 'message_variant_does_not_match_test_definition';
  end if;
  if v_run.configuration_snapshot_id is null then raise exception 'test_run_configuration_snapshot_required'; end if;
  select * into v_snapshot from public.ediel_configuration_snapshots
  where id=v_run.configuration_snapshot_id and company_id=v_company_id;
  if not found then raise exception 'test_run_snapshot_not_found_for_tenant'; end if;
  if v_run.configuration_hash is distinct from v_snapshot.configuration_hash then
    raise exception 'test_run_snapshot_hash_mismatch';
  end if;
  if coalesce(v_run.is_stale,false) then raise exception 'stale_test_run_cannot_pass'; end if;

  if not exists(
    select 1 from public.ediel_active_test_configurations c
    where c.company_id=v_company_id and c.environment='test' and c.status='active'
      and c.configuration_snapshot_id=v_snapshot.id
      and c.test_suite=v_run.test_suite
      and lower(c.actor_role)=v_actor_role
      and upper(c.message_family)=upper(v_run.message_family)
      and c.setup_package=v_run.setup_package
  ) then raise exception 'run_snapshot_is_not_current_active_test_configuration'; end if;

  select route->>'receiver_ediel_id' into v_portal_ediel_id
  from jsonb_array_elements(coalesce(v_snapshot.payload->'routes','[]'::jsonb)) route
  where route->>'id'=v_snapshot.primary_test_route_id::text
    and lower(coalesce(route->>'environment','test'))='test'
    and coalesce((route->>'is_active')::boolean,true)
    and coalesce((route->>'is_enabled')::boolean,true)
  limit 1;
  if nullif(btrim(v_snapshot.test_ediel_id),'') is null
     or nullif(btrim(v_portal_ediel_id),'') is null then
    raise exception 'snapshot_test_actor_or_portal_identity_missing';
  end if;

  v_expected_direction:=case lower(v_test_case.direction)
    when 'actor_to_portal' then 'outbound'
    when 'portal_to_actor' then 'inbound'
    when 'inbound' then 'inbound'
    when 'outbound' then 'outbound'
    else null
  end;
  if v_expected_direction is null then raise exception 'unknown_test_direction_blocks_evidence'; end if;
  select count(*) into v_step_count from public.ediel_test_steps where test_case_id=v_test_case.id;
  if v_step_count=0 then raise exception 'canonical_test_steps_missing'; end if;
  if lower(v_test_case.expected_contrl)='depends' then raise exception 'ambiguous_contrl_definition_blocks_pass'; end if;
  if lower(v_test_case.expected_aperak)='depends' then raise exception 'ambiguous_aperak_definition_blocks_pass'; end if;
  if lower(v_test_case.expected_utilts_err)='depends' then
    raise exception 'utilts_full_chain_requires_explicit_utilts_err_definition';
  end if;

  -- Varje steg i definitionen prövas i ordning. En kvittens hör till det senaste affärsmeddelandet, och
  -- portalens APERAK efter ett felmeddelande hör till felmeddelandet.
  for v_step in
    select s.step_no,upper(s.expected_family) as family,upper(s.expected_code) as code,s.expected_direction as direction,
      lower(s.expected_ack) as outcome,coalesce((s.notes->>'required')::boolean,true) as required,
      coalesce(s.notes->'variants','[]'::jsonb) as variants,
      count(*) over (partition by upper(s.expected_family),upper(s.expected_code),s.expected_direction) as same_steps,
      row_number() over (partition by upper(s.expected_family),upper(s.expected_code),s.expected_direction order by s.step_no) as same_no
    from public.ediel_test_steps s where s.test_case_id=v_test_case.id order by s.step_no
  loop
    v_message:=null;
    if v_step.family=upper(v_test_case.message_family) then
      select count(*) into v_match_count
      from public.ediel_test_run_messages trm
      join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
      where trm.company_id=v_company_id and trm.test_run_id=v_run_id
        and m.environment='test' and m.test_flag=1
        and m.created_at>=coalesce(v_run.started_at,v_run.created_at)
        and m.direction=v_step.direction
        and upper(m.message_family)=v_step.family and upper(coalesce(m.message_code,''))=v_step.code
        and ((v_step.direction='outbound' and m.sender_ediel_id=v_snapshot.test_ediel_id and m.receiver_ediel_id=v_portal_ediel_id)
          or (v_step.direction='inbound' and m.sender_ediel_id=v_portal_ediel_id and m.receiver_ediel_id=v_snapshot.test_ediel_id));
      if v_match_count<>v_step.same_steps then
        raise exception '%',case when v_source.id is null then 'source_message_missing_or_ambiguous' else 'followup_message_missing_or_ambiguous' end;
      end if;
      select m.* into strict v_message
      from public.ediel_test_run_messages trm
      join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
      where trm.company_id=v_company_id and trm.test_run_id=v_run_id
        and m.environment='test' and m.test_flag=1
        and m.created_at>=coalesce(v_run.started_at,v_run.created_at)
        and m.direction=v_step.direction
        and upper(m.message_family)=v_step.family and upper(coalesce(m.message_code,''))=v_step.code
        and ((v_step.direction='outbound' and m.sender_ediel_id=v_snapshot.test_ediel_id and m.receiver_ediel_id=v_portal_ediel_id)
          or (v_step.direction='inbound' and m.sender_ediel_id=v_portal_ediel_id and m.receiver_ediel_id=v_snapshot.test_ediel_id))
      order by m.created_at,m.id offset v_step.same_no-1 limit 1;
      if jsonb_array_length(v_step.variants)>0 and not v_step.variants ? coalesce(
        nullif(upper(btrim(v_message.message_subtype)),''),
        gridex_ediel_readiness.test_message_variant_v1(v_message.raw_payload,v_message.message_family,v_message.message_code),'') then
        raise exception '%',case v_test_case_code when 'UL2' then 'ul2_requires_kvart_resolution'
          when 'UL3' then 'ul3_requires_sch_resolution' else 'message_variant_does_not_match_test_step' end;
      end if;
      if v_business.id is not null and v_message.created_at<v_business.created_at then
        raise exception 'followup_message_out_of_order';
      end if;
      if v_source.id is null then v_source:=v_message; end if;
      v_business:=v_message;
    elsif v_step.family='UTILTS_ERR' then
      select count(*) into v_match_count
      from public.ediel_test_run_messages trm
      join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
      where trm.company_id=v_company_id and trm.test_run_id=v_run_id
        and upper(m.message_family)='UTILTS_ERR' and m.related_message_id=v_business.id
        and m.direction=v_step.direction and m.environment='test' and m.test_flag=1
        and m.receiver_ediel_id=v_portal_ediel_id
        and m.status in ('provider_accepted','sent','delivered','acknowledged');
      if v_match_count>1 or (v_match_count=0 and v_step.required) then
        raise exception 'expected_utilts_err_missing_or_ambiguous';
      end if;
      continue when v_match_count=0;
      select m.* into strict v_message
      from public.ediel_test_run_messages trm
      join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
      where trm.company_id=v_company_id and trm.test_run_id=v_run_id
        and upper(m.message_family)='UTILTS_ERR' and m.related_message_id=v_business.id
        and m.direction=v_step.direction and m.environment='test' and m.test_flag=1
        and m.receiver_ediel_id=v_portal_ediel_id
        and m.status in ('provider_accepted','sent','delivered','acknowledged');
      v_utilts_err:=v_message;
    elsif v_step.family in ('CONTRL','APERAK') then
      -- Kvittensen går åt motsatt håll mot det den svarar på.
      select count(*) into v_match_count
      from public.ediel_test_run_messages trm
      join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
      where trm.company_id=v_company_id and trm.test_run_id=v_run_id
        and upper(m.message_family)=v_step.family and m.direction=v_step.direction
        and m.related_message_id=case when v_step.family='APERAK' and v_utilts_err.id is not null and v_step.direction='inbound'
          then v_utilts_err.id else v_business.id end
        and m.environment='test' and m.test_flag=1
        and (v_step.outcome is null or m.ack_outcome=v_step.outcome)
        and ((m.direction='inbound' and m.sender_ediel_id=v_portal_ediel_id
            and (v_utilts_err.id is null or m.receiver_ediel_id=v_snapshot.test_ediel_id))
          or (m.direction='outbound' and m.receiver_ediel_id=v_portal_ediel_id
            and m.status in ('provider_accepted','sent','delivered','acknowledged')));
      if v_match_count>1 or (v_match_count=0 and v_step.required) then
        raise exception '%',case when v_step.family='CONTRL' then 'expected_contrl_missing_or_ambiguous'
          when v_utilts_err.id is not null then 'final_portal_aperak_missing_or_ambiguous'
          else 'expected_aperak_missing_or_ambiguous' end;
      end if;
      continue when v_match_count=0;
      select m.* into strict v_message
      from public.ediel_test_run_messages trm
      join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
      where trm.company_id=v_company_id and trm.test_run_id=v_run_id
        and upper(m.message_family)=v_step.family and m.direction=v_step.direction
        and m.related_message_id=case when v_step.family='APERAK' and v_utilts_err.id is not null and v_step.direction='inbound'
          then v_utilts_err.id else v_business.id end
        and m.environment='test' and m.test_flag=1
        and (v_step.outcome is null or m.ack_outcome=v_step.outcome)
        and ((m.direction='inbound' and m.sender_ediel_id=v_portal_ediel_id
            and (v_utilts_err.id is null or m.receiver_ediel_id=v_snapshot.test_ediel_id))
          or (m.direction='outbound' and m.receiver_ediel_id=v_portal_ediel_id
            and m.status in ('provider_accepted','sent','delivered','acknowledged')));
      if v_step.family='CONTRL' then if v_contrl.id is null then v_contrl:=v_message; end if;
      elsif v_utilts_err.id is not null then v_final_aperak:=v_message;
      elsif v_aperak.id is null then v_aperak:=v_message; end if;
    else
      raise exception 'unknown_test_step_blocks_evidence';
    end if;

    -- Simulerade portalsvar är till för övning och blir aldrig bevis.
    if v_message.mailbox='tgt-mock-portal' or v_message.parsed_payload->>'mockOnly'='true'
       or v_message.parsed_payload->>'source'='batch_6e1_tgt_mock_portal_response' or v_message.validation_report->>'mockOnly'='true' then
      raise exception 'simulated_message_cannot_be_test_evidence';
    end if;
    v_receipt:=null;
    if v_message.direction='outbound' then
      v_receipt:=gridex_ediel_readiness.test_transport_receipt_v1(v_company_id,v_message.id);
      if v_message.status not in ('provider_accepted','sent','delivered','acknowledged')
         or (v_receipt->>'accepted')::boolean is false then
        raise exception 'source_message_has_no_strict_transport_acceptance';
      end if;
    end if;
    v_steps:=v_steps||jsonb_build_object('step_no',v_step.step_no,'message_id',v_message.id);
    v_links:=v_links||jsonb_build_object('id',v_message.id,'receipt',null,'role',case
      when v_message.id=v_source.id then 'source_message'
      when v_step.family=upper(v_test_case.message_family) then 'followup_message'
      when v_step.family='UTILTS_ERR' then 'utilts_error_outbound'
      when v_step.family='APERAK' and v_utilts_err.id is not null then 'final_portal_aperak'
      else case when v_message.ack_outcome='negative' then 'negative_' else 'positive_' end||lower(v_step.family) end);
    if v_message.id=v_source.id then
      v_links:=v_links||jsonb_build_object('id',v_message.id,'receipt',null,'role','portal_identity');
      if upper(v_test_case.message_family)='UTILTS' then
        v_links:=v_links||jsonb_build_object('id',v_message.id,'receipt',null,'role','utilts_inbound');
      end if;
    end if;
    -- Transportbeviset hör till det vi har sänt, och bara när journalen har mottagarens kvitto.
    if (v_receipt->>'accepted')::boolean then
      v_links:=v_links||jsonb_build_object('id',v_message.id,'receipt',v_receipt,'role','transport_acceptance');
    end if;
  end loop;

  -- Ett svar som definitionen inte har är ett avvikande utfall.
  if exists(
    select 1 from public.ediel_test_run_messages trm
    join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
    where trm.company_id=v_company_id and trm.test_run_id=v_run_id and m.environment='test' and m.test_flag=1
      and m.related_message_id=v_source.id and upper(m.message_family)='CONTRL' and lower(v_test_case.expected_contrl)='not_expected'
  ) then raise exception 'unexpected_contrl_message'; end if;
  if exists(
    select 1 from public.ediel_test_run_messages trm
    join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
    where trm.company_id=v_company_id and trm.test_run_id=v_run_id and m.environment='test' and m.test_flag=1
      and m.related_message_id=v_source.id and upper(m.message_family)='APERAK' and lower(v_test_case.expected_aperak)='not_expected'
  ) then raise exception 'unexpected_aperak_message'; end if;
  if exists(
    select 1 from public.ediel_test_run_messages trm
    join public.ediel_messages m on m.id=trm.ediel_message_id and m.company_id=trm.company_id
    where trm.company_id=v_company_id and trm.test_run_id=v_run_id and m.environment='test' and m.test_flag=1
      and m.related_message_id=v_source.id and upper(m.message_family)='UTILTS_ERR' and lower(v_test_case.expected_utilts_err)='not_expected'
  ) then raise exception 'unexpected_utilts_err_message'; end if;

  v_evidence:=jsonb_build_object(
    'verification','server_derived',
    'test_case_code',v_test_case_code,
    'test_definition_id',v_test_case.id,
    'expected_step_count',v_step_count,
    'steps',v_steps,
    'source_message_id',v_source.id,
    'contrl_message_id',v_contrl.id,
    'aperak_message_id',v_aperak.id,
    'utilts_err_message_id',v_utilts_err.id,
    'final_aperak_message_id',v_final_aperak.id,
    'portal_ediel_id',v_portal_ediel_id,
    'configuration_snapshot_id',v_snapshot.id,
    'configuration_hash',v_snapshot.configuration_hash,
    'rulebook_version',v_run.rulebook_version
  );
  v_evidence_digest:=encode(extensions.digest(convert_to(v_evidence::text,'utf8'),'sha256'::text),'hex');

  insert into public.actor_test_attempts(
    company_id,test_run_id,test_case_code,environment_type,actor_role,role_code,
    test_suite,setup_package,message_family,message_variant,status,machine_verified,
    configuration_snapshot_id,configuration_hash,rulebook_version,engine_version,
    started_at,completed_at,evidence_digest,created_by
  ) values (
    v_company_id,v_run_id,v_test_case_code,v_run.environment_type,v_actor_role,v_run.role_code,
    v_run.test_suite,v_run.setup_package,upper(v_run.message_family),v_run.message_variant,'passed',true,
    v_snapshot.id,v_snapshot.configuration_hash,coalesce(v_run.rulebook_version,'unknown'),
    v_run.engine_version,coalesce(v_run.started_at,v_run.created_at),now(),v_evidence_digest,v_actor_user_id
  ) returning id into v_attempt_id;

  insert into public.actor_test_attempt_evidence(
    company_id,attempt_id,test_run_id,ediel_message_id,evidence_role,source_message_id,
    correlation_snapshot,transport_status_snapshot,message_hash,configuration_snapshot_id
  )
  select v_company_id,v_attempt_id,v_run_id,m.id,e.role,v_source.id,
    jsonb_build_object(
      'related_message_id',m.related_message_id,'original_message_id',m.original_message_id,
      'original_transaction_id',m.original_transaction_id,'interchange_reference',m.interchange_reference,
      'message_reference',m.message_reference,'transaction_reference',m.transaction_reference,
      'sender_ediel_id',m.sender_ediel_id,'receiver_ediel_id',m.receiver_ediel_id,'ack_outcome',m.ack_outcome,
      'transport_receipt',e.receipt
    ),coalesce(m.status,'unknown'),
    coalesce(m.raw_payload_hash,encode(extensions.digest(convert_to(coalesce(m.raw_payload,''),'utf8'),'sha256'::text),'hex')),
    v_snapshot.id
  from (select (link->>'id')::uuid as message_id,link->>'role' as role,nullif(link->'receipt','null'::jsonb) as receipt
    from jsonb_array_elements(v_links) link) e
  join public.ediel_messages m on m.id=e.message_id and m.company_id=v_company_id;

  insert into public.actor_test_results(
    company_id,test_key,test_name,test_id,package_key,message_family,message_code,direction,
    status,latest_run_at,passed_at,failure_reason,portal_status,raw_payload,
    ediel_test_run_id,contrl_message_id,aperak_message_id,utilts_err_message_id,
    evidence,configuration_snapshot_id,configuration_hash,is_stale,stale_reason,
    created_by,updated_by,created_at,updated_at
  ) values (
    v_company_id,v_test_case_code,coalesce(v_test_case.name,v_test_case.title),null,v_run.setup_package,
    v_test_case.message_family,v_test_case.message_code,v_test_case.direction,
    'passed',now(),now(),null,'Canonical serververifierad evidenskedja.',null,
    v_run_id,v_contrl.id,v_aperak.id,v_utilts_err.id,
    v_evidence,v_snapshot.id,v_snapshot.configuration_hash,false,null,
    v_actor_user_id,v_actor_user_id,now(),now()
  ) on conflict(company_id,test_key) do update set
    status='passed',latest_run_at=excluded.latest_run_at,passed_at=excluded.passed_at,
    failure_reason=null,portal_status=excluded.portal_status,raw_payload=excluded.raw_payload,
    ediel_test_run_id=excluded.ediel_test_run_id,contrl_message_id=excluded.contrl_message_id,
    aperak_message_id=excluded.aperak_message_id,utilts_err_message_id=excluded.utilts_err_message_id,
    evidence=excluded.evidence,configuration_snapshot_id=excluded.configuration_snapshot_id,
    configuration_hash=excluded.configuration_hash,is_stale=false,stale_reason=null,
    updated_by=excluded.updated_by,updated_at=excluded.updated_at;

  update public.ediel_test_runs set status='passed',completed_at=now(),failure_reason=null,updated_by=v_actor_user_id,updated_at=now()
  where id=v_run_id and company_id=v_company_id;

  insert into public.canonical_audit_events(
    company_id,event_type,aggregate_type,aggregate_id,actor_user_id,reason,idempotency_key,after_state,metadata
  ) values (
    v_company_id,'EDIEL_TEST_ATTEMPT_COMPLETED','actor_test_attempt',v_attempt_id,v_actor_user_id,
    'Maskinverifierad komplett evidenskedja.',v_idempotency_key,
    jsonb_build_object('status','passed','machine_verified',true,'configuration_snapshot_id',v_snapshot.id),v_evidence
  );
  insert into public.canonical_domain_events(
    company_id,event_type,aggregate_type,aggregate_id,idempotency_key,payload,created_by
  ) values (
    v_company_id,'EDIEL_TEST_ATTEMPT_COMPLETED','actor_test_attempt',v_attempt_id,v_idempotency_key,
    jsonb_build_object('test_run_id',v_run_id,'test_case_code',v_test_case_code,'status','passed',
      'configuration_snapshot_id',v_snapshot.id,'evidence_digest',v_evidence_digest),v_actor_user_id
  ) returning id into v_event_id;
  insert into public.canonical_event_outbox(company_id,domain_event_id,topic,idempotency_key,payload)
  values(v_company_id,v_event_id,'ediel.test.attempt.completed',v_idempotency_key,
    jsonb_build_object('attempt_id',v_attempt_id,'test_run_id',v_run_id,'status','passed'));

  v_result:=jsonb_build_object('attempt_id',v_attempt_id,'status','passed','machine_verified',true,
    'configuration_snapshot_id',v_snapshot.id,'evidence_digest',v_evidence_digest);
  insert into public.canonical_command_results(company_id,command_type,idempotency_key,request_payload,result_payload,actor_user_id)
  values(v_company_id,'ediel.test.evidence.record',v_idempotency_key,p_command,v_result,v_actor_user_id);
  return v_result;
end;
$$;
-- PROD-28, GDX-08
CREATE OR REPLACE FUNCTION public.canonical_bind_test_run_active_configuration() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_actor_role text;
  v_environment_type public.ediel_environment_type;
  v_message_family text;
  v_definition_count integer;
  v_definition public.ediel_test_cases%rowtype;
  v_config_count integer;
  v_config public.ediel_active_test_configurations%rowtype;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_actor public.ediel_actor_settings%rowtype;
  v_route public.ediel_route_profiles%rowtype;
begin
  if lower(coalesce(new.environment,'test')) <> 'test' then return new; end if;
  if new.company_id is null then return new; end if;
  -- Ett avbrott eller ett underkännande måste alltid gå att spara, även när inställningarna har ändrats.
  if tg_op='UPDATE' and lower(coalesce(new.status,'')) in ('cancelled','failed')
     and (new.company_id,new.environment,new.environment_type,new.actor_role,new.role_code,new.test_suite,new.test_case_code,
          new.message_family,new.setup_package,new.configuration_snapshot_id,new.configuration_hash)
       is not distinct from
         (old.company_id,old.environment,old.environment_type,old.actor_role,old.role_code,old.test_suite,old.test_case_code,
          old.message_family,old.setup_package,old.configuration_snapshot_id,old.configuration_hash) then
    return new;
  end if;

  v_actor_role := case lower(coalesce(nullif(new.actor_role,''),new.role_code))
    when 'supplier' then 'supplier'
    when 'electricity_supplier' then 'supplier'
    when 'esco' then 'energy_service_company'
    when 'energy_service_company' then 'energy_service_company'
    else null
  end;
  if v_actor_role is null then return new; end if;

  v_message_family := upper(coalesce(nullif(new.message_family,''),new.test_suite));
  v_environment_type := new.environment_type;

  select count(*) into v_definition_count
  from public.ediel_test_cases tc
  where tc.is_active
    and upper(tc.test_case_code)=upper(new.test_case_code)
    and lower(tc.actor_role)=v_actor_role
    and upper(tc.message_family)=v_message_family;

  if v_definition_count=1 then
    select * into strict v_definition
    from public.ediel_test_cases tc
    where tc.is_active
      and upper(tc.test_case_code)=upper(new.test_case_code)
      and lower(tc.actor_role)=v_actor_role
      and upper(tc.message_family)=v_message_family;

    v_environment_type := case
      when upper(v_definition.suite_key) like 'AGT\_%' escape '\' then 'agt_test'::public.ediel_environment_type
      when upper(v_definition.suite_key) like 'TGT\_%' escape '\' then 'tgt_test'::public.ediel_environment_type
      else coalesce(v_environment_type,'bilateral_test'::public.ediel_environment_type)
    end;
    v_message_family := upper(v_definition.message_family);
    -- Regelversion och variant kommer från fallets rad, lika för alla roller.
    new.rulebook_version := coalesce(v_definition.rule_version,new.rulebook_version);
    new.message_variant := coalesce(nullif(btrim(new.message_variant),''),v_definition.subtype);
  elsif v_definition_count>1 then
    raise exception 'canonical_test_definition_ambiguous_for_run';
  end if;

  select count(*) into v_config_count
  from public.ediel_active_test_configurations c
  where c.company_id=new.company_id
    and c.environment='test'
    and c.status='active'
    and c.environment_type=v_environment_type
    and upper(c.test_suite)=upper(new.test_suite)
    and lower(c.actor_role)=v_actor_role
    and upper(c.message_family)=v_message_family
    and (
      nullif(btrim(new.setup_package),'') is null
      or upper(new.setup_package)=upper(new.test_suite)
      or c.setup_package=new.setup_package
    );

  if v_config_count=0 then
    if coalesce(new.engine_version,'')='actor-testing-evidence-v2'
       or lower(coalesce(new.status,'')) in ('running','passed') then
      raise exception 'active_role_scoped_test_configuration_required';
    end if;
    return new;
  end if;
  if v_config_count>1 then
    raise exception 'active_role_scoped_test_configuration_ambiguous';
  end if;

  select * into strict v_config
  from public.ediel_active_test_configurations c
  where c.company_id=new.company_id
    and c.environment='test'
    and c.status='active'
    and c.environment_type=v_environment_type
    and upper(c.test_suite)=upper(new.test_suite)
    and lower(c.actor_role)=v_actor_role
    and upper(c.message_family)=v_message_family
    and (
      nullif(btrim(new.setup_package),'') is null
      or upper(new.setup_package)=upper(new.test_suite)
      or c.setup_package=new.setup_package
    );

  if v_config.actor_profile_id is null or v_config.route_profile_id is null then
    raise exception 'active_test_configuration_actor_and_route_binding_required';
  end if;

  select * into v_snapshot
  from public.ediel_configuration_snapshots
  where id=v_config.configuration_snapshot_id and company_id=new.company_id;
  if not found then raise exception 'active_test_configuration_snapshot_not_found'; end if;

  select * into v_actor
  from public.ediel_actor_settings
  where id=v_config.actor_profile_id and company_id=new.company_id;
  if not found or lower(coalesce(v_actor.environment,''))<>'test' or coalesce(v_actor.is_active,false)<>true then
    raise exception 'active_test_configuration_actor_invalid';
  end if;

  select * into v_route
  from public.ediel_route_profiles
  where id=v_config.route_profile_id and company_id=new.company_id;
  if not found or lower(coalesce(v_route.environment,''))<>'test'
     or coalesce(v_route.is_active,true)<>true or coalesce(v_route.is_enabled,true)<>true then
    raise exception 'active_test_configuration_route_invalid';
  end if;

  if upper(coalesce(v_route.sender_ediel_id,v_route.own_ediel_id,''))
     <> upper(coalesce(v_actor.actor_ediel_id,v_actor.ediel_id,'')) then
    raise exception 'active_test_configuration_route_sender_actor_mismatch';
  end if;

  new.actor_role := v_actor_role;
  new.message_family := v_message_family;
  new.environment_type := v_environment_type;
  new.setup_package := v_config.setup_package;
  new.actor_profile_id := v_config.actor_profile_id;
  new.route_profile_id := v_config.route_profile_id;
  new.configuration_snapshot_id := v_config.configuration_snapshot_id;
  new.configuration_hash := v_snapshot.configuration_hash;
  return new;
end;
$$;
CREATE OR REPLACE FUNCTION public.canonical_request_actor_test_attestation(p_command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_company_id uuid:=(p_command->>'company_id')::uuid;
  v_run_id uuid:=(p_command->>'test_run_id')::uuid;
  v_actor_user_id uuid:=nullif(p_command->>'actor_user_id','')::uuid;
  v_test_case_code text:=upper(coalesce(p_command->>'test_case_code',p_command->>'test_case_key'));
  v_reason text:=nullif(btrim(p_command->>'reason'),'');
  v_evidence_reference text:=nullif(btrim(p_command->>'evidence_reference'),'');
  v_idempotency_key text:=p_command->>'idempotency_key';
  v_run public.ediel_test_runs%rowtype;
  v_attestation_id uuid;
  v_event_id uuid;
  v_existing jsonb;
  v_result jsonb;
begin
  if v_company_id is null or v_run_id is null or v_actor_user_id is null
     or nullif(v_test_case_code,'') is null or v_reason is null or v_evidence_reference is null
     or nullif(btrim(v_idempotency_key),'') is null then
    raise exception 'manual_attestation_request_fields_required';
  end if;

  if not public.gridex_actor_has_company_permission(
    v_actor_user_id,v_company_id,'ediel_testing.write'
  ) then
    raise exception using errcode='42501',message='ediel_testing_write_permission_denied';
  end if;

  select result_payload into v_existing from public.canonical_command_results
  where company_id=v_company_id and command_type='ediel.test.attestation.request' and idempotency_key=v_idempotency_key;
  if found then
    -- Samma nyckel med ett annat innehåll är inte samma begäran. Den får inte försvinna tyst.
    if exists(select 1 from public.actor_test_manual_attestations a
      where a.id=(v_existing->>'attestation_id')::uuid and a.company_id=v_company_id
        and (a.reason,a.evidence_reference) is distinct from (v_reason,v_evidence_reference)) then
      raise exception 'manual_attestation_request_already_exists';
    end if;
    return v_existing;
  end if;

  select * into v_run from public.ediel_test_runs
  where id=v_run_id and company_id=v_company_id for update;
  if not found then raise exception 'tenant_scoped_test_run_not_found'; end if;
  if upper(v_run.test_case_code)<>v_test_case_code then raise exception 'test_case_does_not_match_run'; end if;
  if v_run.environment_type='production'::public.ediel_environment_type
     or lower(coalesce(v_run.environment,''))<>'test' then
    raise exception 'manual_attestation_requires_consistent_test_environment';
  end if;
  if v_run.status in ('cancelled','failed') then
    raise exception 'cancelled_or_failed_run_cannot_be_manually_attested';
  end if;
  if v_run.configuration_snapshot_id is null or coalesce(v_run.is_stale,false) then
    raise exception 'manual_attestation_requires_current_snapshot';
  end if;
  if not exists(
    select 1 from public.ediel_active_test_configurations c
    where c.company_id=v_company_id and c.environment='test' and c.status='active'
      and c.configuration_snapshot_id=v_run.configuration_snapshot_id
      and c.test_suite=v_run.test_suite and c.setup_package=v_run.setup_package
      and upper(c.message_family)=upper(v_run.message_family)
  ) then raise exception 'manual_attestation_requires_current_active_test_configuration'; end if;

  insert into public.actor_test_manual_attestations(
    company_id,test_run_id,test_case_code,reason,evidence_reference,requested_by,requested_at,status
  ) values (
    v_company_id,v_run_id,v_test_case_code,v_reason,v_evidence_reference,v_actor_user_id,now(),'requested'
  ) returning id into v_attestation_id;

  insert into public.canonical_audit_events(
    company_id,event_type,aggregate_type,aggregate_id,actor_user_id,reason,idempotency_key,after_state
  ) values (
    v_company_id,'EDIEL_TEST_MANUAL_ATTESTATION_REQUESTED','actor_test_attestation',v_attestation_id,
    v_actor_user_id,v_reason,v_idempotency_key,
    jsonb_build_object('status','requested','test_run_id',v_run_id,'test_case_code',v_test_case_code,'evidence_reference',v_evidence_reference)
  );
  insert into public.canonical_domain_events(
    company_id,event_type,aggregate_type,aggregate_id,idempotency_key,payload,created_by
  ) values (
    v_company_id,'EDIEL_TEST_MANUAL_ATTESTATION_REQUESTED','actor_test_attestation',v_attestation_id,
    v_idempotency_key,jsonb_build_object('test_run_id',v_run_id,'test_case_code',v_test_case_code),v_actor_user_id
  ) returning id into v_event_id;
  insert into public.canonical_event_outbox(company_id,domain_event_id,topic,idempotency_key,payload)
  values(v_company_id,v_event_id,'ediel.test.attestation.requested',v_idempotency_key,
    jsonb_build_object('attestation_id',v_attestation_id,'test_run_id',v_run_id));

  v_result:=jsonb_build_object('attestation_id',v_attestation_id,'status','requested','test_run_id',v_run_id);
  insert into public.canonical_command_results(company_id,command_type,idempotency_key,request_payload,result_payload,actor_user_id)
  values(v_company_id,'ediel.test.attestation.request',v_idempotency_key,p_command,v_result,v_actor_user_id);
  return v_result;
end;
$$;
CREATE OR REPLACE FUNCTION public.canonical_approve_actor_test_attestation(p_command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_company_id uuid:=(p_command->>'company_id')::uuid;
  v_attestation_id uuid:=(p_command->>'attestation_id')::uuid;
  v_actor_user_id uuid:=nullif(p_command->>'actor_user_id','')::uuid;
  v_decision_reason text:=nullif(btrim(p_command->>'decision_reason'),'');
  v_idempotency_key text:=p_command->>'idempotency_key';
  v_attestation public.actor_test_manual_attestations%rowtype;
  v_run public.ediel_test_runs%rowtype;
  v_snapshot public.ediel_configuration_snapshots%rowtype;
  v_attempt_id uuid;
  v_event_id uuid;
  v_digest text;
  v_existing jsonb;
  v_result jsonb;
  v_actor_role text;
begin
  if v_company_id is null or v_attestation_id is null or v_actor_user_id is null
     or v_decision_reason is null or nullif(btrim(v_idempotency_key),'') is null then
    raise exception 'manual_attestation_approval_fields_required';
  end if;

  if not public.gridex_actor_has_company_permission(
    v_actor_user_id,v_company_id,'ediel_testing.attest'
  ) then
    raise exception using errcode='42501',message='ediel_testing_attest_permission_denied';
  end if;

  select result_payload into v_existing from public.canonical_command_results
  where company_id=v_company_id and command_type='ediel.test.attestation.approve' and idempotency_key=v_idempotency_key;
  if found then return v_existing; end if;

  select * into v_attestation from public.actor_test_manual_attestations
  where id=v_attestation_id and company_id=v_company_id for update;
  if not found then raise exception 'tenant_scoped_attestation_not_found'; end if;
  if v_attestation.status<>'requested' then raise exception 'attestation_is_not_pending'; end if;

  select * into v_run from public.ediel_test_runs
  where id=v_attestation.test_run_id and company_id=v_company_id for update;
  if not found then raise exception 'tenant_scoped_test_run_not_found'; end if;
  if v_run.environment_type='production'::public.ediel_environment_type
     or lower(coalesce(v_run.environment,''))<>'test' then
    raise exception 'manual_attestation_requires_consistent_test_environment';
  end if;
  if v_run.status in ('cancelled','failed') then
    raise exception 'cancelled_or_failed_run_cannot_be_manually_attested';
  end if;
  if upper(v_run.test_case_code)<>upper(v_attestation.test_case_code) then raise exception 'test_case_does_not_match_run'; end if;
  if v_run.configuration_snapshot_id is null or coalesce(v_run.is_stale,false) then
    raise exception 'stale_test_run_cannot_be_manually_attested';
  end if;
  select * into v_snapshot from public.ediel_configuration_snapshots
  where id=v_run.configuration_snapshot_id and company_id=v_company_id;
  if not found then raise exception 'test_run_snapshot_not_found_for_tenant'; end if;
  if v_run.configuration_hash is distinct from v_snapshot.configuration_hash then
    raise exception 'test_run_snapshot_hash_mismatch';
  end if;

  v_actor_role:=case lower(coalesce(nullif(v_run.actor_role,''),v_run.role_code))
    when 'supplier' then 'supplier'
    when 'esco' then 'energy_service_company'
    when 'energy_service_company' then 'energy_service_company'
    else null
  end;
  if v_actor_role is null
     or nullif(btrim(v_run.test_suite),'') is null
     or nullif(btrim(v_run.setup_package),'') is null
     or nullif(btrim(v_run.message_family),'') is null
     or nullif(btrim(v_run.rulebook_version),'') is null then
    raise exception 'manual_attestation_canonical_identity_incomplete';
  end if;
  -- Läget kan ha ändrats sedan begäran. Inställningen och fallets definition prövas igen.
  if not exists(
    select 1 from public.ediel_active_test_configurations c
    where c.company_id=v_company_id and c.environment='test' and c.status='active'
      and c.configuration_snapshot_id=v_snapshot.id
      and c.test_suite=v_run.test_suite and c.setup_package=v_run.setup_package
      and lower(c.actor_role)=v_actor_role
      and upper(c.message_family)=upper(v_run.message_family)
  ) then raise exception 'manual_attestation_requires_current_active_test_configuration'; end if;
  -- Regelversionen jämförs inte: en körning från före registret bär sin egen beteckning och ska kunna beslutas.
  if (select count(*) from public.ediel_test_cases tc
      where tc.is_active and upper(tc.test_case_code)=upper(v_run.test_case_code)
        and lower(tc.actor_role)=v_actor_role and upper(tc.message_family)=upper(v_run.message_family)
        and (v_run.environment_type='bilateral_test'::public.ediel_environment_type
          or upper(tc.suite_key) like case v_run.environment_type when 'agt_test'::public.ediel_environment_type then 'AGT\_%' else 'TGT\_%' end))<>1 then
    raise exception 'canonical_test_definition_missing_or_ambiguous';
  end if;

  v_digest:=encode(extensions.digest(convert_to(v_attestation.reason||'|'||v_attestation.evidence_reference||'|'||v_decision_reason,'utf8'),'sha256'::text),'hex');
  insert into public.actor_test_attempts(
    company_id,test_run_id,test_case_code,environment_type,actor_role,role_code,
    test_suite,setup_package,message_family,message_variant,status,machine_verified,
    configuration_snapshot_id,configuration_hash,rulebook_version,engine_version,
    started_at,completed_at,evidence_digest,failure_details,created_by
  ) values (
    v_company_id,v_run.id,v_attestation.test_case_code,v_run.environment_type,v_actor_role,v_run.role_code,
    v_run.test_suite,v_run.setup_package,upper(v_run.message_family),v_run.message_variant,'manual_verified',false,
    v_snapshot.id,v_snapshot.configuration_hash,coalesce(v_run.rulebook_version,'unknown'),v_run.engine_version,
    coalesce(v_run.started_at,v_run.created_at),now(),v_digest,
    jsonb_build_object('reason',v_attestation.reason,'evidence_reference',v_attestation.evidence_reference,'decision_reason',v_decision_reason),
    v_actor_user_id
  ) returning id into v_attempt_id;

  update public.actor_test_manual_attestations
  set attempt_id=v_attempt_id,approved_by=v_actor_user_id,approved_at=now(),status='approved',decision_reason=v_decision_reason
  where id=v_attestation_id and company_id=v_company_id;

  insert into public.actor_test_results(
    company_id,test_key,status,latest_run_at,passed_at,failure_reason,ediel_test_run_id,evidence,
    configuration_snapshot_id,configuration_hash,is_stale,stale_reason,created_by,updated_by,created_at,updated_at
  ) values (
    v_company_id,v_attestation.test_case_code,'manual_verified',now(),null,null,v_run.id,
    jsonb_build_object('manual_attestation_id',v_attestation_id,'attempt_id',v_attempt_id,'reason',v_attestation.reason,
      'evidence_reference',v_attestation.evidence_reference,'approved_by',v_actor_user_id,'decision_reason',v_decision_reason),
    v_snapshot.id,v_snapshot.configuration_hash,false,null,v_actor_user_id,v_actor_user_id,now(),now()
  ) on conflict(company_id,test_key) do update set
    status='manual_verified',latest_run_at=excluded.latest_run_at,passed_at=null,failure_reason=null,
    ediel_test_run_id=excluded.ediel_test_run_id,evidence=excluded.evidence,
    configuration_snapshot_id=excluded.configuration_snapshot_id,configuration_hash=excluded.configuration_hash,
    is_stale=false,stale_reason=null,updated_by=excluded.updated_by,updated_at=excluded.updated_at;

  insert into public.canonical_audit_events(
    company_id,event_type,aggregate_type,aggregate_id,actor_user_id,reason,idempotency_key,after_state
  ) values (
    v_company_id,'EDIEL_TEST_MANUALLY_ATTESTED','actor_test_attempt',v_attempt_id,
    v_actor_user_id,v_decision_reason,v_idempotency_key,
    jsonb_build_object('status','manual_verified','test_run_id',v_run.id,'attestation_id',v_attestation_id,
      'configuration_snapshot_id',v_snapshot.id)
  );
  insert into public.canonical_domain_events(
    company_id,event_type,aggregate_type,aggregate_id,idempotency_key,payload,created_by
  ) values (
    v_company_id,'EDIEL_TEST_MANUALLY_ATTESTED','actor_test_attempt',v_attempt_id,v_idempotency_key,
    jsonb_build_object('test_run_id',v_run.id,'test_case_code',v_attestation.test_case_code,
      'attestation_id',v_attestation_id,'configuration_snapshot_id',v_snapshot.id),v_actor_user_id
  ) returning id into v_event_id;
  insert into public.canonical_event_outbox(company_id,domain_event_id,topic,idempotency_key,payload)
  values(v_company_id,v_event_id,'ediel.test.manually_attested',v_idempotency_key,
    jsonb_build_object('attempt_id',v_attempt_id,'attestation_id',v_attestation_id,'test_run_id',v_run.id));

  v_result:=jsonb_build_object('attempt_id',v_attempt_id,'attestation_id',v_attestation_id,
    'status','manual_verified','configuration_snapshot_id',v_snapshot.id);
  insert into public.canonical_command_results(company_id,command_type,idempotency_key,request_payload,result_payload,actor_user_id)
  values(v_company_id,'ediel.test.attestation.approve',v_idempotency_key,p_command,v_result,v_actor_user_id);
  return v_result;
end;
$$;
-- En behörig person räcker. Behörigheten att attestera prövas som förut.
ALTER TABLE public.actor_test_manual_attestations DROP CONSTRAINT actor_test_manual_attestations_separation_check;
CREATE OR REPLACE FUNCTION public.guard_machine_passed_actor_test_result() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  if new.status='passed' and not exists(
    select 1
    from public.actor_test_attempts a
    where a.company_id=new.company_id
      and a.test_run_id=new.ediel_test_run_id
      and a.test_case_code=upper(new.test_key)
      and a.configuration_snapshot_id=new.configuration_snapshot_id
      and a.configuration_hash=new.configuration_hash
      and a.status='passed'
      and a.machine_verified
      and a.evidence_digest is not null
      and exists(
        select 1 from public.actor_test_attempt_evidence e
        where e.company_id=a.company_id and e.attempt_id=a.id
          and e.test_run_id=a.test_run_id
          and e.configuration_snapshot_id=a.configuration_snapshot_id
          and e.evidence_role='source_message'
      )
  ) then
    raise exception 'passed_requires_matching_canonical_machine_evidence';
  end if;
  if new.status='manual_verified' and not exists(
    select 1
    from public.actor_test_attempts a
    join public.actor_test_manual_attestations ma
      on ma.company_id=a.company_id and ma.attempt_id=a.id
    where a.company_id=new.company_id
      and a.test_run_id=new.ediel_test_run_id
      and a.test_case_code=upper(new.test_key)
      and a.configuration_snapshot_id=new.configuration_snapshot_id
      and a.configuration_hash=new.configuration_hash
      and a.status='manual_verified'
      and not a.machine_verified
      and ma.status='approved'
      and ma.approved_by is not null
  ) then
    raise exception 'manual_verified_requires_matching_canonical_attestation';
  end if;
  return new;
end;
$$;
COMMIT;
