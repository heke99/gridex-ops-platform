import { supabaseService } from '@/lib/supabase/service'
import { quarterHourPriceConsentSummary, type QuarterHourPriceConsentDocument } from '@/lib/customer-contracts/contractDocumentTerms'
import { EMAIL_TEMPLATE_VARIABLES } from './eventVariableContracts'
import { CREDIT_NOTE_DEFAULT_EMAIL_TEMPLATES } from './creditNoteEmails'
import { CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE, CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES } from './contractRenewalEmails'
import { validateEmailTemplateVariableContract } from './templateRenderer'

export { EMAIL_TEMPLATE_VARIABLES }

export type CompanyEmailTemplate = {
  id: string
  company_id: string
  template_key: string
  name: string
  subject: string
  body_html: string
  body_text: string | null
  language: string
  is_active: boolean
  created_at: string
  updated_at: string
}

export type EmailTemplateRepairReport = {
  checked: number
  created: number
  repaired: number
  preserved: number
}

type TemplateInput = {
  name?: string
  subject?: string
  bodyHtml?: string
  bodyText?: string | null
  language?: string
  isActive?: boolean
}

// Customer-facing defaults: no technical references; the withdrawal right is
// always 14 days from signing (owner decision 2026-12-19). Stored company rows
// that still equal an earlier default are updated by 20261231170000.
export const DEFAULT_EMAIL_TEMPLATES = [
  {
    template_key: 'contract.application_received',
    name: 'Ansökan mottagen',
    subject: 'Vi har tagit emot din ansökan hos {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi har tagit emot din ansökan om elavtal hos {{company_name}}.</p><p>Kundnummer: {{customer_number}}.</p><p>Vi kontrollerar uppgifterna och återkommer om något behöver kompletteras.</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, vi har tagit emot din ansökan om elavtal hos {{company_name}}. Kundnummer: {{customer_number}}. Vi återkommer om något behöver kompletteras.',
  },
  {
    template_key: 'contract.confirmation_sent',
    name: 'Avtalsbekräftelse',
    subject: 'Din avtalsbekräftelse från {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} hos {{company_name}} är tecknat.</p><p>Avtalsnummer: {{contract_number}}.<br>Kundnummer: {{customer_number}}.<br>Tecknat: {{signed_at}}.<br>Önskat startdatum: {{start_date}}.</p><p>Pris: {{price_summary}}</p><p>Villkor och information: {{legal_versions_summary}}</p><p>{{agreement_pdf_note}}</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är tecknat. Avtalsnummer: {{contract_number}}. Kundnummer: {{customer_number}}. Tecknat: {{signed_at}}. Önskat startdatum: {{start_date}}. Pris: {{price_summary}}. Villkor och information: {{legal_versions_summary}}. {{agreement_pdf_note}}',
  },
  // AVT-021: the signed contract reaches the customer as three deliveries of
  // their own: the summary of the key terms (contract.summary_sent), the full
  // package with the signed agreement and any fullmakt as PDF files
  // (contract.package_sent) and the confirmation that the contract is
  // concluded (contract.confirmation_sent, without attachments). AVT-088: each
  // subject and first heading names the assignment (contract name and number),
  // and the package has a heading per part. Seeded per company by
  // 20261231611000; a template a company has saved is never overwritten.
  {
    template_key: 'contract.summary_sent',
    name: 'Avtalssammanfattning',
    subject: 'Sammanfattning av ditt avtal {{contract_name}} ({{contract_number}})',
    body_html: '<h2>Sammanfattning: {{contract_name}} ({{contract_number}})</h2><p>Hej {{customer_name}},</p><p>Här är en kort sammanfattning av de viktigaste villkoren i ditt avtal hos {{company_name}}. Det fullständiga avtalet och bekräftelsen kommer i två separata mejl.</p><p>Avtal: {{contract_name}}<br>Avtalsnummer: {{contract_number}}<br>Kundnummer: {{customer_number}}<br>Önskat startdatum: {{start_date}}</p><p>Pris: {{price_summary}}</p><p>Villkor och information: {{legal_versions_summary}}</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Sammanfattning: {{contract_name}} ({{contract_number}}). Hej {{customer_name}}, här är en kort sammanfattning av de viktigaste villkoren i ditt avtal hos {{company_name}}. Det fullständiga avtalet och bekräftelsen kommer i två separata mejl. Avtal: {{contract_name}}. Avtalsnummer: {{contract_number}}. Kundnummer: {{customer_number}}. Önskat startdatum: {{start_date}}. Pris: {{price_summary}}. Villkor och information: {{legal_versions_summary}}. Frågor: {{support_email}}.',
  },
  {
    template_key: 'contract.package_sent',
    name: 'Fullständigt avtal och villkor',
    subject: 'Ditt avtal och dina villkor: {{contract_name}} ({{contract_number}})',
    body_html: '<h2>Avtal: {{contract_name}} ({{contract_number}})</h2><p>Hej {{customer_name}},</p><p>Här är ditt fullständiga avtal hos {{company_name}}. Spara mejlet och filerna.</p><p>{{agreement_pdf_note}}</p><h2>Villkor och information</h2><p>{{legal_versions_summary}}</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Avtal: {{contract_name}} ({{contract_number}}). Hej {{customer_name}}, här är ditt fullständiga avtal hos {{company_name}}. Spara mejlet och filerna. {{agreement_pdf_note}} Villkor och information: {{legal_versions_summary}}. Frågor: {{support_email}}.',
  },
  // QB23 (avtalsmallar-plan avsnitt 7): a copy of the archived signed contract,
  // the exact archived bytes attached, sent by staff from the customer card or
  // once after a staff-uploaded signed PDF. Seeded per company by 20261231760000.
  {
    template_key: 'contract.copy_sent',
    name: 'Kopia av signerat avtal',
    subject: 'Kopia av ditt signerade avtal {{contract_name}} ({{contract_number}})',
    body_html: '<h2>Kopia av signerat avtal: {{contract_name}} ({{contract_number}})</h2><p>Hej {{customer_name}},</p><p>Här är en kopia av ditt signerade avtal hos {{company_name}}. Det signerade avtalet är samma fil som vi har arkiverat.</p><p>{{agreement_pdf_note}}</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Kopia av signerat avtal: {{contract_name}} ({{contract_number}}). Hej {{customer_name}}, här är en kopia av ditt signerade avtal hos {{company_name}}. Det signerade avtalet är samma fil som vi har arkiverat. {{agreement_pdf_note}} Frågor: {{support_email}}.',
  },
  {
    template_key: 'contract.cooling_off_sent',
    name: 'Ångerrätt',
    subject: 'Information om ångerrätt från {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p><p>Här kommer information om din ångerrätt för avtalet hos {{company_name}}.</p><p>Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}. Du behöver inte ange något skäl.</p><p>Du kan ångra avtalet på webben utan att logga in: <a href="{{withdrawal_url}}">Ångra avtalet här</a>. Då får du ett kvitto med tidpunkten. Funktionen finns också på Mina sidor under Mina avtal.</p><p>Du kan också lämna eller skicka ett tydligt meddelande till oss. Använd gärna ångerblanketten, men du måste inte göra det. Fullständig information om ångerrätten och ångerblanketten bifogas som PDF. Spara filen.</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, här kommer information om din ångerrätt för avtalet hos {{company_name}}. Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}. Du behöver inte ange något skäl. Du kan ångra avtalet på webben utan att logga in, med funktionen Ångra avtalet här: {{withdrawal_url}} Då får du ett kvitto med tidpunkten. Funktionen finns också på Mina sidor under Mina avtal. Du kan också lämna eller skicka ett tydligt meddelande till oss. Fullständig information om ångerrätten och ångerblanketten bifogas som PDF. Spara filen. Frågor: {{support_email}}.',
  },
  {
    template_key: 'switch.started',
    name: 'Leverantörsbyte startat',
    subject: 'Ditt leverantörsbyte är startat',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi har startat leverantörsbytet till {{company_name}}.</p><p>Anläggning: {{facility_id}}. Mätpunkt: {{metering_point_id}}.</p><p>Vi kontaktar dig om någon uppgift behöver kompletteras.</p>',
    body_text: 'Hej {{customer_name}}, vi har startat leverantörsbytet till {{company_name}}. Vi kontaktar dig om någon uppgift behöver kompletteras.',
  },
  {
    template_key: 'switch.confirmed',
    name: 'Leverantörsbyte bekräftat',
    subject: 'Ditt leverantörsbyte är bekräftat',
    body_html: '<p>Hej {{customer_name}},</p><p>Leverantörsbytet är bekräftat och {{company_name}} startar leveransen {{start_date}}.</p><p>Anläggning: {{facility_id}}. Mätpunkt: {{metering_point_id}}.</p>',
    body_text: 'Hej {{customer_name}}, leverantörsbytet är bekräftat och {{company_name}} startar leveransen {{start_date}}.',
  },
  {
    template_key: 'switch.action_required',
    name: 'Leverantörsbyte kräver åtgärd',
    subject: 'Vi behöver komplettera ditt leverantörsbyte',
    body_html: '<p>Hej {{customer_name}},</p><p>{{case_message}}</p><p>Kontakta oss på {{support_email}} eller öppna {{portal_url}} om du behöver komplettera uppgifter.</p>',
    body_text: 'Hej {{customer_name}}, {{case_message}} Kontakta {{support_email}} eller öppna {{portal_url}} för att komplettera uppgifter.',
  },
  {
    // EU 2026/855 bilaga tabell III.2 steg 2.3 och 2.10: kunden får skälet och
    // beskedet att begäran om annullering har avslutats.
    template_key: 'switch.cancellation_failed',
    name: 'Annullering av leverantörsbyte inte genomförd',
    subject: 'Annulleringen av ditt leverantörsbyte kunde inte genomföras',
    body_html: '<p>Hej {{customer_name}},</p><p>Din begäran om att annullera leverantörsbytet till {{company_name}} kunde inte genomföras.</p><p>Skäl: {{case_message}}</p><p>Din begäran om annullering är därmed avslutad. Kontakta oss på {{support_email}} om du har frågor eller vill veta vad som händer nu.</p>',
    body_text: 'Hej {{customer_name}}, din begäran om att annullera leverantörsbytet till {{company_name}} kunde inte genomföras. Skäl: {{case_message}} Din begäran om annullering är därmed avslutad. Kontakta oss på {{support_email}} om du har frågor.',
  },
  {
    // EU 2026/855 bilaga tabell III.1 steg 1.5 (V46-EU-R24): den nya
    // leverantören informerar kunden om resultatet av kontrollen.
    template_key: 'switch.current_supplier_information',
    name: 'Information om nuvarande elavtal',
    subject: 'Information om ditt nuvarande elavtal',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi har fått uppgifter om ditt nuvarande elavtal inför bytet till {{company_name}}.</p><p>{{case_message}}</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, vi har fått uppgifter om ditt nuvarande elavtal inför bytet till {{company_name}}. {{case_message}} Har du frågor når du oss på {{support_email}}.',
  },
  {
    // G2-ANVISAD-INFO (Elmarknadshandboken 26B s. 75-76): kunden får veta att
    // avtalet är anvisat, villkoren och startdagen, utan dröjsmål.
    template_key: 'supply.assigned_information',
    name: 'Information om anvisat elavtal',
    subject: 'Du har fått ett anvisat elavtal hos {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p><p>Du saknade ett eget elavtal och har därför fått ett <strong>anvisat elavtal</strong> hos {{company_name}}. Leveransen avses börja {{start_date}}.</p><p>Ett anvisat avtal har ofta ett högre pris än ett avtal du väljer själv. Du kan när som helst teckna ett annat avtal hos oss eller hos en annan elleverantör. Villkoren för det anvisade avtalet finns i kundportalen: {{portal_url}}</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, du saknade ett eget elavtal och har därför fått ett anvisat elavtal hos {{company_name}}. Leveransen avses börja {{start_date}}. Ett anvisat avtal har ofta ett högre pris än ett avtal du väljer själv, och du kan när som helst teckna ett annat avtal. Villkoren finns i kundportalen: {{portal_url}}. Frågor: {{support_email}}.',
  },
  // G2-AVTALSSLUT-INFO (SFS 2026:1281 12 kap. 11 §): tidpunkt och följder, 90-60 dagar före slut.
  // QB23: med avtalsform, bindningstid, uppsägningstid och pris efter slutet.
  CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE,
  {
    // G2-ANVISAD-INFO: minst en gång per kvartal om eget utbud och om oberoende jämförelse.
    template_key: 'supply.assigned_quarterly_information',
    name: 'Kvartalsinformation vid anvisat elavtal',
    subject: 'Information om ditt anvisade elavtal hos {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p><p>Du har fortfarande ett <strong>anvisat elavtal</strong> hos {{company_name}}. Vi erbjuder även andra elavtal, som du hittar i kundportalen: {{portal_url}}</p><p>Du kan jämföra elavtal från olika elleverantörer på Energimarknadsinspektionens jämförelsetjänst Elpriskollen.</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, du har fortfarande ett anvisat elavtal hos {{company_name}}. Vi erbjuder även andra elavtal, se kundportalen: {{portal_url}}. Du kan jämföra elavtal från olika elleverantörer på Energimarknadsinspektionens jämförelsetjänst Elpriskollen. Frågor: {{support_email}}.',
  },
  {
    template_key: 'contract.power_of_attorney_required',
    name: 'Begäran om fullmakt',
    subject: 'Fullmakt behövs för ditt avtal hos {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p><p>För att vi ska kunna fortsätta med avtalet {{contract_name}} behöver du lämna eller signera fullmakt.</p><p>Använd denna länk: {{power_of_attorney_url}}</p><p>Har du frågor når du oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, för att vi ska kunna fortsätta med avtalet {{contract_name}} behöver du lämna eller signera fullmakt. Länk: {{power_of_attorney_url}}. Frågor: {{support_email}}.',
  },
  {
    template_key: 'contract.facility_id_required',
    name: 'Begäran om anläggnings-ID',
    subject: 'Vi behöver ditt anläggnings-ID',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi behöver anläggnings-ID eller mätpunkts-ID för att fortsätta ditt avtal hos {{company_name}}.</p><p>Svara med uppgiften eller komplettera den i portalen: {{portal_url}}</p>',
    body_text: 'Hej {{customer_name}}, vi behöver anläggnings-ID eller mätpunkts-ID för att fortsätta ditt avtal hos {{company_name}}. Komplettera i portalen: {{portal_url}}.',
  },
  {
    template_key: 'contract.customer_information_required',
    name: 'Begäran om kunduppgifter',
    subject: 'Ditt avtal behöver kompletteras',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi behöver följande uppgifter för att fortsätta ditt avtal hos {{company_name}}:</p><p>{{required_information}}</p><p>Komplettera i portalen: {{portal_url}}</p>',
    body_text: 'Hej {{customer_name}}, vi behöver följande uppgifter för att fortsätta ditt avtal hos {{company_name}}: {{required_information}}. Portal: {{portal_url}}.',
  },
  {
    template_key: 'contract.completion_reminder',
    name: 'Påminnelse om komplettering',
    subject: 'Påminnelse: komplettera ditt avtal',
    body_html: '<p>Hej {{customer_name}},</p><p>Det finns fortfarande uppgifter som behöver kompletteras för avtalet {{contract_name}}.</p><p>{{required_information}}</p><p>Komplettera senast {{completion_deadline}} via {{portal_url}}.</p>',
    body_text: 'Hej {{customer_name}}, avtalet {{contract_name}} behöver fortfarande kompletteras: {{required_information}}. Komplettera senast {{completion_deadline}} via {{portal_url}}.',
  },
  {
    template_key: 'contract.rejected',
    name: 'Avtal avslaget',
    subject: 'Information om din avtalsansökan',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi kan inte godkänna din ansökan om {{contract_name}} i nuvarande form.</p><p>Orsak: {{review_reason}}</p><p>Kontakta {{support_email}} om du vill få beslutet förklarat.</p>',
    body_text: 'Hej {{customer_name}}, vi kan inte godkänna din ansökan om {{contract_name}} i nuvarande form. Orsak: {{review_reason}}. Kontakta {{support_email}} vid frågor.',
  },
  {
    template_key: 'contract.manual_review',
    name: 'Manuell granskning',
    subject: 'Din avtalsansökan granskas manuellt',
    body_html: '<p>Hej {{customer_name}},</p><p>Din ansökan om {{contract_name}} hos {{company_name}} behöver granskas manuellt.</p><p>Orsak: {{review_reason}}</p><p>Vi återkommer när granskningen är klar.</p>',
    body_text: 'Hej {{customer_name}}, din ansökan om {{contract_name}} hos {{company_name}} behöver granskas manuellt. Orsak: {{review_reason}}. Vi återkommer när granskningen är klar.',
  },
  {
    template_key: 'portal.access_closure_notice',
    name: 'Avisering om stängd kundportal',
    subject: 'Din åtkomst till kundportalen hos {{company_name}} stängs',
    body_html: '<p>Hej {{customer_name}},</p><p>Ditt kundförhållande hos {{company_name}} har upphört och slutfakturan är hanterad. Din åtkomst till kundportalen stängs därför den {{access_closure_date}}.</p><p>Vill du spara fakturor eller andra uppgifter gör du det i kundportalen före det datumet: {{portal_url}}</p><p>Har du frågor eller behöver åtkomsten längre, kontakta oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, ditt kundförhållande hos {{company_name}} har upphört och din åtkomst till kundportalen stängs den {{access_closure_date}}. Spara det du behöver före dess: {{portal_url}}. Frågor: {{support_email}}.',
  },
  {
    // Lag 2005:59 2 kap. 12 §: skickas bara när det är visat att ångerrätten har
    // upphört (lib/customer-legal/withdrawalRequests.ts). cancellation_deadline är
    // den dag rätten gällde till och med. Bolagets egna kundtjänstuppgifter.
    template_key: 'withdrawal.portal_late_notice',
    name: 'Ångerrätten har upphört',
    subject: 'Om din ånger av avtalet hos {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi har sett att du försökte ångra avtalet {{contract_name}}, som du tecknade {{signed_at}}. Rätten att ångra avtalet gällde till och med {{cancellation_deadline}}, så din ånger har inte registrerats.</p><p>Vill du avsluta avtalet, har du frågor eller anser du att du inte har fått information om ångerrätten? Kontakta vår kundtjänst: {{customer_service_contact}}.</p>',
    body_text: 'Hej {{customer_name}}, vi har sett att du försökte ångra avtalet {{contract_name}}, som du tecknade {{signed_at}}. Rätten att ångra avtalet gällde till och med {{cancellation_deadline}}, så din ånger har inte registrerats. Vill du avsluta avtalet, har du frågor eller anser du att du inte har fått information om ångerrätten? Kontakta vår kundtjänst: {{customer_service_contact}}.',
  },
  {
    template_key: 'customer.welcome_active',
    name: 'Välkommen som aktiv kund',
    subject: 'Välkommen som kund hos {{company_name}}',
    body_html: '<p>Hej {{first_name}},</p><p>Välkommen som aktiv kund hos {{company_name}}.</p><p>Ditt kundnummer är {{customer_number}}.</p><p>Du hittar dina uppgifter i kundportalen: {{portal_url}}</p><p>Du kan nå oss på {{support_email}}.</p>',
    body_text: 'Hej {{first_name}}, välkommen som aktiv kund hos {{company_name}}. Ditt kundnummer är {{customer_number}}. Kundportal: {{portal_url}}.',
  },
  // QB23: information inför bindningstidens slut, påminnelse och bekräftelse (12 kap. 11 och 15 §§).
  ...CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES,
  ...CREDIT_NOTE_DEFAULT_EMAIL_TEMPLATES,
]

