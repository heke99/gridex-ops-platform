import type { AppRole } from '@/types/rbac'

export type RoleCatalogItem = {
  key: AppRole | string
  label: string
  description: string
  audience: 'internal' | 'customer' | 'integration'
  recommendedFor: string
  loginAllowed: boolean
}

export type BehörighetCatalogItem = {
  key: string
  label: string
  description: string
  area: string
  risk: 'low' | 'medium' | 'high'
}

export type PermissionCatalogItem = BehörighetCatalogItem

export const ROLE_CATALOG: RoleCatalogItem[] = [
  {
    key: 'super_admin',
    label: 'Plattformsägare',
    description:
      'Full intern åtkomst. Kan styra roller, permissions och hela accessmodellen.',
    audience: 'internal',
    recommendedFor: 'Ägare eller plattformsansvarig.',
    loginAllowed: true,
  },
  {
    key: 'company_admin',
    label: 'Bolagsansvarig',
    description:
      'Administrerar användare och dagliga flöden inom sitt eget elhandelsbolag.',
    audience: 'internal',
    recommendedFor: 'Ansvarig hos elhandelsbolag på plattformen.',
    loginAllowed: true,
  },
  {
    key: 'admin',
    label: 'Administratör',
    description:
      'Bred intern adminåtkomst för daglig styrning av system, användare och drift.',
    audience: 'internal',
    recommendedFor: 'Huvudadministratör eller driftansvarig.',
    loginAllowed: true,
  },
  {
    key: 'operations_manager',
    label: 'Driftchef',
    description:
      'Operativ ledarroll för switch, utskick, meterflöden och processuppföljning.',
    audience: 'internal',
    recommendedFor: 'Operations lead.',
    loginAllowed: true,
  },
  {
    key: 'operations_agent',
    label: 'Handläggare drift',
    description:
      'Daglig operativ handläggning av switch, meter, site och relaterade flöden.',
    audience: 'internal',
    recommendedFor: 'Operationshandläggare.',
    loginAllowed: true,
  },
  {
    key: 'customer_service_manager',
    label: 'Kundtjänstchef',
    description:
      'Leder kundnära drift och behöver läsa kundbild, kommunikation och avtal.',
    audience: 'internal',
    recommendedFor: 'Kundnära driftledare.',
    loginAllowed: true,
  },
  {
    key: 'customer_service_agent',
    label: 'Kundtjänst',
    description:
      'Roll för kundnära drift, kommunikation och läsning av centrala kundflöden.',
    audience: 'internal',
    recommendedFor: 'Kundnära drift.',
    loginAllowed: true,
  },
  {
    key: 'pricing_manager',
    label: 'Prisansvarig',
    description:
      'Ansvarar för prisarbete, prisversioner och kampanjer.',
    audience: 'internal',
    recommendedFor: 'Pris- eller produktansvarig.',
    loginAllowed: true,
  },
  {
    key: 'pricing_approver',
    label: 'Prisgodkännare',
    description:
      'Kan granska och godkänna pricing utan full adminroll.',
    audience: 'internal',
    recommendedFor: 'Chef eller beslutsfattare för pricing.',
    loginAllowed: true,
  },
  {
    key: 'compliance_manager',
    label: 'Efterlevnad',
    description:
      'Roll för revision, kontroll och efterlevnad.',
    audience: 'internal',
    recommendedFor: 'Compliance eller kontrollfunktion.',
    loginAllowed: true,
  },
  {
    key: 'sales_manager',
    label: 'Sälj',
    description:
      'Kommersiell roll för kundinflöde, pipeline och säljrelaterad uppföljning.',
    audience: 'internal',
    recommendedFor: 'Säljledning.',
    loginAllowed: true,
  },
  {
    key: 'partner_manager',
    label: 'Partneransvarig',
    description:
      'Ansvarar för partnerexporter och externa integrationsrelationer.',
    audience: 'internal',
    recommendedFor: 'Partner- eller integrationsansvarig.',
    loginAllowed: true,
  },
  {
    key: 'finance_readonly',
    label: 'Ekonomi (läsa)',
    description:
      'Läsbehörighet för ekonomi eller controller.',
    audience: 'internal',
    recommendedFor: 'Ekonomi eller controlling.',
    loginAllowed: true,
  },
  {
    key: 'executive_readonly',
    label: 'Ledning (läsa)',
    description:
      'Läsroll för ledning med överblick men utan skrivåtkomst.',
    audience: 'internal',
    recommendedFor: 'VD, styrelse eller ledningsgrupp.',
    loginAllowed: true,
  },
  {
    key: 'partner_api_user',
    label: 'Teknisk integration',
    description:
      'Teknisk integrationsidentitet för partner eller systemkoppling.',
    audience: 'integration',
    recommendedFor: 'Extern eller teknisk integration.',
    loginAllowed: true,
  },
  {
    key: 'customer',
    label: 'Kund',
    description:
      'Klassning av kund i systemet. Ska inte användas för intern admininloggning.',
    audience: 'customer',
    recommendedFor: 'Kundobjekt eller framtida kundportal.',
    loginAllowed: false,
  },
]

