import { adminProblem } from '@/lib/admin/adminProblem'
export const LAST_RESORT_PATH = '/admin/ediel/last-resort'

export const BASIS_SOURCES: Record<string, string> = {
  ediel: 'Ediel-meddelande', email: 'E-post', letter: 'Brev', phone: 'Telefon', portal: 'Mina sidor eller webb', other: 'Annan källa',
}

export const CREDIT_CONDITIONS = {
  none: 'Inget krav på säkerhet eller förskott',
  security: 'Säkerhet',
  advance: 'Förskott',
}

const ERRORS: Record<string, string> = {
  last_resort_role_too_early: 'Rollen kan gälla tidigast 1 juli 2027.',
  last_resort_role_invalid: 'Kontrollera nätföretag, nätområdes-id, giltighet, beslut och källa.',
  last_resort_role_publication: 'Välj ett granskat offentliggörande som gäller för bolaget och området under perioden.',
  last_resort_role_brp: 'Kontrollera att det finns en godkänd balansansvarig i varje nätområde.',
  last_resort_role_mandate: 'Kontrollera att ombudets uppdrag omfattar sistahandsleverans och ange en referens till avtalet.',
  last_resort_role_overlap: 'Det finns redan ett beslut för samma nätområde under den här perioden.',
  last_resort_role_confirmation: 'Bekräfta bolagets uppgift om att det aldrig har levererat i området.',
  last_resort_role_channel: 'Välj hur anmälan tas emot. För elektronisk anmälan behöver du bekräfta överenskommelsen med nätföretaget.',
  last_resort_notice_source: 'Välj Ediel, e-post, brev eller portal för nätföretagets skriftliga anmälan.',
  last_resort_notice_invalid: 'Kontrollera nätföretagets anmälan, anläggningen och meddelandetypen. Meddelandet måste gälla sistahandsleverans. För produktion krävs meddelandet om produktion.',
  last_resort_notice_day: 'Kontrollera anmälningsdagen mot meddelandets datum i fält 205.',
  last_resort_date_decision: 'Meddelandets datum och startdagen skiljer sig. Kontrollera fält 205 och 210 och motivera ditt val av dag.',
  last_resort_role_inactive: 'Kontrollera bolagets roll i området på anmälningsdagen eller dagen för kundens begäran. En senare avstängning påverkar inte ett pågående övertagande.',
  last_resort_brp_reference: 'Ange referensen till meddelandet till den balansansvariga.',
  last_resort_credit_condition_invalid: 'Kontrollera betalningsvillkoret. En negativ kreditprövning får aldrig leda till avslag.',
  last_resort_offers_invalid: 'Kontrollera att kunden har fått välja bland alla avtal som bolaget marknadsförde på valdagen. Registrera valet på nytt.',
  last_resort_contract_offer_mismatch: 'Det tecknade avtalet måste motsvara kundens registrerade val.',
  last_resort_grid_agreement_required: 'Ange en referens till nätavtalet för uttagspunkten.',
  last_resort_basis_invalid: 'Ange hur begäran eller anmälan kom in och en referens till originalet.',
  last_resort_case_closed: 'Ärendet är avslutat och kan inte ändras.',
  last_resort_case_not_found: 'Ärendet hittades inte i valt bolag.',
  last_resort_choice_day_invalid: 'Valet kan inte vara gjort före händelsedagen eller i framtiden.',
  last_resort_choice_invalid: 'Ange avtal, dag och referens för användarens val.',
  last_resort_choice_not_marketed: 'Avtalet ingick inte i det marknadsförda utbudet den dagen.',
  last_resort_choice_not_open: 'Ärendets utfall tillåter inget avtalsval nu.',
  last_resort_close_not_allowed: 'Ärendet kan inte avslutas så. Kontrollera utfallet och att alla steg är registrerade.',
  last_resort_company_not_operational: 'Bolaget är pausat eller avslutat. Ärendet kan inte ändras.',
  last_resort_contract_deadline_invalid: 'Ange en sista dag för nytt avtal som ligger efter dagen då användaren informerades.',
  last_resort_contract_missing: 'Välj det undertecknade avtalet för anläggningen.',
  last_resort_contract_not_in_case: 'Avtalet hör inte till ärendets kund och anläggning.',
  last_resort_customer_missing: 'Anläggningen saknar kund. Koppla kunden till anläggningen först.',
  last_resort_day_in_future: 'Händelsedagen har inte inträffat ännu. Registrera ärendet när begäran eller anmälan har kommit in.',
  last_resort_day_invalid: 'Ange ett giltigt datum för händelsen.',
  last_resort_direction_unknown: 'Anläggningen saknar uppgift om förbrukning eller produktion. Komplettera anläggningen först.',
  last_resort_due_in_past: 'Den interna måldagen har passerat. Välj i dag eller senare.',
  last_resort_due_invalid: 'Ange en intern måldag.',
  last_resort_environment_unknown: 'Bolagets miljö är okänd eller har ändrats. Kontakta plattformsadministratören.',
  last_resort_forbidden: 'Du saknar behörighet att hantera sistahandsleverans i valt bolag.',
  last_resort_forecast_invalid: 'Ange årsprognosen i kWh utan tusentalsavgränsare, med källa och referens. Lämna alla tre fälten tomma om prognosen är okänd.',
  last_resort_grid_owner_not_in_company: 'Nätägaren finns inte i valt bolag.',
  last_resort_information_invalid: 'Uppgifterna om lämnad information är inte fullständiga.',
  last_resort_kind_invalid: 'Välj om ärendet gäller en begäran eller en anmälan.',
  last_resort_message_not_in_company: 'Ediel-meddelandet hittades inte bland bolagets mottagna meddelanden.',
  last_resort_note_required: 'Skriv en anteckning, högst 1 000 tecken.',
  last_resort_notifier_missing: 'Välj den systemansvariga som gjorde anmälan.',
  last_resort_point_not_found: 'Ingen entydig anläggning med det numret finns i valt bolag.',
  last_resort_point_not_in_company: 'Anläggningen tillhör inte valt bolag.',
  last_resort_request_requires_consumption: 'En begäran enligt 12 kap. 4 § gäller en uttagspunkt. Anläggningen matar in el.',
  last_resort_responsible_invalid: 'Ansvarig person måste vara aktiv i bolaget och få handlägga leverantörsbyten.',
  last_resort_revision_conflict: 'Ärendet har ändrats sedan sidan öppnades. Kontrollera uppgifterna och försök igen.',
  last_resort_separate_reviewer_required: 'En annan person än den som registrerade uppgiften måste granska eller återta den.',
  last_resort_source_invalid: 'Kontrollera områdesuppgiften. Alla obligatoriska fält måste vara ifyllda och datumen giltiga.',
  last_resort_source_not_found: 'Områdesuppgiften hittades inte i valt bolag.',
  last_resort_source_withdrawn: 'Områdesuppgiften är redan återtagen.',
  last_resort_sources_changed: 'Områdesuppgifterna har ändrats. Pröva ärendet på nytt.',
  last_resort_step_day_invalid: 'Dagen kan inte ligga före händelsedagen, före föregående steg eller i framtiden.',
  last_resort_step_invalid: 'Steget kan inte registreras i ärendets nuvarande läge.',
  last_resort_step_recorded: 'Steget är redan registrerat.',
  last_resort_terms_fixed_price: 'Priset per kilowattimme får inte vara bestämt för en viss tidsperiod (11 kap. 30 §).',
  last_resort_terms_missing: 'Ange vilket avtal ur utbudet villkoren svarar mot och uppsägningstiden i dagar.',
  last_resort_terms_not_marketed: 'Villkoren måste svara mot ett avtal i det marknadsförda utbudet den dag användaren informerades (11 kap. 30 §).',
  last_resort_terms_notice_mismatch: 'Uppsägningstiden måste stämma med tiden i det valda erbjudandet.',
  last_resort_terms_notice_too_long: 'Uppsägningstiden får inte vara längre än 14 dagar (11 kap. 30 §).',
}

