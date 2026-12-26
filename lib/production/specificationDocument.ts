import type { ProductionOffset } from './invoiceOffset'
import type { Specification } from './specification'
import { kronorText, productionDocumentParts, productionInvoiceLines } from './invoiceSection'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'

type Receiver = Pick<Specification, 'invoiceId' | 'invoiceNumber' | 'billingMonth' | 'customerNumber' | 'name' | 'recipient' | 'street' | 'postalCode' | 'city' | 'documents' | 'payouts'>
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/** Bilagan till elfakturan. Raderna och texten är desamma som på Mina sidor och kundkortet. */
export function renderSpecification(to: Receiver, offset: ProductionOffset | null, company: { name: string; email: string | null }): { subject: string; html: string; text: string } {
  // Utan elfaktura är självfakturorna själva hela innehållet.
  // En självfaktura som kunden redan har fått skickas inte igen. Då står bara numret.
  const own = new Set(to.documents.map(d => d.id)), had = offset ? offset.section.parts.flatMap(p => p.documents).filter(d => !own.has(d.id)) : []
  const parts = offset ? productionDocumentParts({ ...offset, section: { ...offset.section, parts: offset.section.parts.map(p => ({ ...p, documents: p.documents.filter(d => own.has(d.id)) })).filter((p, i) => p.documents.length || !offset.section.parts[i].documents.length) } }) : productionDocumentParts({ section: { heading: '', parts: to.documents.map(d => ({ documents: [d], fees: d.fees })) as unknown as ProductionOffset['section']['parts'] } })
  if (had.length) parts.push({ title: 'Självfakturor du redan har fått', rows: had.map(d => `Självfaktura ${d.number} ${d.issuedOn}`) })
  if (!parts.length) throw new Error('production_specification_changed')
  const invoice = !offset ? `månaden ${to.billingMonth}` : to.invoiceNumber ? `faktura ${to.invoiceNumber}` : `elfakturan för ${to.billingMonth}`
  const subject = `Specifikation av din elproduktion till ${invoice}, ${company.name}`
  // Saknar fakturan postadress står säljarens adress, alltså kundens, på självfakturan.
  const seller = to.documents[0]?.seller ?? had[0]?.seller, complete = to.street && to.city
  const address = [to.recipient ?? seller?.name ?? to.name, complete ? to.street : seller?.street, (complete ? [to.postalCode, to.city] : [seller?.postalCode, seller?.city]).filter(Boolean).join(' ')].filter((v): v is string => Boolean(v))
  const facts = [`Hör till ${invoice}`, `Månad ${to.billingMonth}`, ...(to.customerNumber ? [`Kundnummer ${to.customerNumber}`] : [])]
  const about = 'Det här är inget du ska betala. Här ser du hur ersättningen för din el är räknad.'
  const lines = (offset ? productionInvoiceLines(offset) : []).map(l => [l.description, kronorText(invoiceMinorUnits(invoiceDecimal(l.amount_inc_vat)))] as const)
  const paid = to.payouts.map(p => p.status === 'confirmed' && p.completedAt
    ? `Utbetalt ${stockholmDateForInstant(new Date(p.completedAt))}: ${kronorText(p.amountOre)}${p.accountLastDigits ? ` till konto som slutar på ${p.accountLastDigits}` : ''}`
    : `Utbetalas${p.dueOn ? ` ${p.dueOn}` : ''}: ${kronorText(p.amountOre)}${p.accountLastDigits ? ` till konto som slutar på ${p.accountLastDigits}` : ''}`)
  if (paid.length) parts.push({ title: 'Utbetalning', rows: paid })
  const contact = company.email ? `Frågor? Kontakta ${company.email}.` : ''
  const block = (rows: readonly string[]) => rows.map(escape).join('<br>')
  const cell = 'padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top'
  const html = `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;background:#fff;color:#0f172a;font-family:Arial,sans-serif"><main style="max-width:760px;margin:0 auto;padding:24px">
<p style="font-size:18px;font-weight:700">${escape(company.name)}</p><p>${block(address)}</p>
<h1 style="font-size:24px">Specifikation av din elproduktion</h1><p>${block(facts)}</p><p>${about}</p>
${lines.length ? `<h2 style="font-size:18px">På elfakturan</h2><table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr><th scope="col" style="${cell}">Beskrivning</th><th scope="col" style="${cell}">Inklusive moms</th></tr></thead><tbody>${lines.map(([d, v]) => `<tr><td style="${cell}">${escape(d)}</td><td style="${cell}">${escape(v)}</td></tr>`).join('')}</tbody></table>` : ''}
${parts.map(p => `<section style="border-top:1px solid #cbd5e1;font-size:13px"><h2 style="font-size:16px">${escape(p.title)}</h2><p>${block(p.rows)}</p></section>`).join('')}
${contact ? `<p>${escape(contact)}</p>` : ''}
</main></body></html>`
  const text = [company.name, ...address, '', 'Specifikation av din elproduktion', ...facts, '', about, ...(lines.length ? ['', 'På elfakturan', ...lines.map(([d, v]) => `${d}: ${v}`)] : []),
    ...parts.flatMap(p => ['', p.title, ...p.rows]), ...(contact ? ['', contact] : [])].join('\n')
  return { subject, html, text }
}