/** AVT-021: the three deliveries of a signed contract, in sending order. */
export const SIGNED_CONTRACT_DELIVERY_TEMPLATE_KEYS = {
  summary: 'contract.summary_sent',
  package: 'contract.package_sent',
  confirmation: 'contract.confirmation_sent',
} as const

/**
 * AVT-021: the confirmation carries no file; this fills its {{agreement_pdf_note}}
 * so a saved company template that uses the note still reads correctly.
 */
export const SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE =
  'Det fullständiga avtalet med villkor finns som PDF i ett separat mejl med rubriken "Ditt avtal och dina villkor". Spara det mejlet.'

/**
 * Owner decision 2026-12-20: the summary, package and confirmation mails always
 * name the consent to quarter-hour pricing (risk information version and time).
 * Every default template of the three deliveries uses {{legal_versions_summary}},
 * so the consent is added to that value: a saved company template that kept the
 * variable shows it without its text being changed. No trailing period; the
 * templates add their own.
 */
export function legalVersionsSummaryWithPriceConsent(
  summary: string | null | undefined,
  consent: QuarterHourPriceConsentDocument | null | undefined,
): string {
  const consentText = quarterHourPriceConsentSummary(consent)
  return [summary?.trim() || null, consentText].filter(Boolean).join('. ')
}

