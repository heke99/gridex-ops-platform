// QB23 (owner request 2026-12-20): customer mails before and after a contract's binding or
// term ends. SFS 2026:1281 12 kap. 11 § (ellagen 9 kap. 15 § before 2027-01-01): the end
// date and its consequences, sent 90 to 60 days before; 12 kap. 15 §: an automatic renewal
// carries a summary of the main terms; 12 kap. 7 §: switching supplier is free for consumers
// and small businesses; 12 kap. 8 §: a break fee only for a fixed price. 12 kap. 17 §: a
// renewal that follows the contract's own clause is not a change of terms.
//
// The event registry (lib/email/emailEvents.ts), the default templates
// (lib/email/emailTemplates.ts) and the variable contracts
// (lib/email/eventVariableContracts.ts) spread these definitions in. No imports from those
// modules: they import this one. The texts never market anything and every fact is a
// required variable, so a missing fact stops the mail instead of printing an empty line.
// Facts are built by lib/contract-renewals/facts.ts.

export const CONTRACT_RENEWAL_EMAIL_EVENTS = {
  /** binding_end_notice: 12 kap. 11 § for a contract that renews automatically. */
  renewalInformation: 'contract.renewal_information',
  /** term_end_reminder: the optional reminder before the binding or term ends. */
  termEndReminder: 'contract.term_end_reminder',
  /** renewal_confirmation: the binding has ended and the contract runs on (12 kap. 15 §). */
  renewalConfirmation: 'contract.renewal_confirmation',
  /** fixed_term_end_notice: the prepared 12 kap. 11 § notice of a fixed-term contract. */
  endInformation: 'contract.end_information',
} as const

/** The facts every renewal and end notice renders (lib/contract-renewals/facts.ts). */
export const CONTRACT_RENEWAL_TEMPLATE_VARIABLES = [
  'term_end_date',
  'term_end_text',
  'contract_form_text',
  'binding_text',
  'after_term_text',
  'price_after_term',
  'notice_period_text',
  'termination_text',
  'terms_summary_text',
] as const

export const CONTRACT_RENEWAL_EMAIL_EVENT_LABELS = {
  'contract.renewal_information': 'Information inför bindningstidens slut',
  'contract.term_end_reminder': 'Påminnelse inför avtalets slut',
  'contract.renewal_confirmation': 'Avtalet fortsätter efter bindningstiden',
} as const

export const CONTRACT_RENEWAL_DEFAULT_EMAIL_EVENT_RULES = [
  { event_key: 'contract.renewal_information', template_key: 'contract.renewal_information' },
  { event_key: 'contract.term_end_reminder', template_key: 'contract.term_end_reminder' },
  { event_key: 'contract.renewal_confirmation', template_key: 'contract.renewal_confirmation' },
]

const SIGNATURE_HTML = '<p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>'
const SIGNATURE_TEXT = 'Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}'