const MESSAGES: Record<string, string> = {
  created: 'Ärendet är registrerat och prövat.',
  existing: 'Händelsen var redan registrerad. Du ser det befintliga ärendet.',
  reviewed: 'Ärendet är prövat på nytt.',
  choice: 'Valet är registrerat.',
  step: 'Steget är registrerat.',
  closed: 'Ärendet är avslutat.',
  role_saved: 'Beslutet om sistahandsleverans är sparat.',
  source_created: 'Uppgiften är registrerad. En annan person behöver granska den.',
  source_existing: 'Uppgiften fanns redan.',
  source_reviewed: 'Uppgiften är sparad och berörda ärenden är prövade på nytt.',
  source_reviewed_partly: 'Uppgiften är sparad, men minst ett berört ärende kunde inte prövas på nytt. Öppna ärendet och pröva det igen.',
}

export function readFeedback(params: { ok?: string | string[]; error?: string | string[] }): { kind: 'ok' | 'error'; text: string } | null {
  if (typeof params.error === 'string') return { kind: 'error', text: adminProblem('GX-EDIEL-D95', ERRORS[params.error] ?? 'Åtgärden kunde inte genomföras.', 'verify') }
  if (typeof params.ok === 'string' && MESSAGES[params.ok]) return { kind: 'ok', text: MESSAGES[params.ok] }
  return null
}
