/**
 * Shows the HTML of a rendered contract document (lib/contract-documents/html.ts). Every text in
 * that HTML is escaped by the renderer; this component only styles it. Used by the staff preview
 * and the customer's signing page (plan 20261219 avtalsmallar, step C).
 */
const DOCUMENT_CLASS = [
  'text-sm leading-6 text-slate-800',
  '[&_h1]:mt-2 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:text-slate-950',
  '[&_h2]:mt-6 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-slate-950',
  '[&_h3]:mt-4 [&_h3]:font-semibold',
  '[&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5',
  '[&_table]:mt-3 [&_table]:w-full [&_table]:border-collapse',
  '[&_th]:border-b [&_th]:border-slate-200 [&_th]:py-2 [&_th]:pr-4 [&_th]:text-left [&_th]:align-top [&_th]:font-medium',
  '[&_td]:border-b [&_td]:border-slate-200 [&_td]:py-2 [&_td]:align-top',
  '[&_.contract-checkbox]:rounded-2xl [&_.contract-checkbox]:border [&_.contract-checkbox]:border-slate-300 [&_.contract-checkbox]:bg-slate-50 [&_.contract-checkbox]:p-3',
  '[&_.contract-checkbox_label]:flex [&_.contract-checkbox_label]:items-start [&_.contract-checkbox_label]:gap-3',
  '[&_.contract-checkbox_input]:mt-1 [&_.contract-checkbox_input]:size-4 [&_.contract-checkbox_input]:shrink-0',
  '[&_.contract-signature]:mt-4 [&_.contract-signature]:rounded-2xl [&_.contract-signature]:border [&_.contract-signature]:border-slate-200 [&_.contract-signature]:p-4',
].join(' ')

export function ContractDocumentView({ html, label }: { html: string; label: string }) {
  return (
    <div role="document" aria-label={label} className={DOCUMENT_CLASS} dangerouslySetInnerHTML={{ __html: html }} />
  )
}