export const CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES = [
  {
    template_key: 'contract.renewal_information',
    name: 'Information inför bindningstidens slut',
    subject: 'Bindningstiden för ditt elavtal hos {{company_name}} löper ut {{term_end_date}}',
    body_html: '<p>Hej {{customer_name}},</p>'
      + '<p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut <strong>{{term_end_date}}</strong>. Här är vad det innebär för dig.</p>'
      + '<h3>Pris och villkor efter bindningstiden</h3><p>{{price_after_term}}</p>'
      + '<p><strong>Avtalsform:</strong> {{contract_form_text}}<br><strong>Bindningstid:</strong> {{binding_text}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p>'
      + '<h3>Din rätt att säga upp avtalet</h3><p>{{termination_text}}</p>'
      + '<h3>Om du inte gör något</h3><p>{{after_term_text}}</p>'
      + '<h3>Avtalssammanfattning</h3><p style="white-space:pre-line">{{terms_summary_text}}</p>'
      + SIGNATURE_HTML,
    body_text: 'Hej {{customer_name}},\n\nBindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut {{term_end_date}}. Här är vad det innebär för dig.\n\n'
      + 'PRIS OCH VILLKOR EFTER BINDNINGSTIDEN\n{{price_after_term}}\nAvtalsform: {{contract_form_text}}\nBindningstid: {{binding_text}}\nUppsägningstid: {{notice_period_text}}\n\n'
      + 'DIN RÄTT ATT SÄGA UPP AVTALET\n{{termination_text}}\n\nOM DU INTE GÖR NÅGOT\n{{after_term_text}}\n\n'
      + 'AVTALSSAMMANFATTNING\n{{terms_summary_text}}\n\n' + SIGNATURE_TEXT,
  },
  {
    template_key: 'contract.term_end_reminder',
    name: 'Påminnelse inför avtalets slut',
    subject: 'Påminnelse om ditt elavtal {{contract_name}} hos {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p>'
      + '<p>Vi påminner om att {{term_end_text}}</p>'
      + '<p><strong>Vad händer sedan?</strong> {{after_term_text}}</p>'
      + '<p><strong>Pris därefter:</strong> {{price_after_term}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p>'
      + '<p>{{termination_text}}</p>'
      + SIGNATURE_HTML,
    body_text: 'Hej {{customer_name}}, vi påminner om att {{term_end_text}} Vad händer sedan? {{after_term_text}} '
      + 'Pris därefter: {{price_after_term}} Uppsägningstid: {{notice_period_text}} {{termination_text}} ' + SIGNATURE_TEXT,
  },
  {
    template_key: 'contract.renewal_confirmation',
    name: 'Avtalet fortsätter efter bindningstiden',
    subject: 'Ditt elavtal {{contract_name}} hos {{company_name}} fortsätter att gälla',
    body_html: '<p>Hej {{customer_name}},</p>'
      + '<p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}}</p>'
      + '<p><strong>Pris:</strong> {{price_after_term}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p>'
      + '<h3>Så säger du upp avtalet</h3><p>{{termination_text}}</p>'
      + '<h3>Avtalssammanfattning</h3><p style="white-space:pre-line">{{terms_summary_text}}</p>'
      + SIGNATURE_HTML,
    body_text: 'Hej {{customer_name}},\n\nBindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}}\n\n'
      + 'Pris: {{price_after_term}}\nUppsägningstid: {{notice_period_text}}\n\nSÅ SÄGER DU UPP AVTALET\n{{termination_text}}\n\n'
      + 'AVTALSSAMMANFATTNING\n{{terms_summary_text}}\n\n' + SIGNATURE_TEXT,
  },
]

/** The earlier defaults (20261224791000), kept so 20261224881000 and its test can find unchanged rows. */
export const PREVIOUS_CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES = [
  {
    template_key: 'contract.renewal_information',
    name: 'Information inför bindningstidens slut',
    subject: 'Bindningstiden för ditt elavtal hos {{company_name}} löper ut {{term_end_date}}',
    body_html: '<p>Hej {{customer_name}},</p>'
      + '<p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut <strong>{{term_end_date}}</strong>. Här är vad det innebär för dig.</p>'
      + '<p><strong>Avtalsform:</strong> {{contract_form_text}}<br><strong>Bindningstid:</strong> {{binding_text}}<br>'
      + '<strong>Uppsägningstid:</strong> {{notice_period_text}}<br><strong>Pris efter bindningstiden:</strong> {{price_after_term}}</p>'
      + '<p><strong>Vad händer sedan?</strong> {{after_term_text}}</p>'
      + '<p>{{termination_text}}</p>'
      + '<p><strong>Sammanfattning av avtalets viktigaste villkor:</strong> {{terms_summary_text}}</p>'
      + SIGNATURE_HTML,
    body_text: 'Hej {{customer_name}}, bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut {{term_end_date}}. '
      + 'Avtalsform: {{contract_form_text}} Bindningstid: {{binding_text}} Uppsägningstid: {{notice_period_text}} Pris efter bindningstiden: {{price_after_term}} '
      + 'Vad händer sedan? {{after_term_text}} {{termination_text}} '
      + 'Sammanfattning av avtalets viktigaste villkor: {{terms_summary_text}} ' + SIGNATURE_TEXT,
  },
  {
    template_key: 'contract.renewal_confirmation',
    name: 'Avtalet fortsätter efter bindningstiden',
    subject: 'Ditt elavtal {{contract_name}} hos {{company_name}} fortsätter att gälla',
    body_html: '<p>Hej {{customer_name}},</p>'
      + '<p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}}</p>'
      + '<p><strong>Pris:</strong> {{price_after_term}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p>'
      + '<p>{{termination_text}}</p>'
      + '<p><strong>Sammanfattning av avtalets viktigaste villkor:</strong> {{terms_summary_text}}</p>'
      + SIGNATURE_HTML,
    body_text: 'Hej {{customer_name}}, bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}} '
      + 'Pris: {{price_after_term}} Uppsägningstid: {{notice_period_text}} {{termination_text}} '
      + 'Sammanfattning av avtalets viktigaste villkor: {{terms_summary_text}} ' + SIGNATURE_TEXT,
  },
]