const PERMISSION_CATALOG: BehörighetCatalogItem[] = [
  {key:'ediel.retention.source_bytes',label:'Gallra meddelandets original',description:'Verkställa separat granskat klassbeslut för egna meddelandens ursprungsdata. Kräver explicit aktuell behörighet även i arkiverat bolag; ger ingen operativ behörighet.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.customer_fields',label:'Gallra kunduppgifter',description:'Verkställa separat granskat klassbeslut för egna kunduppgifter. Kräver explicit aktuell behörighet även i arkiverat bolag; ger ingen operativ behörighet.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.original_bytes',label:'Gallra originalkopior',description:'Verkställa separat granskat klassbeslut för egna originalkopiors byte. Kräver explicit aktuell behörighet även i arkiverat bolag; ger ingen operativ behörighet.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.mime_bytes',label:'Gallra MIME-kopior',description:'Verkställa separat granskat klassbeslut för egna arkiverade MIME-byte. Kräver explicit aktuell behörighet även i arkiverat bolag; ger ingen operativ behörighet.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.contract_pdf',label:'Gallra signerad avtalsfil',description:'Aktuell bolagsbunden klassbehörighet för separat källbundet gallringsbeslut. Ingen operativ behörighet eller bestämd rättslig tidsgräns följer av nyckeln.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.signature',label:'Gallra personliga signaturuppgifter',description:'Aktuell bolagsbunden klassbehörighet för separat källbundet gallringsbeslut. Ingen operativ behörighet eller bestämd rättslig tidsgräns följer av nyckeln.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.address_history',label:'Gallra historiska adresser',description:'Aktuell bolagsbunden klassbehörighet för separat källbundet gallringsbeslut. Ingen operativ behörighet eller bestämd rättslig tidsgräns följer av nyckeln.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.portal_history',label:'Gallra personuppgifter i portalhistorik',description:'Aktuell bolagsbunden klassbehörighet för separat källbundet gallringsbeslut. Ingen operativ behörighet eller bestämd rättslig tidsgräns följer av nyckeln.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.legal_history',label:'Gallra personuppgifter i juridisk historik',description:'Aktuell bolagsbunden klassbehörighet för separat källbundet gallringsbeslut. Ingen operativ behörighet eller bestämd rättslig tidsgräns följer av nyckeln.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.artifact_decision_evidence',label:'Gallra original till artefaktbeslut',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna artefaktbeslut.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.blob_decision_evidence',label:'Gallra original till meddelandebeslut',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna meddelande- och MIME-beslut.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.record_decision_evidence',label:'Gallra original till uppgiftsbeslut',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna uppgiftsbeslut.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.process_decision_evidence',label:'Gallra original till journalbeslut',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna processjournalbeslut.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.decision_policy_evidence',label:'Gallra avslutade beslutsunderlag',description:'Explicit bolags- och klassbehörighet för avslutade policyoriginal enligt ett senare separat granskat bevarandeunderlag.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.billing_source_evidence',label:'Gallra avslutade faktureringskopior',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna avslutade faktureringskällor.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.invoice_copy_evidence',label:'Gallra avslutade fakturakopior',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna avslutade fakturakopior.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.settlement_copy_evidence',label:'Gallra avslutade avräkningskopior',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna avslutade avräkningskopior.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.finance_decision_evidence',label:'Gallra original till ekonomibeslut',description:'Explicit bolags- och klassbehörighet för separat granskat bevarandeunderlag till egna ekonomiska gallringsbeslut.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.read',label:'Läsa gallringsunderlag',description:'Läsa egna källbundna underlag inom en uttryckligen tilldelad uppgiftsklass. Ger ingen behörighet att lämna, granska eller verkställa beslut.',area:'Ediel',risk:'low'},
  {key:'ediel.retention.submit',label:'Lämna gallringsunderlag',description:'Lämna ett källbundet gallringsbeslut för egna uppgifter. Beslutet behöver separat granskning och aktuell rättslig grund.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.review',label:'Granska gallringsunderlag',description:'Separat granskning av egna gallringsbeslut. Uppladdaren får inte granska sitt eget beslut.',area:'Ediel',risk:'high'},
  {key:'ediel.retention.purge',label:'Verkställa gallring',description:'Verkställa ett aktuellt, separat godkänt och tidsmässigt tillämpligt beslut för en bestämd uppgiftsklass.',area:'Ediel',risk:'high'},
  {key:'ediel.source.review',label:'Granska ändringsunderlag',description:'Separat granskning av egna arkiverade original för dödsfall och avtalad mätning. Kräver aktuell bolagsbehörighet; uppladdaren får inte godkänna sitt eget underlag.',area:'Ediel',risk:'high'},
  {key:'ediel.service_evidence.review',label:'Granska ESCO-underlag',description:'Separat granskning av eget autentiskt utfärdar- och representationsunderlag för ESCO. Ger inte i sig mandat eller rätt till mätvärden.',area:'Ediel',risk:'high'},
  {
    key: 'tenants.read',
    label: 'Läsa bolag',
    description: 'Kan se bolag på plattformen.',
    area: 'SaaS',
    risk: 'medium',
  },
  {
    key: 'tenants.write',
    label: 'Skapa och ändra bolag',
    description: 'Kan skapa nya elhandelsbolag och uppdatera bolagsinformation.',
    area: 'SaaS',
    risk: 'high',
  },
  {
    key: 'tenants.invite',
    label: 'Bjuda in till bolag',
    description: 'Kan koppla användare till ett elhandelsbolag.',
    area: 'SaaS',
    risk: 'high',
  },
  {
    key: 'users.read',
    label: 'Läsa användare',
    description: 'Kan se användarlistan och öppna användarkort.',
    area: 'Access',
    risk: 'medium',
  },
  {
    key: 'users.write',
    label: 'Skapa eller ändra användare',
    description: 'Kan skapa konton eller ändra användarrelaterad accesslogik.',
    area: 'Access',
    risk: 'high',
  },
  {
    key: 'roles.manage',
    label: 'Hantera roller',
    description: 'Kan tilldela eller ta bort roller för användare.',
    area: 'Access',
    risk: 'high',
  },
  {
    key: 'permissions.manage',
    label: 'Hantera individuella behörigheter',
    description: 'Kan sätta individuella allow/deny-overrides per behörighet.',
    area: 'Access',
    risk: 'high',
  },
  {
    key: 'customers.read',
    label: 'Läsa kunder',
    description: 'Kan se kundregister och kundkort.',
    area: 'Kunder',
    risk: 'low',
  },
  {
    key: 'customers.write',
    label: 'Ändra kunder',
    description: 'Kan ändra kunddata.',
    area: 'Kunder',
    risk: 'high',
  },
  {
    key: 'contracts.read',
    label: 'Läsa avtal',
    description: 'Kan se avtal och kontraktsdata.',
    area: 'Avtal',
    risk: 'low',
  },
  {
    key: 'contracts.write',
    label: 'Ändra avtal',
    description: 'Kan ändra avtal och kontraktsdata.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'customer_contracts.register',
    label: 'Registrera kundavtal',
    description: 'Kan registrera signerade avtal och skicka signeringslänkar för avtal med publicerat pris. Ger inte rätt att ändra priser eller avtalsmallar.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.create',
    label: 'Skapa avtalsutkast',
    description: 'Kan skapa nya avtalsutkast i den canonical avtalsmodellen.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.edit_draft',
    label: 'Redigera avtalsutkast',
    description: 'Kan redigera olåsta avtalsutkast men inte publicerade versioner.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.create_version',
    label: 'Skapa avtalsversion',
    description: 'Kan skapa en ny immutable version i en befintlig produktserie.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.publish',
    label: 'Publicera avtal',
    description: 'Kan publicera en readiness-godkänd avtalsversion.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.pause',
    label: 'Pausa avtal',
    description: 'Kan pausa försäljningskanaler för en avtalsversion.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.archive',
    label: 'Arkivera avtal',
    description: 'Kan stänga alla kanaler och arkivera en avtalsprodukt med historik bevarad.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.delete_unused',
    label: 'Radera oanvända avtalsutkast',
    description: 'Kan permanent radera helt oanvända utkast efter dependency-kontroll.',
    area: 'Avtal',
    risk: 'high',
  },
  // Plan 20261219 row 11v: permissions the database checks in
  // gridex_assert_contract_permission, with the names the database seeds
  // (20260726010000, 20260728190000).
  {
    key: 'contracts.close',
    label: 'Stäng avtal',
    description: 'Kan terminalt stänga en avtalsprodukt för all nyförsäljning.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.permissions.manage',
    label: 'Hantera avtalskanalbehörigheter',
    description: 'Kan ge och återkalla ett tenant-avtals behörighet per kanal.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.publish.internal',
    label: 'Publicera avtal internt',
    description: 'Kan aktivera en redan behörighetsgiven intern avtalskanal.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.publish.website',
    label: 'Publicera avtal på hemsida',
    description: 'Kan aktivera en redan behörighetsgiven website-kanal.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'contracts.publish.api',
    label: 'Publicera avtal i API',
    description: 'Kan aktivera en redan behörighetsgiven API-kanal.',
    area: 'Avtal',
    risk: 'high',
  },
  {
    key: 'documents.read',
    label: 'Läsa dokument',
    description: 'Kan se uppladdade dokument och dokumentstatus.',
    area: 'Dokument',
    risk: 'low',
  },
  {
    key: 'documents.write',
    label: 'Ändra dokument',
    description: 'Kan ladda upp eller ändra dokument.',
    area: 'Dokument',
    risk: 'high',
  },
  {key:'ediel.network_registry.review',label:'Granska nätregisterunderlag',description:'Separat bolagsbunden granskning av daterat original, autentisk nätutfärdare och representation.',area:'Ediel',risk:'high'},
  {
    key: 'ediel.ai_purpose.review',
    label: 'Granska AI-ändamålsunderlag',
    description: 'Separat bolagsbunden granskning av arkiverat original, autentisk utfärdare och exakt liständamål.',
    area: 'Ediel',
    risk: 'high',
  },
  {
    key: 'communication.read',
    label: 'Läsa kommunikation',
    description: 'Kan läsa kommunikationshistorik och utskick.',
    area: 'Kommunikation',
    risk: 'low',
  },
  {
    key: 'communication.write',
    label: 'Förbereda kommunikation',
    description: 'Kan skapa och förbereda källbundna meddelanden. Extern leverans kräver separat skickbehörighet.',
    area: 'Kommunikation',
    risk: 'high',
  },
  {
    key: 'communication.send',
    label: 'Skicka kommunikation',
    description: 'Kan skicka meddelanden eller kommunikation.',
    area: 'Kommunikation',
    risk: 'high',
  },
  {
    key: 'cases.read',
    label: 'Läsa driftuppgifter',
    description: 'Kan läsa driftuppgifter kopplade till kund.',
    area: 'Drift',
    risk: 'low',
  },
  {
    key: 'cases.write',
    label: 'Ändra driftuppgifter',
    description: 'Kan skapa eller ändra driftuppgifter kopplade till kund.',
    area: 'Drift',
    risk: 'high',
  },
  {
    key: 'switching.read',
    label: 'Läsa switch',
    description: 'Kan se switchflöden och leverantörsbyten.',
    area: 'Operations',
    risk: 'low',
  },
  {
    key: 'switching.write',
    label: 'Ändra switch',
    description: 'Kan skapa eller ändra switchflöden.',
    area: 'Operations',
    risk: 'high',
  },
  {
    key: 'metering.read',
    label: 'Läsa mätning',
    description: 'Kan läsa meteringdata.',
    area: 'Metering',
    risk: 'low',
  },
  {
    key: 'metering.write',
    label: 'Ändra mätning',
    description: 'Kan ändra meteringflöden.',
    area: 'Metering',
    risk: 'high',
  },
  {
    key: 'metering_points.read',
    label: 'Läsa mätpunkter',
    description: 'Kan läsa mätpunkter.',
    area: 'Metering',
    risk: 'low',
  },
  {
    key: 'metering_points.write',
    label: 'Ändra mätpunkter',
    description: 'Kan ändra mätpunkter.',
    area: 'Metering',
    risk: 'high',
  },
  {
    key: 'sites.read',
    label: 'Läsa anläggningar',
    description: 'Kan läsa sites/anläggningar.',
    area: 'Masterdata',
    risk: 'low',
  },
  {
    key: 'sites.write',
    label: 'Ändra anläggningar',
    description: 'Kan ändra sites/anläggningar.',
    area: 'Masterdata',
    risk: 'high',
  },
  {
    key: 'masterdata.read',
    label: 'Läsa masterdata',
    description: 'Kan läsa masterdata.',
    area: 'Masterdata',
    risk: 'low',
  },
  {
    key: 'customers.erasure.execute',
    label: 'Radera/anonymisera kunduppgifter (GDPR)',
    description: 'Handläggare och administratörer registrerar raderingsbegäran, dokumenterar beslut och verkställer radering enligt lagringsreglerna.',
    area: 'Kunder',
    risk: 'high',
  },
  {
    key: 'customers.protected_identity.manage',
    label: 'Hantera skyddad folkbokföring',
    description: 'Kan registrera och följa kunder med skyddad folkbokföring och läsa nätföretagets kund-id. Ges till ett fåtal namngivna personer, aldrig till en roll.',
    area: 'Kunder',
    risk: 'high',
  },
  {
    key: 'customers.restriction.execute',
    label: 'Begränsa behandling av kunduppgifter (GDPR art. 18)',
    description: 'Handläggare, kundtjänstchef och administratörer tillämpar, omprövar och häver begränsning av behandling med dokumenterat beslut och underrättelse före hävning.',
    area: 'Kunder',
    risk: 'high',
  },
  {
    key: 'customers.move_out.register',
    label: 'Registrera utflytt (handläggare)',
    description: 'Handläggare kan registrera en kunds utflytt i OPS. Kunder anmäler själva i kundportalen eller via API.',
    area: 'Kunder',
    risk: 'high',
  },
  {
    key: 'ediel.energy_sharing.manage',
    label: 'Hantera energidelning',
    description: 'Ta emot, granska, komplettera, bekräfta och avsluta anmälningar om energidelning (manuell rutin, V2-ED-DDQ).',
    area: 'Ediel',
    risk: 'high',
  },
  {
    key: 'masterdata.write',
    label: 'Ändra masterdata',
    description: 'Kan ändra masterdata.',
    area: 'Masterdata',
    risk: 'high',
  },
  {
    key: 'billing_underlay.read',
    label: 'Läsa billing underlag',
    description: 'Kan se billing-underlag.',
    area: 'Billing',
    risk: 'medium',
  },
  {
    key: 'billing_underlay.write',
    label: 'Ändra faktureringsunderlag',
    description: 'Kan skapa, ändra och ompröva faktureringsunderlag.',
    area: 'Billing',
    risk: 'high',
  },
  {
    key: 'billing_underlay.export',
    label: 'Exportera billing underlag',
    description: 'Kan exportera billing-underlag.',
    area: 'Billing',
    risk: 'high',
  },
  {
    key: 'billing_adjustment.full_credit_decide',
    label: 'Besluta om helkredit',
    description: 'Kan registrera ett ekonomibeslut om helkredit för ett uttryckligen behörigt bolag.',
    area: 'Billing',
    risk: 'high',
  },
  {
    key: 'billing.settings.manage',
    label: 'Hantera faktureringsinställningar',
    description: 'Kan ändra bolagets betalvillkor och fakturaprofil. Ändringen gäller fakturor som bereds efteråt.',
    area: 'Billing',
    risk: 'high',
  },
  {
    key: 'partner_exports.read',
    label: 'Läsa partnerexporter',
    description: 'Kan läsa partnerexporter.',
    area: 'Partner',
    risk: 'medium',
  },
  {
    key: 'partner_exports.write',
    label: 'Ändra partnerexporter',
    description: 'Kan skapa eller ändra partnerexporter.',
    area: 'Partner',
    risk: 'high',
  },
  {
    key: 'poa.read',
    label: 'Läsa fullmakter',
    description: 'Kan läsa powers of attorney.',
    area: 'POA',
    risk: 'low',
  },
  {
    key: 'poa.write',
    label: 'Ändra fullmakter',
    description: 'Kan ändra powers of attorney.',
    area: 'POA',
    risk: 'high',
  },
  {
    key: 'pricing.read',
    label: 'Läsa pricing',
    description: 'Kan läsa pricing.',
    area: 'Pricing',
    risk: 'medium',
  },
  {
    key: 'pricing.write',
    label: 'Ändra pricing',
    description: 'Kan ändra pricing.',
    area: 'Pricing',
    risk: 'high',
  },
  {
    key: 'pricing.publish',
    label: 'Publicera pricing',
    description: 'Kan publicera pricing.',
    area: 'Pricing',
    risk: 'high',
  },
  {
    key: 'integrations.read',
    label: 'Läsa integrationer',
    description: 'Kan läsa webhookar och integrationsinställningar för bolaget.',
    area: 'Integrationer',
    risk: 'medium',
  },
  {
    key: 'integrations.write',
    label: 'Ändra integrationer',
    description: 'Kan hantera webhookar och integrationsinställningar för bolaget.',
    area: 'Integrationer',
    risk: 'high',
  },
  {
    key: 'reports.read',
    label: 'Läsa rapporter',
    description: 'Kan läsa rapporter.',
    area: 'Rapporter',
    risk: 'low',
  },
  {
    key: 'audit.read',
    label: 'Läsa auditloggar',
    description: 'Kan läsa auditloggar.',
    area: 'Audit',
    risk: 'medium',
  },
]

const roleMap = new Map(ROLE_CATALOG.map((role) => [role.key, role]))
const permissionMap = new Map(PERMISSION_CATALOG.map((permission) => [permission.key, permission]))

function titleCase(value: string): string {
  return value
    .split(/[_./-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function getRoleMeta(roleKey: string): RoleCatalogItem {
  return (
    roleMap.get(roleKey) ?? {
      key: roleKey,
      label: titleCase(roleKey),
      description: 'Ingen manuell beskrivning finns ännu för denna roll.',
      audience: 'internal',
      recommendedFor: 'Intern användning efter granskning.',
      loginAllowed: true,
    }
  )
}

export function getBehörighetMeta(permissionKey: string): BehörighetCatalogItem {
  return (
    permissionMap.get(permissionKey) ?? {
      key: permissionKey,
      label: titleCase(permissionKey),
      description: 'Ingen manuell beskrivning finns ännu för denna behörighet.',
      area: permissionKey.includes('.')
        ? titleCase(permissionKey.split('.')[0] ?? 'Övrigt')
        : 'Övrigt',
      risk:
        permissionKey.endsWith('.write') ||
        permissionKey.endsWith('.manage') ||
        permissionKey.endsWith('.publish') ||
        permissionKey.endsWith('.export')
          ? 'high'
          : 'medium',
    }
  )
}

export function getInternalRoleOptions<T extends { id: string; key: string; name: string }>(
  roles: T[]
): T[] {
  return roles.filter((role) => role.key !== 'customer')
}

export function sortBehörigheter<T extends { key: string }>(permissions: T[]): T[] {
  return [...permissions].sort((a, b) => {
    const areaCompare = getBehörighetMeta(a.key).area.localeCompare(
      getBehörighetMeta(b.key).area,
      'sv'
    )

    if (areaCompare !== 0) return areaCompare

    return getBehörighetMeta(a.key).label.localeCompare(
      getBehörighetMeta(b.key).label,
      'sv'
    )
  })
}

export function getPermissionMeta(permissionKey: string): PermissionCatalogItem {
  return getBehörighetMeta(permissionKey)
}

export function sortPermissions<T extends { key: string }>(permissions: T[]): T[] {
  return sortBehörigheter(permissions)
}
