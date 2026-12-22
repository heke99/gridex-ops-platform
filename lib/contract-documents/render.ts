/**
 * Renders a template version with field values into a frozen, JSON-serialisable
 * RenderedContractDocument: every field resolved to its display string,
 * conditions evaluated, checkboxes listed, the template version id and
 * body_sha256 kept, and a canonical-JSON sha256 of the whole document.
 *
 * Deterministic: the same input gives the same document and hash. Every
 * condition is derived from the values (registry.ts); a field without a value
 * is refused, so no placeholder ever reaches a customer.
 */
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import {
  contractFieldRequiredIn,
  CONTRACT_DOCUMENT_FIELDS,
  ContractFieldValueError,
  contractDocumentField,
  formatSwedishDateTime,
  hasContractFieldValue,
  normaliseVatRatePercent,
  resolveContractFields,
  type ContractDocumentValues,
  type ResolvedContractField,
} from './fields'
import type { ContractTemplateIssue, TemplateBlock, TemplateInline, TemplateTableRowItem } from './format'
import {
  contractDocumentCheckbox,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
  type ContractDocumentCheckboxEvidence,
  type ContractDocumentConditionKey,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from './registry'
import { sha256Hex, validateContractTemplate } from './validate'

export const RENDERED_CONTRACT_DOCUMENT_SCHEMA = 'gridex_contract_document_v1'

export type RenderedInline = {
  text: string
  bold: boolean
  /** The field this text came from. */
  field?: string
  /** A personnummer with the last four digits hidden (identity fields). */
  masked?: string
  /** A signering.* field: filled from the signing evidence when the document is shown. */
  signing?: string
}

export type RenderedContractBlock =
  | { type: 'heading'; level: 1 | 2 | 3; content: RenderedInline[] }
  | { type: 'paragraph'; lines: RenderedInline[][] }
  | { type: 'list'; items: RenderedInline[][] }
  | { type: 'table'; header: [RenderedInline[], RenderedInline[]] | null; rows: [RenderedInline[], RenderedInline[]][] }
  | { type: 'checkbox'; key: string; required: boolean; evidence: ContractDocumentCheckboxEvidence; content: RenderedInline[] }
  | { type: 'signature'; role: 'kund' }
  | { type: 'signature'; role: 'bolag'; companyName: string; issuedAtText: string }

export type RenderedContractCheckbox = {
  key: string
  /** The checkbox text as plain text. */
  text: string
  required: boolean
  evidence: ContractDocumentCheckboxEvidence
}

export type RenderedContractDocument = {
  schema: typeof RENDERED_CONTRACT_DOCUMENT_SCHEMA
  templateVersionId: string
  bodySha256: string
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  title: string
  contractNumber: string
  companyName: string
  customerName: string
  issuedAt: string
  issuedAtText: string
  conditions: Record<ContractDocumentConditionKey, boolean>
  blocks: RenderedContractBlock[]
  checkboxes: RenderedContractCheckbox[]
  /** sha256 of the canonical JSON of every other property. */
  documentSha256: string
}

export type ContractTemplateVersionInput = {
  versionId: string
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  sourceText: string
  bodySha256: string
}

export type RenderContractDocumentInput = {
  template: ContractTemplateVersionInput
  values: ContractDocumentValues
  /** When the document is issued (frozen); an ISO instant. Shown in Stockholm time. */
  issuedAt: string
}

export class ContractDocumentRenderError extends Error {
  readonly code = 'contract_document_render_refused'
  constructor(readonly issues: readonly ContractTemplateIssue[]) {
    super(`Avtalsdokumentet kan inte skapas: ${issues.map((issue) => issue.message).join(' ')}`)
    this.name = 'ContractDocumentRenderError'
  }
}

/** Canonical JSON: object keys sorted, no whitespace, undefined dropped. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Talet kan inte skrivas som JSON.')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const item of Object.values(value as Record<string, unknown>)) deepFreeze(item)
  }
  return value
}

/** Recomputes documentSha256; false when the document was changed after rendering. */
export function verifyRenderedContractDocument(doc: RenderedContractDocument): boolean {
  const { documentSha256, ...rest } = doc
  return sha256Hex(canonicalJson(rest)) === documentSha256
}

export function plainText(content: readonly RenderedInline[]): string {
  return content.map((node) => node.text).join('')
}

function issue(code: string, message: string, key?: string): ContractTemplateIssue {
  return key ? { code, message, key } : { code, message }
}

function deriveConditions(
  values: ContractDocumentValues,
  customerKind: ContractDocumentCustomerKind,
  today: Date,
  issues: ContractTemplateIssue[],
): Record<ContractDocumentConditionKey, boolean> {
  const has = (key: string) => hasContractFieldValue(values, key)
  const business = customerKind === 'business'
  let soleTrader = false
  if (business && has('kund.orgnr')) {
    const identity = normalizeSwedishIdentityNumber(String(values.kund.orgnr), 'organization', today)
    if (!identity || !identity.checksumValid) issues.push(issue('ogiltigt_varde', 'Kundens organisationsnummer är inte giltigt.', 'kund.orgnr'))
    else soleTrader = identity.kind !== 'organization_number'
  }
  const timeLimited = has('avtal.bindning_manader')
  const conditions: Record<ContractDocumentConditionKey, boolean> = {
    tidsbestamt: timeLimited,
    tillsvidare: !timeLimited,
    loper_vidare: !timeLimited || values.avtal.upphor_vid_slut === false,
    upphor_vid_slutdatum: timeLimited && values.avtal.upphor_vid_slut === true,
    kampanj: has('pris.kampanj'),
    angerratt: !business || soleTrader,
    enskild_firma: business && soleTrader,
    faktura_avvikande: has('kund.fakturaadress'),
    foretag: business,
    privat: !business,
    kund_telefon: has('kund.telefon'),
    foretradare_personnummer: business && has('kund.foretradare_personnummer'),
    arsforbrukning: has('anlaggning.arsforbrukning'),
  }
  return conditions
}

function consistencyIssues(
  values: ContractDocumentValues,
  productKey: ContractDocumentProductKey,
  conditions: Record<ContractDocumentConditionKey, boolean>,
): ContractTemplateIssue[] {
  const has = (key: string) => hasContractFieldValue(values, key)
  const issues: ContractTemplateIssue[] = []
  // The end date is counted from the delivery start: while the start is unknown both print
  // their fallback text. With a known start the end date must be given.
  const endUnknownWithStart = conditions.tidsbestamt && !has('avtal.slutdatum') && !has('avtal.leveransstart')
  if (has('avtal.slutdatum') !== conditions.tidsbestamt && !endUnknownWithStart) {
    issues.push(issue('avtalstid_ofullstandig',
      'Ett tidsbestämt avtal behöver både avtalstid i månader och slutdatum; ett avtal som gäller tills vidare har inget av dem.',
      'avtal.slutdatum'))
  }
  if (productKey === 'fastpris' && !conditions.tidsbestamt) {
    issues.push(issue('fastpris_kraver_avtalstid', 'Ett fastprisavtal måste ha en bindningstid och ett slutdatum för den.', 'avtal.bindning_manader'))
  }
  if (has('pris.kampanjperiod') && !conditions.kampanj) {
    issues.push(issue('kampanj_ofullstandig', 'En kampanjperiod kräver att kampanjen eller rabatten är angiven.', 'pris.kampanj'))
  }
  return issues
}

const OUTDATED_TEMPLATE_CODES: ReadonlySet<string> = new Set(['lagavsnitt_saknas', 'villkor_utgatt'])
const REQUIRED_COMPANY_CONTACT_FIELDS: ReadonlySet<string> = new Set(['bolag.telefon', 'bolag.webb'])

/**
 * A template published before the law's contents were checked fails on many lines at once. Whoever
 * sends the contract cannot edit the template, so they get one message about who does what and where.
 * The editor lists every line.
 */
function outdatedTemplateIssues(errors: readonly ContractTemplateIssue[]): ContractTemplateIssue[] {
  const outdated = (item: ContractTemplateIssue) => OUTDATED_TEMPLATE_CODES.has(item.code)
    || (item.code === 'obligatoriskt_falt_saknas' && REQUIRED_COMPANY_CONTACT_FIELDS.has(item.key ?? ''))
  const rest = errors.filter((item) => !outdated(item))
  if (rest.length === errors.length) return rest
  return [issue('mallen_behover_uppdateras',
    'Bolagets publicerade avtalsmall saknar uppgifter som lagen kräver. Bolagets ägare behöver öppna mallen under '
    + 'Bolagsinställningar, Avtalsmallar, uppdatera den från startmallen och publicera den på nytt. Där visas vad som saknas.'), ...rest]
}

/** Walks the template with the conditions applied; collects the fields to resolve. */
function activeFieldKeys(blocks: TemplateBlock[], conditions: Record<string, boolean>): Set<string> {
  const keys = new Set<string>()
  const inline = (content: TemplateInline[]) => {
    for (const node of content) if (node.type === 'field') keys.add(node.key)
  }
  const rows = (items: TemplateTableRowItem[]) => {
    for (const item of items) {
      if (item.type === 'row') item.cells.forEach(inline)
      else if (conditions[item.condition]) rows(item.rows)
    }
  }
  const walk = (list: TemplateBlock[]) => {
    for (const block of list) {
      if (block.type === 'heading' || block.type === 'checkbox') inline(block.content)
      else if (block.type === 'paragraph') block.lines.forEach(inline)
      else if (block.type === 'list') block.items.forEach((item) => inline(item.content))
      else if (block.type === 'table') {
        block.header?.forEach(inline)
        rows(block.rows)
      } else if (block.type === 'signature' && block.role === 'bolag') keys.add('bolag.namn')
      else if (block.type === 'conditional' && conditions[block.condition]) walk(block.children)
    }
  }
  walk(blocks)
  return keys
}

/** "Elhandelsavtal – Kvartspris" or "Elhandelsavtal för företag – Kvartspris". */
export function contractDocumentTitle(productKey: ContractDocumentProductKey, customerKind: ContractDocumentCustomerKind): string {
  const kind = customerKind === 'business' ? ' för företag' : ''
  return `Elhandelsavtal${kind} – ${CONTRACT_DOCUMENT_PRODUCT_LABELS[productKey]}`
}

export function renderContractDocument(input: RenderContractDocumentInput): RenderedContractDocument {
  const { template, values } = input
  const issues: ContractTemplateIssue[] = []
  if (sha256Hex(template.sourceText) !== template.bodySha256) {
    throw new ContractDocumentRenderError([issue('mallhash_stammer_inte', 'Mallens text stämmer inte med dess kontrollsumma (body_sha256).')])
  }
  const validation = validateContractTemplate(template)
  if (!validation.ok || !validation.template) throw new ContractDocumentRenderError(outdatedTemplateIssues(validation.errors))
  const parsed = validation.template

  const issuedAt = new Date(input.issuedAt)
  if (typeof input.issuedAt !== 'string' || Number.isNaN(issuedAt.getTime())) {
    throw new ContractDocumentRenderError([issue('ogiltig_tidpunkt', 'Utfärdandetiden (issuedAt) är ingen giltig tidpunkt.')])
  }
  const contractNumber = typeof values.avtal?.nummer === 'string' ? values.avtal.nummer.trim() : ''
  if (!contractNumber || /[\u0000-\u001f\u007f]/.test(contractNumber)) {
    issues.push(issue('falt_saknar_varde', 'Avtalsnumret (avtal.nummer) saknas.', 'avtal.nummer'))
  }
  let vatRatePercent
  try {
    vatRatePercent = normaliseVatRatePercent(values.vatRatePercent)
  } catch (error) {
    issues.push(issue('ogiltig_momssats', (error as Error).message, 'vatRatePercent'))
  }
  const conditions = deriveConditions(values, template.customerKind, issuedAt, issues)
  issues.push(...consistencyIssues(values, template.productKey, conditions))
  // A term or a campaign the template cannot show would silently drop agreed terms from the contract.
  const templateConditions = new Set(parsed.conditionKeys)
  if (conditions.tidsbestamt && !templateConditions.has('tidsbestamt')) {
    issues.push(issue('mallen_saknar_avtalstid',
      'Avtalet har en avtalstid, men mallen saknar ett {{#om tidsbestamt}}-avsnitt som visar den.', 'avtal.bindning_manader'))
  }
  // The text about what follows the term must be the contract's own: never guessed, never the wrong one.
  if (conditions.tidsbestamt && typeof values.avtal.upphor_vid_slut !== 'boolean' &&
    (templateConditions.has('loper_vidare') || templateConditions.has('upphor_vid_slutdatum'))) {
    issues.push(issue('avtalsslut_okant', 'Det är inte angivet om avtalet upphör vid slutdatumet eller löper vidare.', 'avtal.slutdatum'))
  }
  if (conditions.upphor_vid_slutdatum && !templateConditions.has('upphor_vid_slutdatum') &&
    contractFieldRequiredIn(CONTRACT_DOCUMENT_FIELDS['avtal.bindning_manader'], template.productKey, template.customerKind)) {
    issues.push(issue('mallen_saknar_avtalsslut',
      'Avtalet upphör vid bindningstidens slut, men mallen saknar ett {{#om upphor_vid_slutdatum}}-avsnitt som säger det.', 'avtal.slutdatum'))
  }
  if (conditions.kampanj && !templateConditions.has('kampanj')) {
    issues.push(issue('mallen_saknar_kampanj',
      'Avtalet har en kampanj eller rabatt, men mallen saknar ett {{#om kampanj}}-avsnitt som visar den.', 'pris.kampanj'))
  }

  const keys = activeFieldKeys(parsed.blocks, conditions)
  keys.add('bolag.namn')
  keys.add('kund.namn')
  let resolved = new Map<string, ResolvedContractField>()
  if (vatRatePercent) {
    try {
      resolved = resolveContractFields([...keys].sort(), values, {
        productKey: template.productKey,
        customerKind: template.customerKind,
        vatRatePercent,
        identityToday: issuedAt,
      })
    } catch (error) {
      if (error instanceof ContractFieldValueError) issues.push(...error.issues)
      else throw error
    }
  }
  if (issues.length) throw new ContractDocumentRenderError(issues)

  const issuedAtText = formatSwedishDateTime(issuedAt)
  const inline = (content: TemplateInline[]): RenderedInline[] => content.map((node) => {
    if (node.type === 'text') return { text: node.text, bold: node.bold }
    if (contractDocumentField(node.key)?.signing) return { text: '', bold: node.bold, field: node.key, signing: node.key }
    const value = resolved.get(node.key)!
    return value.masked
      ? { text: value.text, bold: node.bold, field: node.key, masked: value.masked }
      : { text: value.text, bold: node.bold, field: node.key }
  })
  const blocks: RenderedContractBlock[] = []
  const checkboxes: RenderedContractCheckbox[] = []
  const rows = (items: TemplateTableRowItem[], out: [RenderedInline[], RenderedInline[]][]) => {
    for (const item of items) {
      if (item.type === 'row') out.push([inline(item.cells[0]), inline(item.cells[1])])
      else if (conditions[item.condition as ContractDocumentConditionKey]) rows(item.rows, out)
    }
  }
  const walk = (list: TemplateBlock[]) => {
    for (const block of list) {
      switch (block.type) {
        case 'heading':
          blocks.push({ type: 'heading', level: block.level, content: inline(block.content) })
          break
        case 'paragraph':
          blocks.push({ type: 'paragraph', lines: block.lines.map(inline) })
          break
        case 'list':
          blocks.push({ type: 'list', items: block.items.map((item) => inline(item.content)) })
          break
        case 'table': {
          const out: [RenderedInline[], RenderedInline[]][] = []
          rows(block.rows, out)
          const header = block.header ? [inline(block.header[0]), inline(block.header[1])] as [RenderedInline[], RenderedInline[]] : null
          if (out.length || header) blocks.push({ type: 'table', header, rows: out })
          break
        }
        case 'checkbox': {
          const definition = contractDocumentCheckbox(block.key)!
          const content = inline(block.content)
          blocks.push({ type: 'checkbox', key: block.key, required: definition.required, evidence: definition.evidence, content })
          checkboxes.push({ key: block.key, text: plainText(content), required: definition.required, evidence: definition.evidence })
          break
        }
        case 'legal_section':
          // Marks where the law's contents are (validate.ts); never shown to the customer.
          break
        case 'signature':
          blocks.push(block.role === 'bolag'
            ? { type: 'signature', role: 'bolag', companyName: resolved.get('bolag.namn')!.text, issuedAtText }
            : { type: 'signature', role: 'kund' })
          break
        case 'conditional':
          if (conditions[block.condition as ContractDocumentConditionKey]) walk(block.children)
          break
      }
    }
  }
  walk(parsed.blocks)

  const body: Omit<RenderedContractDocument, 'documentSha256'> = {
    schema: RENDERED_CONTRACT_DOCUMENT_SCHEMA,
    templateVersionId: template.versionId,
    bodySha256: template.bodySha256,
    productKey: template.productKey,
    customerKind: template.customerKind,
    title: contractDocumentTitle(template.productKey, template.customerKind),
    contractNumber,
    companyName: resolved.get('bolag.namn')!.text,
    customerName: resolved.get('kund.namn')!.text,
    issuedAt: issuedAt.toISOString(),
    issuedAtText,
    conditions,
    blocks,
    checkboxes,
  }
  return deepFreeze({ ...body, documentSha256: sha256Hex(canonicalJson(body)) })
}
