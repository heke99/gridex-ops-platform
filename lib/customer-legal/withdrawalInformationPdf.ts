// Ångerinformationen och ångerblanketten som egen PDF i ångermejlet: kundens
// varaktiga bekräftelse (lag 2005:59 2 kap. 2 a § och 4 §).
import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import type { RenderedContractBlock, RenderedContractDocument } from '@/lib/contract-documents/render'
import type { EmailAttachment } from '@/lib/email/providers/types'
import {
  renderWithdrawalInformationText,
  WITHDRAWAL_FORM_BODY,
  WITHDRAWAL_FORM_TITLE,
  WITHDRAWAL_FUNCTION_LABEL,
  WITHDRAWAL_RIGHT_BODY,
  WITHDRAWAL_RIGHT_TITLE,
  type WithdrawalInformationCompany,
} from './withdrawalInformation'

export const WITHDRAWAL_INFORMATION_FILENAME = 'angerratt-och-angerblankett.pdf'

const inline = (text: string) => [{ text, bold: false }]

/** A legal text as document blocks: title, numbered headings and paragraphs. */
export function legalTextBlocks(title: string, body: string): RenderedContractBlock[] {
  return [
    { type: 'heading', level: 1, content: inline(title) },
    ...body.split('\n\n').flatMap((section): RenderedContractBlock[] => {
      const lines = section.split('\n')
      if (/^\d+\. /.test(lines[0])) {
        return [
          { type: 'heading', level: 3, content: inline(lines[0]) },
          { type: 'paragraph', lines: lines.slice(1).map(inline) },
        ]
      }
      return [{ type: 'paragraph', lines: lines.map(inline) }]
    }),
  ]
}

export type WithdrawalInformationPdfInput = {
  company: WithdrawalInformationCompany
  customerName: string
  contractName: string
  contractNumber: string
  signedOn: string
  /** The customer's last ordinary withdrawal day (YYYY-MM-DD). */
  lastDay: string
  withdrawalUrl: string
}

export function withdrawalInformationBlocks(input: WithdrawalInformationPdfInput): RenderedContractBlock[] {
  return [
    ...legalTextBlocks(WITHDRAWAL_RIGHT_TITLE, renderWithdrawalInformationText(WITHDRAWAL_RIGHT_BODY, input.company)),
    { type: 'heading', level: 3, content: inline('Ditt avtal') },
    { type: 'paragraph', lines: [
      `Avtal: ${input.contractName} (${input.contractNumber})`,
      `Tecknat: ${input.signedOn}`,
      `Ångerfristen gäller till och med ${input.lastDay}.`,
    ].map(inline) },
    { type: 'heading', level: 3, content: inline(WITHDRAWAL_FUNCTION_LABEL) },
    { type: 'paragraph', lines: [inline(input.withdrawalUrl)] },
    ...legalTextBlocks(WITHDRAWAL_FORM_TITLE, renderWithdrawalInformationText(WITHDRAWAL_FORM_BODY, input.company)),
  ]
}

export async function renderWithdrawalInformationAttachment(input: WithdrawalInformationPdfInput): Promise<EmailAttachment> {
  const doc = {
    title: 'Ångerrätt och ångerblankett', companyName: input.company.legalName, contractNumber: input.contractNumber,
    customerName: input.customerName, blocks: withdrawalInformationBlocks(input), checkboxes: [],
  } as unknown as RenderedContractDocument
  const pdf = await renderContractDocumentPdf(doc, { checkboxes: {} })
  return { filename: WITHDRAWAL_INFORMATION_FILENAME, content: pdf.toString('base64'), contentType: 'application/pdf' }
}
