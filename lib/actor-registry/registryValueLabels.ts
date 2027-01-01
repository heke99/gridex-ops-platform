// Klartext för de fasta koder som registret sparar. Bara fält som innehåller koder
// översätts. Namn, adresser och andra fria uppgifter visas alltid som de är sparade.
const values:Record<string,string> = {
  active:'Aktiv',inactive:'Avstängd',deprecated:'Används inte längre',blocked:'Spärrad',draft:'Utkast',
  needs_review:'Behöver granskas',under_review:'Granskas',review:'Granskas',pending:'Väntar',pending_verification:'Väntar på verifiering',
  verified:'Verifierad',not_verified:'Inte verifierad',strong_suggestion:'Trolig träff',unknown:'Okänt',updated:'Uppdaterad',
  not_seen_in_latest_import:'Saknas i senaste filen',not_started:'Inte påbörjad',ok:'Klar',
  manual:'Manuellt sparad',manual_verified:'Manuellt verifierad',system:'Systemet',xml_import:'Fil från Edielportalen',
  companies_xml:'Fil från Edielportalen',actor_registry_ui:'Sparad på registersidan',ediel_registry_import:'Import av aktörsregistret',
  grid_owner:'Nätägare',electricity_supplier:'Elleverantör',balance_responsible:'Balansansvarig',Netowner:'Nätägare',
  production:'Produktion',test:'Test',EL:'El',GAS:'Gas',smtp:'E-post',SMTP:'E-post',
  EdielId:'Ediel-id',ediel_id:'Ediel-id',name:'Namn',
  not_required_confirmed:'Behövs inte, bekräftat',missing:'Saknas',ambiguous:'Inte entydig',
  needs_ediel_id:'Ediel-id saknas',needs_route:'Adress saknas',needs_certificate:'Certifikat saknas',
  needs_contact:'Kontaktuppgift saknas',needs_subaddress:'Underadress saknas',ambiguous_subaddress:'Underadressen är inte entydig',
  unresolved_duplicate:'Möjlig dubblett',auto_verified_from_actor_registry:'Verifierad mot aktörsregistret',
  manually_verified_by_grid_owner:'Bekräftad av nätägaren',
  missing_ediel_id:'Ediel-id saknas',missing_prodat_route:'Adress för PRODAT saknas',missing_contact_path:'Kontaktväg saknas',
  missing_or_invalid_certificate:'Certifikat saknas eller är ogiltigt',certificate_ediel_mismatch:'Certifikatet gäller ett annat Ediel-id',
  unsafe_or_missing_subaddress:'Underadressen saknas eller är osäker',open_blocking_conflicts:'Det finns motstridiga uppgifter att reda ut',
  electricity_scope_pending:'Elmarknaden är inte kontrollerad',in_electricity_supplier_switch_scope:'Ingår i leverantörsbyte för el',
  excluded_from_electricity_scope:'Undantagen från elmarknaden',excluded:'Undantagen',
}
export const registryValueLabel = (value:string) => Object.hasOwn(values,value) ? values[value] : value
