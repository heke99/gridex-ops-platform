import {
  EDIEL_TRUST_ADMIN_REQUIREMENT,
  getAdminPageRequirement,
  hasPermissionRequirement,
  isPlatformOnlyPageKey,
  isStaffUiExcludedIdentity,
  type AdminPageKey,
} from '@/lib/admin/accessModel'
import { normalizeRoleKey } from '@/lib/rbac/roleKeys'

export type AdminNavigationMode = 'company_view' | 'platform_view'

export type AdminNavigationItem = {
  key: string
  label: string
  href: string
  description?: string
  section?: string
  pageKey?: AdminPageKey
  requiredRoles?: string[]
  requiredPermissions?: string[]
  platformOnly?: boolean
  companyVisible?: boolean
  requiresLiveCompany?: boolean
  children?: AdminNavigationItem[]
}

export type AdminNavigationGroup = {
  key: string
  title: string
  description: string
  items: AdminNavigationItem[]
}

export type AdminNavigationContext = {
  permissions: string[]
  roles?: string[]
  isPlatformAdmin: boolean
  isCompanyLiveEnabled?: boolean
  mode?: AdminNavigationMode
}

const COMPANY_NAVIGATION: AdminNavigationGroup[] = [
  {
    key: 'overview',
    title: 'Översikt',
    description: 'Dagens uppgifter och kundärenden',
    items: [
      { key: 'dashboard', label: 'Översikt', href: '/admin', description: 'Status, arbetskö och nästa åtgärd', pageKey: 'dashboard' },
      { key: 'work_queue', label: 'Arbetskö', href: '/admin/work-queue', description: 'Kundärenden som kräver åtgärd', pageKey: 'operations.tasks' },
      { key: 'lagkrav', label: 'Lagkrav mot kund och nät', href: '/admin/operations/lagkrav', description: 'Anmälan av uppsägning och information vid anvisning', pageKey: 'operations.tasks' },
      { key: 'events', label: 'Händelser', href: '/admin/events', description: 'Historik för kunder, anläggningar och avtal', pageKey: 'operations.tasks' },
      { key: 'customer_portfolio', label: 'Portföljöversikt', href: '/admin/analytics/portfolio', description: 'Kunder, fullmakter och förbrukningsprognos för ert bolag', pageKey: 'analytics.workspace' },
    ],
  },
  {
    key: 'customers',
    title: 'Kunder',
    description: 'Kundregistrering, uppgifter och avtal',
    items: [
      { key: 'customers.list', label: 'Kunder', href: '/admin/customers', description: 'Sök kunder och öppna kundkort', pageKey: 'customers.list' },
      { key: 'powers_of_attorney', label: 'Fullmakter', href: '/admin/powers-of-attorney', description: 'Sök fullmakter, verifikatsnummer och originaldokument', pageKey: 'customer.powers_of_attorney' },
      { key: 'customer_applications', label: 'Nya webbansökningar', href: '/admin/website-applications', description: 'Nya kundansökningar att granska', pageKey: 'customers.list' },
      { key: 'customer_match_reviews', label: 'Kontrollera kund', href: '/admin/customers/match-reviews', description: 'Ansökningar som liknar en kund ni redan har', pageKey: 'customers.list' },
      { key: 'customers.intake', label: 'Registrera kund', href: '/admin/customers/intake', description: 'Skapa kund, avtal och anläggning', pageKey: 'customers.intake' },
      { key: 'customers.protected', label: 'Särskild hantering', href: '/admin/customers/protected', description: 'Kunder som hanteras av behörig handläggare', requiredPermissions: ['customers.protected_identity.manage'] },
      { key: 'info_requests', label: 'Uppgiftsbegäran', href: '/admin/customer-info-requests', description: 'Kund-/anläggningsuppgifter och kompletteringar', pageKey: 'customer.info_requests' },
      { key: 'facility_requests', label: 'Anläggningsuppgifter', href: '/admin/facility-requests', description: 'Saknade anläggnings-ID, mätpunkter och nätägaruppgifter', pageKey: 'operations.tasks' },
    ],
  },
  {
    key: 'cases',
    title: 'Ärenden',
    description: 'Kundkontakt och support',
    items: [
      { key: 'customer_cases', label: 'Supportärenden', href: '/admin/customer-cases', description: 'Kundärenden, svar, interna anteckningar och samtal', pageKey: 'support.cases' },
      { key: 'messages', label: 'Meddelanden', href: '/admin/messages', description: 'Meddelanden till och från nätägare, utskick och historik', pageKey: 'operations.tasks' },
      { key: 'gdpr_erasure', label: 'Radering av kunduppgifter', href: '/admin/gdpr', description: 'Begäran om radering eller begränsning från kunder', requiredPermissions: ['customers.erasure.execute', 'customers.restriction.execute'] },
    ],
  },
  {
    key: 'billing',
    title: 'Fakturering',
    description: 'Underlag, export och fakturapartner',
    items: [
      { key: 'billing', label: 'Fakturor', href: '/admin/billing', description: 'Underlag till fakturering/export', pageKey: 'billing.workspace' },
      { key: 'billing_integrations', label: 'Fakturapartner', href: '/admin/billing/integrations', description: 'Koppling till ert faktureringssystem och test av anslutningen', pageKey: 'billing.workspace' },
      { key: 'billing_settings', label: 'Fakturainställningar', href: '/admin/billing/settings', description: 'Betalvillkor och fakturaprofil för bolagets fakturor', pageKey: 'billing.workspace' },
    ],
  },
  {
    key: 'operations',
    title: 'Leveranser',
    description: 'Byten, mätvärden och underlag',
    items: [
      { key: 'switches', label: 'Byten och flyttar', href: '/admin/operations/switches', description: 'Start, status och slutförande', pageKey: 'operations.switches' },
      { key: 'metering', label: 'Mätvärden', href: '/admin/metering', description: 'Begärda och mottagna mätvärden', pageKey: 'metering.workspace' },
      { key: 'e66_peak_reviews', label: 'Maxeffekt att granska', href: '/admin/ediel/e66-peak-reviews', description: 'Mätvärden med separat maxeffekt som kräver tilläggsavtal', requiredPermissions: ['metering.read'] },
      { key: 'analytics', label: 'Analys', href: '/admin/analytics', description: 'Kunder, mätpunkter, prognos och avvikelser', pageKey: 'analytics.workspace' },
      { key: 'outbound', label: 'Utskick', href: '/admin/outbound', description: 'Följ utskick och svar', pageKey: 'outbound.queue' },
      { key: 'data_quality', label: 'Datakvalitet', href: '/admin/data-quality', description: 'Saknade uppgifter och kompletteringar', pageKey: 'operations.integrity' },
      { key: 'energy_sharing', label: 'Energidelning', href: '/admin/ediel/energy-sharing', description: 'Anmälan, granskning, komplettering och bekräftelse', requiredPermissions: ['ediel.energy_sharing.manage'] },
      { key: 'rule_reviews', label: 'Prövningar och frister', href: '/admin/ediel/rule-reviews', description: 'Frister och frågor som behöver ett beslut', requiredPermissions: ['metering.write'] },
      { key: 'producer_mandates', label: 'Elproducenter', href: '/admin/ediel/producer-mandates', description: 'Mandat från elproducenter och ansökan om start eller avslut', requiredPermissions: ['metering.write'] },
      { key: 'last_resort', label: 'Sistahandsleverans', href: '/admin/ediel/last-resort', description: 'Begäran om leverans och anmälan om övertagande från 1 juli 2027', requiredPermissions: ['switching.read'] },
      { key: 'transport_exception_alarms', label: 'Larm vid överföring', href: '/admin/ediel/transport-exception-alarms', description: 'Reservförfarande vid saknat certifikat eller spärrlista', requiredPermissions: EDIEL_TRUST_ADMIN_REQUIREMENT.allOf },
      { key: 'certificate_trust', label: 'Förtroende och CRL', href: '/admin/ediel/certificate-trust', description: 'Förtroendeutgåvor med fyra ögon, CRL-larm och klartextlarm', requiredPermissions: EDIEL_TRUST_ADMIN_REQUIREMENT.allOf },
      { key: 'certificate_crl_sources', label: 'Certifikat och CRL-källor', href: '/admin/ediel/certificate-trust/certificates', description: 'Lagrade certifikat och godkännande av systemförslag på CRL-källor', requiredPermissions: EDIEL_TRUST_ADMIN_REQUIREMENT.allOf, platformOnly: true },
    ],
  },
  {
    key: 'pricing',
    title: 'Avtal & pris',
    description: 'Avtalsmallar, priser och publicering',
    items: [
      { key: 'contracts', label: 'Avtal', href: '/admin/contracts', description: 'Avtalskatalog, publicering och teckningsbarhet', pageKey: 'contracts.catalog' },
      { key: 'contract_templates', label: 'Avtalsmallar', href: '/admin/company-settings/avtalsmallar', description: 'Avtalstexter med fält per produkt och kundslag', pageKey: 'company.settings' },
      { key: 'contracts.forlangningar', label: 'Förlängningar', href: '/admin/contracts/forlangningar', description: 'Avtal som löper ut eller förlängs, med besked till kunderna', pageKey: 'contracts.catalog' },
      { key: 'contracts.villkorsandring', label: 'Villkorsändring', href: '/admin/contracts/villkorsandring', description: 'Ändrade avtalsvillkor med underrättelse till kunderna', pageKey: 'contracts.catalog' },
      { key: 'market_sources', label: 'Marknadsdatapolicy', href: '/admin/pricing/market-sources', description: 'Vilka marknadspriser som används vid fakturering och avräkning', pageKey: 'pricing.engine' },
    ],
  },
  {
    key: 'settings',
    title: 'Inställningar',
    description: 'Bolagets egna inställningar',
    items: [
      { key: 'company_settings', label: 'Bolagsinställningar', href: '/admin/company-settings', description: 'Kontaktuppgifter och bolagsprofil', pageKey: 'company.settings' },
      { key: 'sender_and_f_tax', label: 'Avsändare och F-skatt', href: '/admin/company-settings/avsandare-och-f-skatt', description: 'Domän och adress för kundmejl samt F-skatt på fakturor', pageKey: 'company.settings' },
      { key: 'payment_methods', label: 'Betalsätt', href: '/admin/company-settings/betalsatt', description: 'Betalsätten som kunderna kan välja mellan', pageKey: 'company.settings' },
      { key: 'customer_login', label: 'Kundinloggning', href: '/admin/customer-login', description: 'Inloggning för kunder och personal', pageKey: 'company.settings' },
      { key: 'audit', label: 'Revisionslogg', href: '/admin/audit', description: 'Ändringar och historik för ert bolag', pageKey: 'audit.log' },
    ],
  },
  {
    key: 'whitelabel',
    title: 'Partnerplattform',
    description: 'Egna bolag, go-live och aktörstester',
    items: [
      { key: 'whitelabel.portfolio', label: 'Portföljöversikt', href: '/admin/whitelabel/portfolio', description: 'Kunder, fullmakter och prognos per bolag (läsbehörighet)', requiredPermissions: ['whitelabel.read'], requiredRoles: ['white_label_platform_admin'] },
      { key: 'whitelabel.companies', label: 'Mina bolag', href: '/admin/whitelabel/companies', description: 'Bolag under din white-label-plattform', requiredPermissions: ['whitelabel.read'], requiredRoles: ['white_label_platform_admin'] },
      { key: 'whitelabel.go_live', label: 'Driftstart', href: '/admin/whitelabel/go-live', description: 'Produktionsförberedelser per bolag', requiredPermissions: ['whitelabel.read'], requiredRoles: ['white_label_platform_admin'] },
      { key: 'whitelabel.actor_testing', label: 'Aktörstester', href: '/admin/whitelabel/actor-testing', description: 'Teststatus för dina bolag', requiredPermissions: ['whitelabel.read'], requiredRoles: ['white_label_platform_admin'] },
    ],
  },
]