const DEFAULT_BY_KEY = new Map(DEFAULT_EMAIL_TEMPLATES.map((template) => [template.template_key, template]))

export async function getCompanyEmailTemplates(companyId: string): Promise<CompanyEmailTemplate[]> {
  const { data, error } = await supabaseService
    .from('company_email_templates')
    .select('*')
    .eq('company_id', companyId)
    .order('template_key', { ascending: true })

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return []
    throw error
  }

  return (data ?? []) as CompanyEmailTemplate[]
}

export async function getCompanyEmailTemplate(companyId: string, templateKey: string, language = 'sv') {
  const { data, error } = await supabaseService
    .from('company_email_templates')
    .select('*')
    .eq('company_id', companyId)
    .eq('template_key', templateKey)
    .eq('language', language)
    .eq('is_active', true)
    .maybeSingle()

  if (error && !['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) throw error
  if (data) return data as CompanyEmailTemplate

  const fallback = DEFAULT_BY_KEY.get(templateKey)
  if (!fallback) return null

  return {
    id: `system-default:${templateKey}:${language}`,
    company_id: companyId,
    template_key: fallback.template_key,
    name: fallback.name,
    subject: fallback.subject,
    body_html: fallback.body_html,
    body_text: fallback.body_text,
    language,
    is_active: true,
    created_at: 'system-default',
    updated_at: 'system-default',
  } as CompanyEmailTemplate
}

export async function upsertCompanyEmailTemplate(companyId: string, templateKey: string, input: TemplateInput) {
  const fallback = DEFAULT_BY_KEY.get(templateKey)
  if (!fallback) throw new Error('Okänd e-postmall.')

  const payload = {
    company_id: companyId,
    template_key: templateKey,
    name: input.name?.trim() || fallback.name,
    subject: input.subject?.trim() || fallback.subject,
    body_html: input.bodyHtml?.trim() || fallback.body_html,
    body_text: input.bodyText?.trim() || fallback.body_text,
    language: input.language?.trim() || 'sv',
    is_active: input.isActive ?? true,
    updated_at: new Date().toISOString(),
  }

  validateEmailTemplateVariableContract({
    template_key: payload.template_key,
    subject: payload.subject,
    body_html: payload.body_html,
    body_text: payload.body_text,
  }, templateKey)

  const { data, error } = await supabaseService
    .from('company_email_templates')
    .upsert(payload, { onConflict: 'company_id,template_key,language' })
    .select('*')
    .single()

  if (error) throw error
  return data as CompanyEmailTemplate
}

export async function seedDefaultEmailTemplates(companyId: string): Promise<EmailTemplateRepairReport> {
  const { data: existingRows, error: existingError } = await supabaseService
    .from('company_email_templates')
    .select('id,company_id,template_key,name,subject,body_html,body_text,language,is_active,created_at,updated_at')
    .eq('company_id', companyId)
    .eq('language', 'sv')

  if (existingError && !['42P01', '42703', 'PGRST205'].includes(existingError.code ?? '')) throw existingError

  const existing = (existingRows ?? []) as CompanyEmailTemplate[]
  const existingKeys = new Set(existing.map((row) => row.template_key))
  const now = new Date().toISOString()
  const missingRows = DEFAULT_EMAIL_TEMPLATES
    .filter((fallback) => !existingKeys.has(fallback.template_key))
    .map((fallback) => ({
      company_id: companyId,
      template_key: fallback.template_key,
      name: fallback.name,
      subject: fallback.subject,
      body_html: fallback.body_html,
      body_text: fallback.body_text,
      language: 'sv',
      is_active: true,
      updated_at: now,
    }))

  for (const template of missingRows) {
    validateEmailTemplateVariableContract(template, template.template_key)
  }

  if (missingRows.length > 0) {
    const { error } = await supabaseService
      .from('company_email_templates')
      .insert(missingRows)
    if (error && error.code !== '23505') throw error
  }

  return {
    checked: DEFAULT_EMAIL_TEMPLATES.length,
    created: missingRows.length,
    repaired: 0,
    preserved: DEFAULT_EMAIL_TEMPLATES.length - missingRows.length,
  }
}

export async function resetEmailTemplateToDefault(companyId: string, templateKey: string) {
  const fallback = DEFAULT_BY_KEY.get(templateKey)
  if (!fallback) throw new Error('Okänd e-postmall.')

  return upsertCompanyEmailTemplate(companyId, templateKey, {
    name: fallback.name,
    subject: fallback.subject,
    bodyHtml: fallback.body_html,
    bodyText: fallback.body_text,
    language: 'sv',
    isActive: true,
  })
}