/**
 * The fixed-term 12 kap. 11 § notice (G2-AVTALSSLUT-INFO): end date, form, binding, notice
 * period and price after the end, and what happens then. Replaces the earlier default, which
 * said "vanligtvis till ett tillsvidarepris som kan vara högre" without the price. Stored
 * company rows that still equal the earlier default are updated by 20261224791000.
 */
export const CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE = {
  template_key: 'contract.end_information',
  name: 'Information inför avtalets slut',
  subject: 'Ditt tidsbestämda elavtal hos {{company_name}} gäller till och med {{term_end_date}}',
  body_html: '<p>Hej {{customer_name}},</p>'
    + '<p>Ditt tidsbestämda elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} gäller till och med <strong>{{term_end_date}}</strong>. Här är vad det innebär för dig.</p>'
    + '<p><strong>Avtalsform:</strong> {{contract_form_text}}<br><strong>Bindningstid:</strong> {{binding_text}}<br>'
    + '<strong>Uppsägningstid efter avtalets slut:</strong> {{notice_period_text}}<br><strong>Pris efter avtalets slut:</strong> {{price_after_term}}</p>'
    + '<p><strong>Vad händer sedan?</strong> {{after_term_text}}</p>'
    + '<p>{{termination_text}}</p>'
    + SIGNATURE_HTML,
  body_text: 'Hej {{customer_name}}, ditt tidsbestämda elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} gäller till och med {{term_end_date}}. '
    + 'Avtalsform: {{contract_form_text}} Bindningstid: {{binding_text}} Uppsägningstid efter avtalets slut: {{notice_period_text}} '
    + 'Pris efter avtalets slut: {{price_after_term}} Vad händer sedan? {{after_term_text}} {{termination_text}} ' + SIGNATURE_TEXT,
}

/** The earlier contract.end_information default, kept so 20261224791000 and its test can find unchanged rows. */
export const PREVIOUS_CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE = {
  template_key: 'contract.end_information',
  name: 'Information inför avtalets slut',
  subject: 'Ditt elavtal hos {{company_name}} upphör {{contract_end_date}}',
  body_html: '<p>Hej {{customer_name}},</p><p>Ditt tidsbestämda elavtal hos {{company_name}} upphör <strong>{{contract_end_date}}</strong>.</p><p>Om du inte tecknar ett nytt avtal fortsätter leveransen enligt villkoren för avtalets upphörande, vanligtvis till ett tillsvidarepris som kan vara högre. Du kan välja ett nytt avtal hos oss i kundportalen: {{portal_url}}, eller hos en annan elleverantör.</p><p>Har du frågor når du oss på {{support_email}}.</p>',
  body_text: 'Hej {{customer_name}}, ditt tidsbestämda elavtal hos {{company_name}} upphör {{contract_end_date}}. Om du inte tecknar ett nytt avtal fortsätter leveransen enligt villkoren för avtalets upphörande, vanligtvis till ett tillsvidarepris som kan vara högre. Välj nytt avtal i kundportalen: {{portal_url}}, eller hos en annan elleverantör. Frågor: {{support_email}}.',
}

/**
 * Variable contracts (required = must be non-empty when the template uses it). The facts of
 * every notice are required: a company template that uses one never renders it empty.
 */