const PLATFORM_NAVIGATION: AdminNavigationGroup[] = [
  {
    key: 'overview',
    title: 'Översikt',
    description: 'Platform dashboard, statistik och arbetskö',
    items: [
      { key: 'platform.dashboard', label: 'Översikt', href: '/admin', description: 'Överblick över tenants och drift', pageKey: 'dashboard' },
      { key: 'platform.usage', label: 'Bolagsstatistik', href: '/admin/platform/usage', description: 'Volymer per tenant för framtida fakturering', pageKey: 'platform.usage', platformOnly: true },
      { key: 'platform.analytics', label: 'Plattformsanalys', href: '/admin/platform/analytics', description: 'Prognos, datakvalitet och volymer per tenant', pageKey: 'platform.analytics', platformOnly: true },
      { key: 'platform.work_queue', label: 'Arbetskö', href: '/admin/work-queue', description: 'Blockerare och manuella åtgärder', pageKey: 'operations.tasks' },
      { key: 'platform.events', label: 'Händelser', href: '/admin/events', description: 'Samlad kund-, anläggnings- och automationshistorik', pageKey: 'operations.tasks' },
    ],
  },
  {
    key: 'companies',
    title: 'Bolag',
    description: 'Tenants, användare och go-live',
    items: [
      { key: 'companies.manage', label: 'Alla bolag', href: '/admin/companies', description: 'Skapa, pausa och styra bolag', pageKey: 'companies.manage', platformOnly: true },
      { key: 'users.roles', label: 'Användare och roller', href: '/admin/users', description: 'Konton, roller och undantag', pageKey: 'users.list', platformOnly: true },
      { key: 'go_live', label: 'Starta bolag i drift', href: '/admin/platform/go-live', description: 'Produktionssättning och spärrar', pageKey: 'platform.go_live', platformOnly: true },
      { key: 'legal_readiness', label: 'Juridik per bolag', href: '/admin/platform/legal-readiness', description: 'Juridik/fullmakt per bolag och misslyckade ansökningar', pageKey: 'platform.legal_readiness', platformOnly: true },
      { key: 'svk_import_runs', label: 'Nätområden från Svenska kraftnät', href: '/admin/platform/svk-import-runs', description: 'Status för importkörningar från Svenska kraftnät', pageKey: 'platform.svk_import_runs', platformOnly: true },
    ],
  },
  {
    key: 'customers_contracts',
    title: 'Kunder & avtal',
    description: 'Kundregister, intag och prisvillkor',
    items: [
      { key: 'customers.list', label: 'Kunder', href: '/admin/customers', description: 'Sök kunder och öppna kundkort', pageKey: 'customers.list' },
      { key: 'powers_of_attorney', label: 'Fullmakter', href: '/admin/powers-of-attorney', description: 'Fullmakter per tenant och kund', pageKey: 'customer.powers_of_attorney' },
      { key: 'customer_applications', label: 'Nya webbansökningar', href: '/admin/website-applications', description: 'Kundansökningar från hemsida och API', pageKey: 'customers.list' },
      { key: 'customer_match_reviews', label: 'Kontrollera kund', href: '/admin/customers/match-reviews', description: 'Ansökningar som liknar en befintlig kund', pageKey: 'customers.list' },
      { key: 'customers.intake', label: 'Registrera kund', href: '/admin/customers/intake', description: 'Skapa kund, anläggning och fullmakt', pageKey: 'customers.intake' },
      { key: 'customers.protected', label: 'Särskild hantering', href: '/admin/customers/protected', description: 'Kunder som hanteras av behörig handläggare', requiredPermissions: ['customers.protected_identity.manage'] },
      { key: 'contracts', label: 'Avtal', href: '/admin/contracts', description: 'Avtalskatalog och kampanjer', pageKey: 'contracts.catalog' },
      { key: 'contracts.villkorsandring', label: 'Villkorsändring', href: '/admin/contracts/villkorsandring', description: 'Ändrade avtalsvillkor med underrättelse till kunderna', pageKey: 'contracts.catalog' },
      { key: 'contracts.forlangningar', label: 'Förlängningar', href: '/admin/contracts/forlangningar', description: 'Avtal som löper ut eller förlängs, med besked till kunderna', pageKey: 'contracts.catalog' },
      { key: 'portfolio', label: 'Portfölj', href: '/admin/pricing/portfolio-settlements', description: 'Månadspris per tenant, portfölj och elområde', pageKey: 'platform.pricing', platformOnly: true, requiredRoles: ['super_admin'] },
      { key: 'pricing', label: 'Prismotor', href: '/admin/pricing', description: 'Påslag, avgifter och komponentregler', pageKey: 'platform.pricing', platformOnly: true },
    ],
  },
  {
    key: 'operations',
    title: 'Drift',
    description: 'Byten, uppgifter, mätvärden och fakturering',
    items: [
      { key: 'switches', label: 'Byten och flyttar', href: '/admin/operations/switches', description: 'Z03/Z04-flöden i affärsvy', pageKey: 'operations.switches' },
      { key: 'info_requests', label: 'Uppgiftsbegäran', href: '/admin/customer-info-requests', description: 'Z01/Z02 och kompletteringar', pageKey: 'customer.info_requests' },
      { key: 'facility_requests', label: 'Anläggningsuppgifter', href: '/admin/facility-requests', description: 'Saknade anläggnings-ID, mätpunkter och nätägaruppgifter', pageKey: 'operations.tasks' },
      { key: 'metering', label: 'Mätvärden', href: '/admin/metering', description: 'Mätvärden och tillstånd', pageKey: 'metering.workspace' },
      { key: 'e66_peak_reviews', label: 'Maxeffekt att granska', href: '/admin/ediel/e66-peak-reviews', description: 'Mätvärden med separat maxeffekt som kräver tilläggsavtal', requiredPermissions: ['metering.read'] },
      { key: 'analytics', label: 'Analys', href: '/admin/analytics', description: 'Kunder, mätpunkter, prognos och avvikelser', pageKey: 'analytics.workspace' },
      { key: 'billing', label: 'Fakturor', href: '/admin/billing', description: 'Underlag och exportberedskap', pageKey: 'billing.workspace' },
      { key: 'billing_integrations', label: 'Fakturapartner', href: '/admin/billing/integrations', description: 'Koppling till ert faktureringssystem och test av anslutningen', pageKey: 'billing.workspace' },
      { key: 'billing_settings', label: 'Fakturainställningar', href: '/admin/billing/settings', description: 'Betalvillkor och fakturaprofil för bolagets fakturor', pageKey: 'billing.workspace' },
      { key: 'partner_exports', label: 'Partnerexporter', href: '/admin/partner-exports', description: 'Exportkö och status mot faktureringspartner', pageKey: 'partner_exports.workspace' },
      { key: 'data_quality', label: 'Datakvalitet', href: '/admin/data-quality', description: 'Datakvalitet, fullmakter, webhooks och e-postdomäner', pageKey: 'operations.integrity' },
    ],
  },
  {
    key: 'ediel_control',
    title: 'Ediel Control Tower',
    description: 'Meddelanden, kvittenser och blockers',
    items: [
      { key: 'ediel.control_tower', label: 'Ediel kontrollvy', href: '/admin/ediel/control-tower', description: 'ACK-kedjor, dubbletter och blockeringar', pageKey: 'ediel.control_tower', platformOnly: true },
      { key: 'ediel.messages.global', label: 'Ediel-meddelanden', href: '/admin/platform/ediel/messages', description: 'Global inbound/outbound-vy per tenant, typ, status och miljö', pageKey: 'ediel.workspace', platformOnly: true },
      { key: 'ediel.messages', label: 'Operativ meddelandevy', href: '/admin/ediel/messages', description: 'Inkommande och utgående Ediel med ACK-kedjor', pageKey: 'ediel.workspace', platformOnly: true },
      { key: 'ediel.workspace', label: 'Ediel workspace', href: '/admin/ediel', description: 'PRODAT, UTILTS, CONTRL och APERAK', pageKey: 'ediel.workspace', platformOnly: true },
      { key: 'ediel.test_center', label: 'Testcenter', href: '/admin/ediel/test-center', description: 'L1-L7, UL1-UL6, E3-E8 och UE1-UE2', pageKey: 'platform.actor_testing', platformOnly: true },
      { key: 'ediel.invoice_test', label: 'Fakturatest', href: '/admin/ediel/test-center/invoice-test', description: 'EDIFACT till mätvärden, billing, faktura och Capway/Aptic TEST', pageKey: 'platform.actor_testing', platformOnly: true },
      { key: 'ediel.system_tests', label: 'Systemtest', href: '/admin/ediel/system-tests', description: 'TGT/AGT-testcenter med filtrering och körbara testfall', pageKey: 'platform.actor_testing', platformOnly: true },
      { key: 'ediel.unresolved', label: 'Osäkra Ediel-matchningar', href: '/admin/ediel/unresolved', description: 'Osäkra tenant-, route- och objektmatchningar', pageKey: 'ediel.control_tower', platformOnly: true },
      { key: 'ediel.rule_center', label: 'Regelcenter', href: '/admin/platform/ediel/rules', description: 'Ediel-regler, versioner och runtime-styrning', pageKey: 'platform.ediel.runtime', platformOnly: true },
      { key: 'ediel.ai_purpose_sources', label: 'AI-ändamålsunderlag', href: '/admin/ediel/ai-purpose-sources', description: 'Original och separat granskning av listornas ändamål', requiredPermissions: ['communication.read'] },
      { key: 'ediel.bilateral_prodat_sources', label: 'Bilaterala PRODAT-underlag', href: '/admin/ediel/bilateral-prodat-sources', description: 'Original och separat granskning av eget meddelandescope', requiredPermissions: ['communication.read'] },
      { key: 'ediel.customer_record_retention', label: 'Klassbunden gallring', href: '/retention/customer-records', description: 'Separata gallringsunderlag för kundens uppgiftsklasser', requiredPermissions: ['ediel.retention.submit'] },
      { key: 'ediel.agt', label: 'Aktörstester', href: '/admin/ediel/agt', description: 'AGT-status och testpaket', pageKey: 'platform.actor_testing', platformOnly: true },
      { key: 'ediel.ombud', label: 'Ombud och avtal', href: '/admin/ediel/ombud', description: 'EDI-avtal, mandat per roll och Svk-godkännande', pageKey: 'platform.actor_testing', platformOnly: true },
      { key: 'ediel.ny_elhandlare', label: 'Ny elhandlare bakom ombud', href: '/admin/ediel/ny-elhandlare', description: 'Lägg upp en elhandlare som företräds av ombud', pageKey: 'platform.actor_testing', platformOnly: true },
    ],
  },
  {
    key: 'ediel_sources',
    title: 'Ediel-underlag',
    description: 'Tekniska underlag som hanteras av plattformen',
    items: [
      { key: 'ediel.requested_change_sources', label: 'Ändringsunderlag', href: '/admin/ediel/requested-changes', description: 'Original, separat granskning och begäran för dödsfall eller avtalad mätning', requiredPermissions: ['communication.read'], platformOnly: true },
      { key: 'ediel.regulated_supply_sources', label: 'Reglerad leveransgrund', href: '/admin/ediel/regulated-supply', description: 'Arkiverade original och separat granskad leveransgrund', requiredPermissions: ['communication.read'], platformOnly: true },
      { key: 'ediel.bilateral_customer_sources', label: 'Bilateralt kundunderlag', href: '/admin/ediel/customer-source-agreements', description: 'Arkiverat original för mottagen kundändring', requiredPermissions: ['communication.read'], platformOnly: true },
      { key: 'ediel.message_content_retention', label: 'Meddelande- och MIME-gallring', href: '/retention/message-content', description: 'Separata källbundna gallringsunderlag för meddelandebyte', requiredPermissions: ['ediel.retention.submit'], platformOnly: true },
      { key: 'ediel.process_journal_retention', label: 'Processjournaler', href: '/retention/process-journals', description: 'Separata källbundna gallringsunderlag för processjournaler', requiredPermissions: ['ediel.retention.submit'], platformOnly: true },
      { key: 'ediel.finance_copy_retention', label: 'Ekonomiska kopior', href: '/retention/finance-copies', description: 'Separata gallringsunderlag för avslutade ekonomiska uppgiftsklasser', requiredPermissions: ['ediel.retention.submit'], platformOnly: true },
      { key: 'ediel.network_registry_sources', label: 'Nätregisterunderlag', href: '/admin/ediel/network-registry-sources', description: 'Daterade nätoriginal och separat granskning', requiredPermissions: ['communication.read', 'customers.read', 'contracts.read'], platformOnly: true },
      { key: 'ediel.business_incidents', label: 'Affärsfel efter kvittens', href: '/admin/ediel/business-incidents', description: 'Nya observationer med bevarade originalkvittensers scope', requiredPermissions: ['communication.read'], platformOnly: true },
      { key: 'ediel.process_watches', label: 'Processbevakning', href: '/admin/ediel/process-watches', description: 'Tidsfrister och nästa åtgärd för granskade ändringsunderlag', requiredPermissions: ['communication.read'], platformOnly: true },
      { key: 'ediel.rule_log', label: 'Regler i läget logg', href: '/admin/ediel/rule-log', description: 'Hur ofta varje loggregel hade avvisat ett meddelande', requiredPermissions: ['communication.read'], platformOnly: true },
      { key: 'ediel.ai_list', label: 'AI-lista', href: '/admin/ediel/ai-list', description: 'AI/BI-listor och avvikelsekontroll', requiredPermissions: ['communication.read', 'customers.read'], platformOnly: true },
    ],
  },
  {
    key: 'routes_agreements',
    title: 'Routes & avtal',
    description: 'Teknisk adressering och nätägaravtal',
    items: [
      { key: 'communication_routes', label: 'Kommunikationsvägar', href: '/admin/ediel/routes', description: 'Routes och Ediel route profiles', pageKey: 'ediel.routes', platformOnly: true },
      { key: 'ediel.actors', label: 'Aktörer', href: '/admin/ediel/actors', description: 'Ediel-ID, roller, subadresser och miljö', pageKey: 'ediel.routes', platformOnly: true },
      { key: 'network_owners', label: 'Nätägare', href: '/admin/network-owners', description: 'Verifierade nätägare, PRODAT/UTILTS-route, subadress och certifikat', pageKey: 'ediel.routes', platformOnly: true },
      { key: 'ediel.route_readiness', label: 'Routeberedskap', href: '/admin/ediel/route-readiness', description: 'Saknade routes, contact-only suppliers och launch-spärrar', pageKey: 'ediel.routes', platformOnly: true },
      { key: 'ediel.auto_readiness', label: 'Aktörsberedskap', href: '/admin/ediel/auto-readiness', description: 'Backfill, certifikatkontroll och säker auto-send per aktör', pageKey: 'ediel.routes', platformOnly: true },
      { key: 'ediel.certificates', label: 'Certifikat', href: '/admin/ediel/certificates', description: 'S/MIME-certifikatmetadata och status', pageKey: 'ediel.routes', platformOnly: true },
      { key: 'grid_owner_agreements', label: 'Nätägaravtal', href: '/admin/agreements/grid-owners', description: 'Avtal och referenskrav per nätägare', platformOnly: true },
      { key: 'ediel_settings', label: 'Application Reference', href: '/admin/ediel/settings', description: 'Aktörsidentitet, subadresser och regler', pageKey: 'ediel.routes', platformOnly: true },
      { key: 'platform_runtime', label: 'Routebeslut', href: '/admin/platform/ediel/runtime', description: 'Beslutslogg och skyddsregler', pageKey: 'platform.ediel.runtime', platformOnly: true },
      { key: 'partner_routes', label: 'Partnerroutes (CIS)', href: '/admin/integrations/routes', description: 'Kommunikationsvägar för partner-/CIS-integrationer', platformOnly: true },
    ],
  },
  {
    key: 'inbound_mail',
    title: 'Inbound Mail Engine',
    description: 'Mailboxar, parser och matchningskö',
    items: [
      { key: 'inbound_mail.workspace', label: 'Mailboxar', href: '/admin/inbound-mail', description: 'Inkommande mail, parserresultat och osäkra matchningar', platformOnly: true },
      { key: 'inbound_mail.diagnostics', label: 'Diagnostik', href: '/admin/inbound-mail/diagnostics', description: 'Smoke tests för parser, tabeller och cron-secret', platformOnly: true },
      { key: 'manual_mailboxes', label: 'Manuella mailboxar', href: '/admin/manual-mailboxes', description: 'Avsändaradresser för manuell nätägarkommunikation (leverantörsbyte@)', platformOnly: true },
      { key: 'mail_review', label: 'Mejlgranskning', href: '/admin/mail-review', description: 'Granska mejlsvar, kundmatchning, bilagor och anläggningsuppgifter', platformOnly: true },
      { key: 'manual_requests', label: 'Manuella förfrågningar', href: '/admin/manual-requests', description: 'Diagnostik för manuella nätägarförfrågningar, utkorg och inkommande svar', platformOnly: true },
      { key: 'outbound_unresolved', label: 'Osäkra matchningar', href: '/admin/outbound/unresolved', description: 'Meddelanden som kräver manuell granskning', pageKey: 'outbound.unresolved' },
    ],
  },
  {
    key: 'system_governance',
    title: 'Säkerhet och system',
    description: 'RBAC, audit och driftspärrar',
    items: [
      { key: 'roles', label: 'Roller och behörigheter', href: '/admin/roles', description: 'Roller och behörigheter', pageKey: 'roles.catalog', platformOnly: true },
      { key: 'audit', label: 'Revisionslogg', href: '/admin/audit', description: 'Ändringar och historik för alla bolag', pageKey: 'audit.log' },
      { key: 'api_clients', label: 'API-klienter', href: '/admin/platform/api-clients', description: 'Tokens och scopes för Gridex hemsida och externa portaler', pageKey: 'platform.security', platformOnly: true },
      { key: 'webhook_deliveries', label: 'Leveranser till bolagens system', href: '/admin/webhooks/deliveries', description: 'Leveranslogg, omsändning och testevent för tenantwebhookar', platformOnly: true },
      { key: 'white_labels', label: 'Partnerplattformar', href: '/admin/platform/white-labels', description: 'Plattformar, medlemskap och white-label-administratörer', platformOnly: true },
      { key: 'data_cleanup', label: 'Datahantering', href: '/admin/platform/data-cleanup', description: 'Arkivera och rensa testdata säkert', pageKey: 'platform.security', platformOnly: true },
      { key: 'security', label: 'Säkerhetskontroll', href: '/admin/platform/security', description: 'Tenant-isolering och systemdiagnostik', pageKey: 'platform.security', platformOnly: true },
      { key: 'system_health', label: 'Systemstatus', href: '/admin/system-health', description: 'Driftstatus för API, Ediel, webhooks, routes och fakturering', pageKey: 'platform.security', platformOnly: true },
      { key: 'tenant_integrity', label: 'Kontroll av bolagsgränser', href: '/admin/system/tenant-integrity', description: 'Canonical audit av tenant, RBAC, kundgraf, outbound och Ediel', pageKey: 'platform.security', platformOnly: true },
      { key: 'auth_diag', label: 'Kontroll av inloggningstjänsten', href: '/admin/system/auth-diagnostics', description: 'Inloggning och behörighetskontroll', platformOnly: true },
    ],
  },
]

