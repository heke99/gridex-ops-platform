/**
 * Publish-time validation of a company contract template. Structured errors
 * in Swedish with source line numbers. A template is refused when it has
 *
 * - a syntax error (format.ts) or an unknown field, checkbox, condition or
 *   signature block;
 * - a field or checkbox that does not apply to the product or customer kind;
 * - an optional field (or a checkbox bound to a condition) outside its condition;
 * - a unit written after a field that prints its own unit (the notice period);
 * - a missing required field for the product and kind;
 * - no `samtycke.kvartspris` (Kvartspris) or `samtycke.timpris` (Timpris);
 * - no `villkor.accept`, no `[[underskrift:kund]]`;
 * - (private) no `{{#om angerratt}}` withdrawal section with a heading;
 * - (business) no fullmakt checkboxes (owner decision 2);
 * - no marked text (`[[avsnitt:…]]`) for a content the law requires, in some contract that
 *   the template can produce (CONTRACT_DOCUMENT_LEGAL_SECTIONS).
 *
 * A valid template gets a validation hash that the publish RPC recomputes from
 * the stored version, so a publish can only use a validation of exactly that
 * text, product and kind.
 */
import { createHash } from 'node:crypto'
import {
  contractDocumentField,
  contractFieldAppliesTo,
  contractFieldRequiredIn,
  CONTRACT_DOCUMENT_FIELD_KEYS,
} from './fields'
import {
  extractContractTemplateKeys,
  parseContractTemplate,
  type ContractTemplateIssue,
  type ParsedContractTemplate,
  type TemplateBlock,
  type TemplateInline,
  type TemplateTableRowItem,
} from './format'
import {
  contractDocumentCheckbox,
  CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
  CONTRACT_DOCUMENT_REQUIRED_CONSENT,
  CONTRACT_DOCUMENT_RETIRED_CONDITIONS,
  contractDocumentLegalSection,
  contractDocumentLegalSectionsFor,
  isContractDocumentConditionKey,
  isContractDocumentCustomerKind,
  isContractDocumentProductKey,
  isContractDocumentSignatureRole,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from './registry'

/**
 * Names the format of the hash input; the database recomputes the hash with the same tag. Stricter
 * rules do not change it: the publish RPC re-checks the required content itself (20261222910000).
 */
export const CONTRACT_TEMPLATE_VALIDATION_VERSION = 'gridex-contract-document-validation-v1'

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/**
 * The validation hash. Its input is plain text the database can rebuild:
 * version tag, product, kind, body hash, field keys and checkbox keys.
 */
export function contractTemplateValidationSha256(input: {
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  bodySha256: string
  fieldKeys: readonly string[]
  checkboxKeys: readonly string[]
}): string {
  return sha256Hex([
    CONTRACT_TEMPLATE_VALIDATION_VERSION,
    input.productKey,
    input.customerKind,
    input.bodySha256,
    input.fieldKeys.join(','),
    input.checkboxKeys.join(','),
  ].join('\n'))
}

export type ContractTemplateValidation = {
  ok: boolean
  errors: ContractTemplateIssue[]
  template: ParsedContractTemplate | null
  bodySha256: string
  fieldKeys: string[]
  checkboxKeys: string[]
  /** Present only when ok. Passed to the publish RPC. */
  validationSha256: string | null
}

type Occurrence = { kind: 'field' | 'checkbox'; key: string; line: number; conditions: readonly string[]; textAfter?: string }

function collect(blocks: TemplateBlock[]): { occurrences: Occurrence[]; conditionLines: { key: string; line: number }[];
  signatureLines: { role: string; line: number }[]; sectionLines: { key: string; line: number }[]; withdrawalSections: number } {
  const occurrences: Occurrence[] = []
  const conditionLines: { key: string; line: number }[] = []
  const signatureLines: { role: string; line: number }[] = []
  const sectionLines: { key: string; line: number }[] = []
  let withdrawalSections = 0
  const inline = (content: TemplateInline[], line: number, conditions: readonly string[]) => {
    content.forEach((node, index) => {
      if (node.type !== 'field') return
      const next = content.slice(index + 1).map((item) => (item.type === 'text' ? item.text : '\u0000')).join('')
      occurrences.push({ kind: 'field', key: node.key, line, conditions, textAfter: next })
    })
  }
  const rows = (items: TemplateTableRowItem[], conditions: readonly string[]) => {
    for (const item of items) {
      if (item.type === 'row') item.cells.forEach((cell) => inline(cell, item.line, conditions))
      else {
        conditionLines.push({ key: item.condition, line: item.line })
        rows(item.rows, [...conditions, item.condition])
      }
    }
  }
  const walk = (list: TemplateBlock[], conditions: readonly string[]) => {
    for (const block of list) {
      switch (block.type) {
        case 'heading':
          inline(block.content, block.line, conditions)
          break
        case 'paragraph':
          block.lines.forEach((content, index) => inline(content, block.line + index, conditions))
          break
        case 'list':
          block.items.forEach((item) => inline(item.content, item.line, conditions))
          break
        case 'table':
          block.header?.forEach((cell) => inline(cell, block.line, conditions))
          rows(block.rows, conditions)
          break
        case 'checkbox':
          occurrences.push({ kind: 'checkbox', key: block.key, line: block.line, conditions })
          inline(block.content, block.line, conditions)
          break
        case 'signature':
          signatureLines.push({ role: block.role, line: block.line })
          break
        case 'legal_section':
          sectionLines.push({ key: block.key, line: block.line })
          break
        case 'conditional':
          conditionLines.push({ key: block.condition, line: block.line })
          if (block.condition === 'angerratt' && block.children.some((child) => child.type === 'heading')) withdrawalSections += 1
          walk(block.children, [...conditions, block.condition])
          break
      }
    }
  }
  walk(blocks, [])
  return { occurrences, conditionLines, signatureLines, sectionLines, withdrawalSections }
}

/** A few words are no section; the shortest text that can say anything. */
const LEGAL_SECTION_MIN_CHARACTERS = 20

function contentLength(block: TemplateBlock, active: ReadonlySet<string>): number {
  const inline = (content: TemplateInline[]) =>
    content.reduce((sum, node) => sum + (node.type === 'text' ? node.text.trim().length : 5), 0)
  const rows = (items: TemplateTableRowItem[]): number => items.reduce((sum, item) =>
    sum + (item.type === 'row' ? inline(item.cells[0]) + inline(item.cells[1]) : active.has(item.condition) ? rows(item.rows) : 0), 0)
  if (block.type === 'paragraph') return block.lines.reduce((sum, line) => sum + inline(line), 0)
  if (block.type === 'list') return block.items.reduce((sum, item) => sum + inline(item.content), 0)
  if (block.type === 'table') return rows(block.rows)
  return 0
}

/** The marked sections that have text in a contract where exactly these conditions hold. */
function shownLegalSections(blocks: TemplateBlock[], active: ReadonlySet<string>): Set<string> {
  const flat: TemplateBlock[] = []
  const walk = (list: TemplateBlock[]) => {
    for (const block of list) {
      if (block.type !== 'conditional') flat.push(block)
      else if (active.has(block.condition)) walk(block.children)
    }
  }
  walk(blocks)
  const shown = new Set<string>()
  flat.forEach((block, index) => {
    if (block.type !== 'legal_section') return
    // The marker stands before the section: other markers and the section's headings may come between.
    let next = index + 1
    while (next < flat.length && (flat[next].type === 'legal_section' || flat[next].type === 'heading')) next += 1
    if (next < flat.length && contentLength(flat[next], active) >= LEGAL_SECTION_MIN_CHARACTERS) shown.add(block.key)
  })
  return shown
}

type LegalScenario = { active: ReadonlySet<string>; text: string | null }

/**
 * The contracts the template can produce that differ in what the law requires: running on, with a
 * binding, or ending on a day; and for a business, with or without the right of withdrawal.
 * Every other optional condition is false, so a section inside for example `kampanj` does not count.
 */
function legalScenarios(template: ParsedContractTemplate, productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind): LegalScenario[] {
  const terms: { conditions: string[]; text: string | null }[] = []
  // Fastpris always has a term; other templates show one only when they have the section for it.
  if (productKey !== 'fastpris') terms.push({ conditions: ['tillsvidare', 'loper_vidare'], text: 'gäller tills vidare utan bindningstid' })
  if (productKey === 'fastpris' || template.conditionKeys.includes('tidsbestamt')) {
    if (contractFieldRequiredIn(contractDocumentField('avtal.bindning_manader')!, productKey, customerKind)) {
      terms.push({ conditions: ['tidsbestamt', 'loper_vidare'], text: 'löper vidare efter bindningstiden' })
    }
    terms.push({ conditions: ['tidsbestamt', 'upphor_vid_slutdatum'], text: 'upphör vid avtalstidens slut' })
  }
  const kinds = customerKind === 'private'
    ? [{ conditions: ['privat', 'angerratt'], text: null }]
    : [{ conditions: ['foretag'], text: null }, { conditions: ['foretag', 'angerratt', 'enskild_firma'], text: 'gäller en enskild firma' }]
  return terms.flatMap((term) => kinds.map((kind) => ({
    active: new Set([...term.conditions, ...kind.conditions]),
    text: [term.text, kind.text].filter(Boolean).join(' och ') || null,
  })))
}

function legalSectionIssues(template: ParsedContractTemplate, sectionLines: { key: string; line: number }[],
  productKey: ContractDocumentProductKey, customerKind: ContractDocumentCustomerKind): ContractTemplateIssue[] {
  const issues: ContractTemplateIssue[] = []
  for (const { key, line } of sectionLines) {
    if (!contractDocumentLegalSection(key)) {
      issues.push({ code: 'okant_avsnitt', line, key, message: `Rad ${line}: avsnittsmarkeringen [[avsnitt:${key}]] finns inte.` })
    }
  }
  const scenarios = legalScenarios(template, productKey, customerKind)
    .map((scenario) => ({ ...scenario, shown: shownLegalSections(template.blocks, scenario.active) }))
  for (const section of contractDocumentLegalSectionsFor(productKey)) {
    const needed = scenarios.filter(({ active }) => !section.when || active.has(section.when))
    const lacking = needed.filter(({ shown }) => !shown.has(section.key))
    if (!lacking.length) continue
    const marked = sectionLines.filter(({ key }) => key === section.key)
    const line = marked.length && lacking.length === needed.length ? marked[0].line : undefined
    const problem = !marked.length
      ? `Mallen saknar avsnittet om ${section.label}.`
      : line
        ? `Rad ${line}: avsnittet om ${section.label} saknar text direkt efter [[avsnitt:${section.key}]], eller står inom ett villkor som inte alltid gäller.`
        : `Avsnittet om ${section.label} visas inte i ett avtal som ${lacking[0].text}.`
    issues.push({ code: 'lagavsnitt_saknas', key: section.key, ...(line ? { line } : {}),
      message: `${problem} Lagen kräver det (${section.law}). ${section.content} Skriv texten och sätt raden [[avsnitt:${section.key}]] direkt före den, eller hämta texten från startmallen.` })
  }
  return issues
}

function semanticIssues(
  template: ParsedContractTemplate,
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
): ContractTemplateIssue[] {
  const issues: ContractTemplateIssue[] = []
  const product = CONTRACT_DOCUMENT_PRODUCT_LABELS[productKey]
  const kind = CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS[customerKind].toLowerCase()
  const { occurrences, conditionLines, signatureLines, sectionLines, withdrawalSections } = collect(template.blocks)

  for (const { key, line } of conditionLines) {
    if (Object.prototype.hasOwnProperty.call(CONTRACT_DOCUMENT_RETIRED_CONDITIONS, key)) {
      issues.push({ code: 'villkor_utgatt', line, key, message: `Rad ${line}: ${CONTRACT_DOCUMENT_RETIRED_CONDITIONS[key]}` })
    } else if (!isContractDocumentConditionKey(key)) {
      issues.push({ code: 'okant_villkor', line, key, message: `Rad ${line}: villkoret "${key}" finns inte. Tillåtna villkor finns i mallens hjälptext.` })
    }
  }
  for (const { role, line } of signatureLines) {
    if (!isContractDocumentSignatureRole(role)) {
      issues.push({ code: 'okant_underskriftsblock', line, key: role, message: `Rad ${line}: underskriftsblocket [[underskrift:${role}]] finns inte. Använd kund eller bolag.` })
    }
  }
  const seenCheckboxes = new Map<string, number>()
  for (const occurrence of occurrences) {
    const { key, line, conditions } = occurrence
    if (occurrence.kind === 'field') {
      const definition = contractDocumentField(key)
      if (!definition) {
        issues.push({ code: 'okant_falt', line, key, message: `Rad ${line}: fältet {{${key}}} finns inte i fältregistret.` })
        continue
      }
      if (!contractFieldAppliesTo(definition, productKey, customerKind)) {
        issues.push({ code: 'falt_galler_inte_produkten', line, key,
          message: `Rad ${line}: fältet {{${key}}} (${definition.label}) gäller inte ${product} för ${kind}.` })
      }
      if (definition.type === 'notice' && /^\s*(?:kalenderdag|dag|månad)/i.test(occurrence.textAfter ?? '')) {
        issues.push({ code: 'enhet_skrivs_av_faltet', line, key,
          message: `Rad ${line}: fältet {{${key}}} skriver själv ut enheten, till exempel "14 kalenderdagar" eller "1 månad". Ta bort enheten efter fältet, till exempel "med en uppsägningstid på {{${key}}}".` })
      }
      if (definition.condition && !conditions.includes(definition.condition)) {
        issues.push({ code: 'falt_utanfor_villkor', line, key,
          message: `Rad ${line}: fältet {{${key}}} kan sakna värde och får bara stå inom {{#om ${definition.condition}}} … {{/om}}.` })
      }
      continue
    }
    const definition = contractDocumentCheckbox(key)
    if (!definition) {
      issues.push({ code: 'okand_kryssruta', line, key, message: `Rad ${line}: kryssrutan "${key}" finns inte i kryssruteregistret.` })
      continue
    }
    if (definition.products && !definition.products.includes(productKey)) {
      issues.push({ code: 'kryssruta_galler_inte_produkten', line, key, message: `Rad ${line}: kryssrutan "${key}" gäller inte ${product}.` })
    }
    if (definition.condition && !conditions.includes(definition.condition)) {
      issues.push({ code: 'kryssruta_utanfor_villkor', line, key,
        message: `Rad ${line}: kryssrutan "${key}" får bara stå inom {{#om ${definition.condition}}} … {{/om}}.` })
    }
    const previous = seenCheckboxes.get(key)
    if (previous !== undefined) {
      issues.push({ code: 'dubbel_kryssruta', line, key, message: `Rad ${line}: kryssrutan "${key}" finns redan på rad ${previous}. Varje kryssruta får bara finnas en gång.` })
    } else {
      seenCheckboxes.set(key, line)
    }
  }

  const usedFields = new Set(template.fieldKeys)
  for (const key of CONTRACT_DOCUMENT_FIELD_KEYS) {
    const definition = contractDocumentField(key)!
    if (contractFieldRequiredIn(definition, productKey, customerKind) && !usedFields.has(key)) {
      issues.push({ code: 'obligatoriskt_falt_saknas', key,
        message: `Fältet {{${key}}} (${definition.label}) måste finnas i en mall för ${product} för ${kind}.` })
    }
  }
  const usedCheckboxes = new Set(template.checkboxKeys)
  const consent = CONTRACT_DOCUMENT_REQUIRED_CONSENT[productKey]
  if (consent && !usedCheckboxes.has(consent)) {
    issues.push({ code: 'samtycke_saknas', key: consent,
      message: `En mall för ${product} måste ha kryssrutan för särskilt samtycke till dynamiskt elpris: [ ] ${consent}: …` })
  }
  if (!usedCheckboxes.has('villkor.accept')) {
    issues.push({ code: 'villkor_accept_saknas', key: 'villkor.accept',
      message: 'Mallen måste ha kryssrutan där kunden godkänner avtalsvillkoren: [ ] villkor.accept: …' })
  }
  if (!template.signatureRoles.includes('kund')) {
    issues.push({ code: 'kundunderskrift_saknas', message: 'Mallen måste ha kundens underskriftsblock [[underskrift:kund]].' })
  }
  // Private customers always have the right of withdrawal; in a business template it is shown only
  // to a sole trader (enskild firma), so both kinds carry the section (owner decision 3, 2026-12-20).
  if (withdrawalSections === 0) {
    issues.push({ code: 'angerratt_saknas', message: customerKind === 'private'
      ? 'En mall för privatpersoner måste ha ett avsnitt om ångerrätt med rubrik inom {{#om angerratt}} … {{/om}}.'
      : 'En mall för företag måste ha ett avsnitt om ångerrätt för enskild firma med rubrik inom {{#om angerratt}} … {{/om}}.' })
  }
  if (!usedCheckboxes.has('anger.tidig_start')) {
    issues.push({ code: 'tidig_start_saknas', key: 'anger.tidig_start',
      message: 'Mallen måste ha kryssrutan där kunden kan begära leverans under ångerfristen: [ ] anger.tidig_start: … inom {{#om angerratt}} … {{/om}}.' })
  }
  if (customerKind === 'business') {
    for (const key of ['fullmakt.information', 'fullmakt.byte']) {
      if (!usedCheckboxes.has(key)) {
        issues.push({ code: 'fullmakt_saknas', key,
          message: `En mall för företag måste ha fullmaktsavsnittet med kryssrutan [ ] ${key}: … (ägarbeslut 2026-12-20).` })
      }
    }
  }
  issues.push(...legalSectionIssues(template, sectionLines, productKey, customerKind))
  return issues
}

export function validateContractTemplate(input: {
  sourceText: string
  productKey: string
  customerKind: string
}): ContractTemplateValidation {
  const bodySha256 = sha256Hex(input.sourceText)
  const extracted = extractContractTemplateKeys(input.sourceText)
  const base = { bodySha256, fieldKeys: extracted.fieldKeys, checkboxKeys: extracted.checkboxKeys }
  const refused = (errors: ContractTemplateIssue[], template: ParsedContractTemplate | null = null): ContractTemplateValidation =>
    ({ ok: false, errors, template, validationSha256: null, ...base })

  if (!isContractDocumentProductKey(input.productKey)) {
    return refused([{ code: 'okand_produkt', message: `Produkten "${input.productKey}" finns inte.` }])
  }
  if (!isContractDocumentCustomerKind(input.customerKind)) {
    return refused([{ code: 'okant_kundslag', message: `Kundslaget "${input.customerKind}" finns inte. Använd private eller business.` }])
  }
  const parsed = parseContractTemplate(input.sourceText)
  if (!parsed.ok) return refused(parsed.errors)
  const errors = semanticIssues(parsed.template, input.productKey, input.customerKind)
  if (parsed.template.fieldKeys.join(',') !== extracted.fieldKeys.join(',')
    || parsed.template.checkboxKeys.join(',') !== extracted.checkboxKeys.join(',')) {
    errors.push({ code: 'nycklar_stammer_inte',
      message: 'Fälten eller kryssrutorna i mallen kunde inte läsas entydigt. Skriv varje fält som {{grupp.falt}} och varje kryssruta i början av en rad.' })
  }
  if (errors.length) return refused(errors.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity)), parsed.template)
  return {
    ok: true,
    errors: [],
    template: parsed.template,
    ...base,
    validationSha256: contractTemplateValidationSha256({
      productKey: input.productKey,
      customerKind: input.customerKind,
      bodySha256,
      fieldKeys: extracted.fieldKeys,
      checkboxKeys: extracted.checkboxKeys,
    }),
  }
}
