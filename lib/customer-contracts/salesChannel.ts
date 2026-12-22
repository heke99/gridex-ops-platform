import { stockholmDateForInstant, stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'

/**
 * How a contract was sold and what the law asks for in each case (lag 2005:59, 2 kap. 2, 2 a, 3 a, 5
 * and 12 §§). Pure module: the form, the server actions and the texts use the same rules. The
 * database checks everything again (20261224930000_contract_sales_channel_registration.sql).
 */

export const SALES_CHANNELS = ['telephone_company_initiative', 'off_premises', 'distance_customer_initiative', 'company_premises'] as const
export type SalesChannel = (typeof SALES_CHANNELS)[number]
export type SalesChannelMethod = 'signing_link' | 'uploaded_agreement' | 'recorded_afterwards'
/** consumer: all rules. sole_trader: withdrawal right only (owner decision 2026-12-19). business: channel only. */
export type SalesChannelCustomerKind = 'consumer' | 'sole_trader' | 'business'

/** What the API caller states, and the legal channel it belongs to. */
export const API_ORDER_SOURCES = {
  web: 'distance_customer_initiative',
  telephone_customer_initiative: 'distance_customer_initiative',
  telephone_company_initiative: 'telephone_company_initiative',
  off_premises: 'off_premises',
  business_premises: 'company_premises',
} as const satisfies Record<string, SalesChannel>
export type ApiOrderSource = keyof typeof API_ORDER_SOURCES

export const SALES_CHANNEL_LABELS: Record<SalesChannel, string> = {
  telephone_company_initiative: 'Telefon, bolaget ringde upp kunden',
  off_premises: 'Hemma hos kunden eller på annan plats utanför bolagets lokal',
  distance_customer_initiative: 'På distans, kunden tog själv kontakt',
  company_premises: 'I bolagets lokal',
}
export const SALES_CHANNEL_HEADING = 'Hur såldes avtalet?'
export const SALES_CHANNEL_MISSING_TEXT = 'Uppgift om hur avtalet såldes saknas.'

export const OFFER_SENT_METHODS = ['email', 'letter', 'sms', 'handed_over'] as const
export type OfferSentMethod = (typeof OFFER_SENT_METHODS)[number]
export const OFFER_SENT_METHOD_LABELS: Record<OfferSentMethod, string> = {
  email: 'E-post', letter: 'Brev', sms: 'Sms', handed_over: 'Överlämnat på papper',
}

export type SalesChannelRegistration = {
  sales_channel: SalesChannel
  call_at: string | null
  offer_sent_at: string | null
  offer_sent_method: OfferSentMethod | null
  invalidity_notice_confirmed: boolean
  information_form: 'paper' | 'digital_consent' | null
  withdrawal_information_confirmed: boolean
  customer_signed_on: string | null
  customer_signed_at: string | null
}

export const SALES_CHANNEL_FIELDS = ['sales_channel', 'sales_call_at', 'sales_offer_sent_at', 'sales_offer_sent_method',
  'sales_invalidity_notice', 'sales_signed_time', 'sales_information_form', 'sales_withdrawal_information'] as const
export type SalesChannelField = (typeof SALES_CHANNEL_FIELDS)[number]
export type SalesChannelValues = Partial<Record<SalesChannelField, string>>
export const salesChannelFormFrom = (values: SalesChannelValues | null | undefined): SalesChannelForm =>
  ({ get: (name) => values?.[name as SalesChannelField] ?? null })

export const FACILITY_ID_OR_POA_AT_INTAKE_MESSAGE =
  'Ange anläggnings-ID, eller ladda upp kundens signerade fullmakt under Dokument och fullmakt så att uppgiften kan hämtas från nätägaren.'

/** One staff text per refusal; the keys after `sales_channel_` are the database's messages. */
export const SALES_CHANNEL_MESSAGES = {
  required: 'Ange hur avtalet såldes: telefon, hos kunden, på kundens eget initiativ eller i bolagets lokal.',
  call_time_required: 'Ange när bolaget ringde kunden. Vid telefonförsäljning gäller avtalet bara om kunden accepterar skriftligt efter samtalet.',
  offer_required: 'Ange när och hur anbudet skickades skriftligt till kunden. Utan skriftlig bekräftelse av anbudet är ett avtal från telefonförsäljning ogiltigt.',
  invalidity_notice_required: 'Bekräfta att anbudet upplyste kunden om att avtalet är ogiltigt utan skriftligt godkännande efter samtalet. Saknades upplysningen: skicka ett nytt anbud, till exempel signeringslänken.',
  offer_form_not_durable: 'Ett sms räcker inte som skriftlig bekräftelse av anbudet. Kunden ska få hela anbudet i läsbar och varaktig form. Skicka signeringslänken med e-post, eller skicka anbudet som brev och ladda upp det signerade avtalet.',
  offer_document_required: 'Anbudet skickades inte. Vid telefonförsäljning ska mejlet innehålla hela anbudet som PDF. Ladda om sidan och skicka länken igen.',
  offer_document_invalid: 'Anbudet skickades inte. Mejlets PDF-bilagor kunde inte godtas. Ladda om sidan och försök igen, eller skicka anbudet som brev och ladda upp det signerade avtalet.',
  offer_document_failed: 'Anbudet skickades inte, eftersom PDF-filen med hela anbudet inte kunde skapas. Kontrollera avtalets pris och villkor och försök igen, eller skicka anbudet som brev och ladda upp det signerade avtalet.',
  withdrawal_information_incomplete: 'Signeringslänken skickades inte. Avtalets villkor saknar fullständig information om ångerrätten eller ångerblanketten, och kunden ska få dem före signeringen. Publicera standardtexterna Information om ångerrätt och Ångerblankett under bolagets juridiska texter, kontrollera att bolagets namn, adress och e-post är ifyllda, publicera erbjudandet igen och skapa avtalet på nytt.',
  withdrawal_information_own_text: 'Signeringslänken skickades inte. Avtalets ångertext är bolagets egen hela text, men standardtexten måste finnas med. Välj standardtexten, med eller utan tillägg, under Villkor på bolaget, publicera erbjudandet igen och skapa avtalet på nytt.',
  withdrawal_information_outdated: 'Signeringslänken skickades inte. Avtalets villkor har en äldre ångertext än den godkända standardtexten. Publicera erbjudandet igen och skapa avtalet på nytt.',
  withdrawal_information_company_details: 'Signeringslänken skickades inte. Avtalets ångertext saknar bolagets namn, adress eller e-post. Fyll i uppgifterna på bolaget, publicera erbjudandet igen och skapa avtalet på nytt.',
  offer_before_call: 'Anbudet kan inte ha bekräftats före samtalet. Kontrollera tiderna, eller skicka ett nytt anbud till kunden.',
  signed_before_offer: 'Kunden skrev under innan anbudet hade skickats skriftligt efter samtalet. Avtalet är då ogiltigt. Skicka ett nytt anbud, till exempel signeringslänken, som kunden kan godkänna.',
  signed_time_required: 'Kunden skrev under samma dag som anbudet skickades. Ange klockslaget, så att det går att visa att kunden skrev under efteråt.',
  signed_day_required: 'Ange vilken dag kunden skrev under.',
  signed_day_mismatch: 'Signeringsdagen stämmer inte med uppgifterna om hur avtalet såldes. Ladda om sidan och ange uppgifterna igen.',
  time_in_future: 'En tidpunkt ligger i framtiden. Kontrollera datum och klockslag.',
  time_invalid: 'Ange ett giltigt datum och klockslag.',
  information_form_required: 'Ange om kunden fick information och avtalskopia på papper, eller samtyckte till digital form. Vid försäljning hos kunden krävs ett av dem.',
  withdrawal_information_required: 'Bekräfta att kunden fick information om ångerrätten och ångerblanketten innan avtalet skrevs under. Lämna dem annars till kunden först.',
  contract_signed: 'Avtalet är redan signerat. Uppgiften om hur det såldes kan inte ändras här.',
  contract_not_signed: 'Avtalet är inte signerat ännu. Ange säljkanalen när avtalet skickas eller laddas upp.',
  locked: 'Uppgiften om hur avtalet såldes är låst eftersom avtalet är signerat.',
  customer_kind_changed: 'Kundtypen har ändrats sedan säljkanalen angavs. Ange säljkanalen igen.',
  link_outdated: 'Säljkanalen har ändrats sedan signeringslänken skickades. Skicka en ny signeringslänk.',
  acknowledgement_missing: 'Kunden har inte fått upplysningen som krävs för den valda säljkanalen. Skicka en ny signeringslänk.',
  contract_not_found: 'Avtalet hittades inte för den här kunden.',
  failed: 'Uppgiften om hur avtalet såldes kunde inte sparas. Ladda om sidan och försök igen.',
} as const
export type SalesChannelMessageKey = keyof typeof SALES_CHANNEL_MESSAGES

const MESSAGE_FIELDS: Partial<Record<SalesChannelMessageKey, SalesChannelField>> = {
  required: 'sales_channel', call_time_required: 'sales_call_at', offer_required: 'sales_offer_sent_at',
  invalidity_notice_required: 'sales_invalidity_notice', offer_before_call: 'sales_offer_sent_at',
  offer_form_not_durable: 'sales_offer_sent_method',
  signed_before_offer: 'sales_offer_sent_at', signed_time_required: 'sales_signed_time',
  information_form_required: 'sales_information_form', withdrawal_information_required: 'sales_withdrawal_information',
}

export class SalesChannelError extends Error {
  readonly key: SalesChannelMessageKey
  readonly field: SalesChannelField
  constructor(key: SalesChannelMessageKey, field?: SalesChannelField) {
    super(SALES_CHANNEL_MESSAGES[key])
    this.name = 'SalesChannelError'
    this.key = key
    this.field = field ?? MESSAGE_FIELDS[key] ?? 'sales_channel'
  }
}

/** The refusal behind a database message; null when the error is about something else. */
export function salesChannelErrorFrom(error: unknown): SalesChannelError | null {
  if (error instanceof SalesChannelError) return error
  const message = typeof (error as { message?: unknown } | null)?.message === 'string' ? (error as { message: string }).message : ''
  const key = /sales_channel_([a-z_]+)/.exec(message)?.[1]
  if (!key) return null
  return new SalesChannelError(key in SALES_CHANNEL_MESSAGES ? key as SalesChannelMessageKey : 'failed')
}

export function isSalesChannel(value: unknown): value is SalesChannel {
  return (SALES_CHANNELS as readonly unknown[]).includes(value)
}

/** The posted fields: a FormData, or the same names from a stored record. */
export type SalesChannelForm = { get(name: string): unknown }

const text = (form: SalesChannelForm, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

function instant(value: string, field: SalesChannelField): string | null {
  if (!value) return null
  try {
    return stockholmDateTimeInputToUtc(value.slice(0, 16), null)
  } catch {
    throw new SalesChannelError('time_invalid', field)
  }
}

/**
 * Reads and checks the posted fields; throws SalesChannelError with a staff text. `signedOn` is the
 * day the customer signed (uploaded or already signed agreement).
 */
export function parseSalesChannelForm(form: SalesChannelForm, input: {
  method: SalesChannelMethod
  customerKind: SalesChannelCustomerKind
  signedOn?: string | null
  now?: Date
}): SalesChannelRegistration {
  const channel = text(form, 'sales_channel')
  if (!isSalesChannel(channel)) throw new SalesChannelError('required')
  const now = input.now ?? new Date()
  const phone = channel === 'telephone_company_initiative'
  const consumer = input.customerKind === 'consumer'
  const link = input.method === 'signing_link'
  const callAt = phone ? instant(text(form, 'sales_call_at'), 'sales_call_at') : null
  const base: SalesChannelRegistration = {
    sales_channel: channel, call_at: callAt, offer_sent_at: null, offer_sent_method: null, invalidity_notice_confirmed: false,
    information_form: null, withdrawal_information_confirmed: false, customer_signed_on: null, customer_signed_at: null,
  }
  if (callAt && Date.parse(callAt) > now.getTime()) throw new SalesChannelError('time_in_future', 'sales_call_at')
  if (phone && consumer && !callAt) throw new SalesChannelError('call_time_required')
  // The signing link is the written offer and the signature the acceptance.
  if (link) return base

  const signedOn = input.signedOn ?? null
  if (!signedOn) throw new SalesChannelError('signed_day_required')
  base.customer_signed_on = signedOn
  if (phone) {
    const time = text(form, 'sales_signed_time')
    base.customer_signed_at = time ? instant(`${signedOn}T${time}`, 'sales_signed_time') : null
    base.offer_sent_at = instant(text(form, 'sales_offer_sent_at'), 'sales_offer_sent_at')
    const method = text(form, 'sales_offer_sent_method')
    base.offer_sent_method = (OFFER_SENT_METHODS as readonly string[]).includes(method) ? method as OfferSentMethod : null
    base.invalidity_notice_confirmed = text(form, 'sales_invalidity_notice') === 'yes'
    for (const [value, field] of [[base.offer_sent_at, 'sales_offer_sent_at'], [base.customer_signed_at, 'sales_signed_time']] as const) {
      if (value && Date.parse(value) > now.getTime()) throw new SalesChannelError('time_in_future', field)
    }
    if (consumer) {
      if (!base.offer_sent_at) throw new SalesChannelError('offer_required')
      if (!base.offer_sent_method) throw new SalesChannelError('offer_required', 'sales_offer_sent_method')
      if (base.offer_sent_method === 'sms') throw new SalesChannelError('offer_form_not_durable')
      if (!base.invalidity_notice_confirmed) throw new SalesChannelError('invalidity_notice_required')
      if (Date.parse(base.offer_sent_at) < Date.parse(callAt!)) throw new SalesChannelError('offer_before_call')
      const offerDay = stockholmDateForInstant(base.offer_sent_at)
      if (signedOn < offerDay) throw new SalesChannelError('signed_before_offer')
      if (signedOn === offerDay) {
        if (!base.customer_signed_at) throw new SalesChannelError('signed_time_required')
        if (Date.parse(base.customer_signed_at) < Date.parse(base.offer_sent_at)) throw new SalesChannelError('signed_before_offer')
      }
    }
  }
  if (channel === 'off_premises') {
    const form_ = text(form, 'sales_information_form')
    base.information_form = form_ === 'paper' || form_ === 'digital_consent' ? form_ : null
    if (consumer && !base.information_form) throw new SalesChannelError('information_form_required')
  }
  if (channel !== 'company_premises') {
    base.withdrawal_information_confirmed = text(form, 'sales_withdrawal_information') === 'yes'
    if (input.customerKind !== 'business' && !base.withdrawal_information_confirmed) {
      throw new SalesChannelError('withdrawal_information_required')
    }
  }
  return base
}

// ---------------------------------------------------------------------------
// What the customer reads.

/** Bump when a customer text below changes; stored with the signing. */
export const SALES_CHANNEL_NOTICE_VERSION = '2026-12-22.v1'

export type SigningSalesChannel = { sales_channel: SalesChannel; customer_kind: SalesChannelCustomerKind; call_at: string | null }

export const DIGITAL_FORM_CONSENT_TEXT =
  'Jag samtycker till att få informationen om avtalet, ångerinformationen med ångerblanketten och min kopia av avtalet digitalt i stället för på papper.'

/** 2 kap. 3 a §: the confirmation of the offer says when the contract is void. Null when the rule does not apply. */
export function telephoneSalesNotice(input: SigningSalesChannel): { heading: string; lines: string[] } | null {
  if (input.sales_channel !== 'telephone_company_initiative' || input.customer_kind !== 'consumer') return null
  const called = input.call_at
    ? ` den ${new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(input.call_at))}`
    : ''
  return {
    heading: 'Vi ringde upp dig. Avtalet gäller bara om du godkänner det skriftligt',
    lines: [
      `Vi ringde upp dig${called}. Det här är vår skriftliga bekräftelse av anbudet du fick i samtalet.`,
      'Avtalet ingås först när du efter samtalet godkänner anbudet skriftligt. Det gör du genom att signera avtalet via signeringslänken.',
      'Ett avtal som inte har ingåtts på det sättet är ogiltigt, och du är då inte skyldig att betala för några varor eller tjänster.',
      'Vill du inte ha avtalet behöver du inte göra något.',
    ],
  }
}

export function requiresDigitalFormConsent(input: SigningSalesChannel): boolean {
  return input.sales_channel === 'off_premises' && input.customer_kind === 'consumer'
}

/** In the mail only: the offer the notice confirms is attached (lib/customer-contracts/telephoneOffer.ts). */
export const OFFER_ATTACHED_TEXT = 'Hela anbudet, med pris, villkor, information om ångerrätten och ångerblankett, finns i de bifogade PDF-filerna. Spara dem.'

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The invitation mail is the written confirmation of the offer, so the notice stands first in it,
 * whatever the company's own template says.
 */
export function withTelephoneSalesNotice<T extends { html: string; text: string | null | undefined }>(mail: T, channel: SigningSalesChannel | null | undefined): T {
  const notice = channel ? telephoneSalesNotice(channel) : null
  if (!notice) return mail
  const lines = [...notice.lines, OFFER_ATTACHED_TEXT]
  const html = `<div style="border:1px solid #cbd5e1;padding:12px;margin:0 0 16px"><p><strong>${escapeHtml(notice.heading)}</strong></p>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</div>`
  const plain = [notice.heading, ...lines].join('\n\n')
  const body = /<body[^>]*>/i.exec(mail.html)
  return {
    ...mail,
    html: body ? mail.html.replace(body[0], () => `${body[0]}${html}`) : `${html}${mail.html}`,
    ...(mail.text?.trim() ? { text: `${plain}\n\n${mail.text}` } : {}),
  }
}

// ---------------------------------------------------------------------------
// What staff see afterwards.

export type StoredSalesChannel = Pick<SalesChannelRegistration, 'sales_channel' | 'call_at' | 'offer_sent_at' | 'offer_sent_method' | 'information_form' | 'withdrawal_information_confirmed'>
  // api_agreement: the customer accepted on the website or at a partner (20261224991000).
  & { method: SalesChannelMethod | 'api_agreement'; customer_kind: SalesChannelCustomerKind; created_at: string }

const dateTime = (value: string) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(value))

export function salesChannelSummary(row: StoredSalesChannel): string[] {
  return [
    SALES_CHANNEL_LABELS[row.sales_channel],
    row.call_at ? `Samtal: ${dateTime(row.call_at)}` : null,
    row.offer_sent_at ? `Skriftligt anbud: ${dateTime(row.offer_sent_at)}${row.offer_sent_method ? ` (${OFFER_SENT_METHOD_LABELS[row.offer_sent_method].toLowerCase()})` : ''}` : null,
    row.information_form === 'paper' ? 'Information och avtalskopia lämnades på papper' : null,
    row.information_form === 'digital_consent' ? 'Kunden samtyckte till information och avtalskopia i digital form' : null,
    row.withdrawal_information_confirmed ? 'Ångerinformation och ångerblankett lämnades före signering' : null,
  ].filter((line): line is string => Boolean(line))
}