export function canAccessAdminNavigationItem(
  item: AdminNavigationItem,
  context: AdminNavigationContext
): boolean {
  if (isStaffUiExcludedIdentity(context)) return false
  if (item.platformOnly && !context.isPlatformAdmin) return false
  if (item.pageKey && isPlatformOnlyPageKey(item.pageKey) && !context.isPlatformAdmin) return false
  if (item.requiresLiveCompany && !context.isPlatformAdmin && !context.isCompanyLiveEnabled) return false

  if (item.requiredRoles?.length) {
    const allowedRoles = new Set(
      item.requiredRoles
        .map((role) => normalizeRoleKey(role))
        .filter((role): role is string => Boolean(role)),
    )
    const hasRequiredRole = (context.roles ?? [])
      .map((role) => normalizeRoleKey(role))
      .some((role) => Boolean(role && allowedRoles.has(role)))
    if (!hasRequiredRole) return false
  }

  if (context.isPlatformAdmin) return true

  if (item.requiredPermissions?.length) {
    return hasPermissionRequirement(context.permissions, { anyOf: item.requiredPermissions })
  }

  if (!item.pageKey) return true
  return hasPermissionRequirement(context.permissions, getAdminPageRequirement(item.pageKey))
}

export function getAdminNavigationGroups(context: AdminNavigationContext): AdminNavigationGroup[] {
  const mode = context.isPlatformAdmin ? context.mode ?? 'platform_view' : 'company_view'
  const groups = mode === 'platform_view' ? PLATFORM_NAVIGATION : COMPANY_NAVIGATION

  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canAccessAdminNavigationItem(item, context)),
    }))
    .filter((group) => group.items.length > 0)
}