export const CONTRACT_RENEWAL_EMAIL_VARIABLE_CONTRACTS = {
  'contract.renewal_information': {
    eventKey: 'contract.renewal_information',
    templateKey: 'contract.renewal_information',
    required: ['customer_name', 'company_name', 'contract_name', 'contract_number', 'term_end_date', 'contract_form_text', 'binding_text',
      'notice_period_text', 'price_after_term', 'after_term_text', 'termination_text', 'terms_summary_text', 'customer_service_contact'],
    optional: ['first_name', 'customer_number', 'term_end_text', 'support_email', 'support_phone', 'support_url', 'portal_url'],
  },
  'contract.term_end_reminder': {
    eventKey: 'contract.term_end_reminder',
    templateKey: 'contract.term_end_reminder',
    required: ['customer_name', 'company_name', 'contract_name', 'contract_number', 'term_end_date', 'term_end_text', 'contract_form_text',
      'binding_text', 'notice_period_text', 'price_after_term', 'after_term_text', 'termination_text', 'terms_summary_text',
      'customer_service_contact'],
    optional: ['first_name', 'customer_number', 'support_email', 'support_phone', 'support_url', 'portal_url'],
  },
  'contract.renewal_confirmation': {
    eventKey: 'contract.renewal_confirmation',
    templateKey: 'contract.renewal_confirmation',
    required: ['customer_name', 'company_name', 'contract_name', 'contract_number', 'term_end_date', 'contract_form_text', 'binding_text',
      'notice_period_text', 'price_after_term', 'after_term_text', 'termination_text', 'terms_summary_text', 'customer_service_contact'],
    optional: ['first_name', 'customer_number', 'term_end_text', 'support_email', 'support_phone', 'support_url', 'portal_url'],
  },
} as const

/** contract.end_information: the earlier variables stay available for saved company templates. */
export const CONTRACT_END_INFORMATION_VARIABLE_CONTRACT = {
  eventKey: 'contract.end_information',
  templateKey: 'contract.end_information',
  required: ['customer_name', 'company_name', 'contract_end_date', 'support_email', 'contract_name', 'contract_number', 'term_end_date',
    'contract_form_text', 'binding_text', 'notice_period_text', 'price_after_term', 'after_term_text', 'termination_text',
    'customer_service_contact'],
  optional: ['first_name', 'customer_number', 'portal_url', 'term_end_text', 'terms_summary_text', 'support_phone', 'support_url'],
} as const

export const CONTRACT_RENEWAL_SAMPLE_VARIABLES: Record<(typeof CONTRACT_RENEWAL_TEMPLATE_VARIABLES)[number], string> = {
  term_end_date: '28 februari 2027',
  term_end_text: 'bindningstiden för ditt elavtal Rörligt elavtal (AV-100001) löper ut 28 februari 2027.',
  contract_form_text: 'Rörligt elpris (månadspris) med 12 månaders bindningstid. Efter bindningstiden gäller avtalet tills vidare.',
  binding_text: '12 månader. Bindningstiden löper ut 28 februari 2027.',
  after_term_text: 'Om du inte säger upp avtalet fortsätter det att gälla tills vidare från och med 1 mars 2027, med samma elavtal och samma prisvillkor och utan ny bindningstid.',
  price_after_term: 'Samma prisvillkor som i dag: Månadsavgift: 61,25 kr/mån inkl. moms; Påslag: 7,5 öre/kWh inkl. moms. Priserna anges inklusive moms (25 %).',
  notice_period_text: '1 månad. Säger du upp avtalet upphör det när uppsägningstiden har gått, tidigast när bindningstiden löper ut.',
  termination_text: 'Vill du inte fortsätta med avtalet kan du säga upp det eller välja ett annat elavtal, hos oss eller hos en annan elleverantör. Säg upp avtalet genom att kontakta oss: e-post support@example.invalid. Det är kostnadsfritt för konsumenter och små företag att byta elleverantör. Avtalet har inget fast pris, så ingen brytavgift tas ut.',
  terms_summary_text: 'Elavtal: Rörligt elavtal (AV-100001).\nElhandlare: Exempel Energi AB.\nKundtjänst: Telefon: 010-000 00 00. Webbplats: https://example.invalid.\nLeveransstart: 1 mars 2026 (bekräftad).\nAvtalstid: Tills vidare, med 12 månader bindningstid från leveransstart (till och med 28 februari 2027).\nUppsägning: Uppsägningstiden är 1 månad.\nPris efter bindningstiden: Månadsavgift: 61,25 kr/mån inkl. moms; Påslag: 7,5 öre/kWh inkl. moms.',
}
