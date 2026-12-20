/**
 * HTML for the signing page and previews. Returns a fragment
 * (<article class="contract-document">…</article>); every value is escaped.
 * Personnummer are masked by default (plan 6B: masked on the signing page).
 */
import type { RenderedContractBlock, RenderedContractDocument, RenderedInline } from './render'
import {
  resolveContractDocumentState,
  signingFieldText,
  type ContractDocumentState,
  type ResolvedSignature,
} from './state'

export type ContractDocumentHtmlOptions = {
  /** Show personnummer with the last four digits hidden. Default true. */
  maskIdentities?: boolean
  /** Enabled checkbox inputs for the signing form. Default false (disabled, preview). */
  interactive?: boolean
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function renderContractDocumentHtml(
  doc: RenderedContractDocument,
  state: ContractDocumentState,
  options: ContractDocumentHtmlOptions = {},
): string {
  const { checked, signature } = resolveContractDocumentState(doc, state)
  const mask = options.maskIdentities ?? true
  const interactive = (options.interactive ?? false) && !signature

  const inline = (content: readonly RenderedInline[]) => content.map((node) => {
    const text = node.signing ? signingFieldText(node.signing, signature) : mask && node.masked ? node.masked : node.text
    const escaped = escapeHtml(text)
    const wrapped = node.field ? `<span class="contract-field" data-field="${escapeHtml(node.field)}">${escaped}</span>` : escaped
    return node.bold ? `<strong>${wrapped}</strong>` : wrapped
  }).join('')

  const kundSignature = (evidence: ResolvedSignature | null) => evidence
    ? [
      '<div class="contract-signature contract-signature--signed" data-role="kund">',
      `<p><strong>Signerat elektroniskt av ${escapeHtml(evidence.signerName)}</strong></p>`,
      evidence.maskedPersonalNumber ? `<p>Personnummer ${escapeHtml(evidence.maskedPersonalNumber)}</p>` : '',
      `<p>Tidpunkt ${escapeHtml(evidence.signedAtText)}</p>`,
      `<p>Metod ${escapeHtml(evidence.methodLabel)}</p>`,
      evidence.verificationNumber ? `<p>Verifikation ${escapeHtml(evidence.verificationNumber)}</p>` : '',
      '</div>',
    ].join('')
    : '<div class="contract-signature" data-role="kund"><p><strong>Kundens underskrift</strong></p>'
      + '<p class="contract-signature-line">Underskrift: ______________________________</p>'
      + '<p class="contract-signature-line">Namnförtydligande: ______________________________</p></div>'

  const block = (item: RenderedContractBlock): string => {
    switch (item.type) {
      case 'heading':
        return `<h${item.level}>${inline(item.content)}</h${item.level}>`
      case 'paragraph':
        return `<p>${item.lines.map(inline).join('<br>')}</p>`
      case 'list':
        return `<ul>${item.items.map((entry) => `<li>${inline(entry)}</li>`).join('')}</ul>`
      case 'table': {
        const head = item.header
          ? `<thead><tr><th scope="col">${inline(item.header[0])}</th><th scope="col">${inline(item.header[1])}</th></tr></thead>`
          : ''
        const rows = item.rows.map(([label, value]) => `<tr><th scope="row">${inline(label)}</th><td>${inline(value)}</td></tr>`).join('')
        return `<table class="contract-table">${head}<tbody>${rows}</tbody></table>`
      }
      case 'checkbox': {
        const key = escapeHtml(item.key)
        const attributes = [
          'type="checkbox"',
          `name="contract_checkbox"`,
          `value="${key}"`,
          `data-checkbox-key="${key}"`,
          checked.has(item.key) ? 'checked' : '',
          interactive ? '' : 'disabled',
          interactive && item.required ? 'required' : '',
        ].filter(Boolean).join(' ')
        return `<p class="contract-checkbox"><label><input ${attributes}> ${inline(item.content)}</label></p>`
      }
      case 'signature':
        return item.role === 'bolag'
          ? `<div class="contract-signature" data-role="bolag"><p><strong>För ${escapeHtml(item.companyName)}</strong></p>`
            + `<p>Utfärdat elektroniskt ${escapeHtml(item.issuedAtText)}</p></div>`
          : kundSignature(signature)
    }
  }

  return [
    `<article class="contract-document" data-document-sha256="${escapeHtml(doc.documentSha256)}"`
      + ` data-template-version-id="${escapeHtml(doc.templateVersionId)}">`,
    ...doc.blocks.map(block),
    '</article>',
  ].join('\n')
}
