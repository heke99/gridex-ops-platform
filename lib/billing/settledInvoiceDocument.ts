import { invoicePeriodLastDay } from '@/lib/billing/invoicePeriodDisplay'
import type { InvoiceFileRow } from '@/lib/billing/invoiceFileExport'

export type SettledInvoiceIssuer = { name: string; orgNumber: string | null; vatNumber: string | null; address: string[]; email: string | null; phone: string | null }

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
const number = (value: number, digits: number) => new Intl.NumberFormat('sv-SE', { maximumFractionDigits: digits }).format(value).replace(/[  ]/g, ' ')
const kronor = (value: number) => `${new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value).replace(/[  ]/g, ' ').replace('−', '-')} kr`
const SETTLED = 'Du behöver inte betala något. Fakturan är reglerad med din elproduktion.'

/** Hela fakturan när inget ska betalas. Samma sida i mejlet, på utskriften och i kundportalen. */
export function renderSettledInvoice(row: InvoiceFileRow, issuer: SettledInvoiceIssuer, invoiceDate: string): { subject: string; html: string; text: string } {
  const production = row.production
  if (!production || production.amount_to_pay !== 0 || !row.invoice_number) throw new Error('settled_invoice_invalid')
  const contract = row.electricity?.contract, facilities = row.electricity?.facilities ?? []
  const all = (key: 'facility_id' | 'grid_area' | 'grid_owner') => [...new Set(facilities.map(f => f[key]).filter(Boolean))].join(', ')
  const facts: Array<[string, string]> = [
    ['Fakturanummer', row.invoice_number], ['Fakturadatum', invoiceDate], ['Kundnummer', row.customer_number ?? ''], ['Period', [row.period_start, invoicePeriodLastDay(row.period_end)].filter(Boolean).join(' – ')],
    ['Elområde', row.price_area ?? ''], ['Förbrukning', `${number(row.kwh, 3)} kWh`], ['Anläggning', all('facility_id')], ['Områdes-id', all('grid_area')], ['Nätföretag', all('grid_owner')], ['Er referens', row.reference ?? ''],
    ['Avtal', [contract?.name, contract?.number].filter(Boolean).join(', ')], ['Avtalet gäller från', contract?.start_date ?? ''], ['Bindningstiden slutar', contract?.binding_end_date ?? ''],
    ['Uppsägningstid', contract?.notice_months == null ? '' : `${contract.notice_months} ${contract.notice_months === 1 ? 'månad' : 'månader'}`],
    ['Förfallodag', 'ingen, det finns inget att betala'],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]))
  const lines = (rows: InvoiceFileRow['lines']) => rows.map(l => ({
    description: l.description, quantity: l.quantity == null ? '' : `${number(l.quantity, 6)} ${l.unit ?? ''}`.trim(), net: kronor(l.amount_ex_vat),
    vat: l.vat_rate == null ? '' : `${number(l.vat_rate * 100, 2)} %`, total: kronor(l.amount_inc_vat ?? l.amount_ex_vat),
  }))
  const electricity = lines(row.lines), deducted = lines(production.lines)
  const totals: Array<[string, string]> = [['Summa el före moms', kronor(row.amount_ex_vat)], ['Moms', kronor(row.vat_amount)], ['Summa el inklusive moms', kronor(row.amount_inc_vat)]]
  const customer = [row.recipient ?? row.customer_name, row.street, [row.postal_code, row.city].filter(Boolean).join(' ')].filter(Boolean)
  const contact = [issuer.orgNumber ? `Organisationsnummer ${issuer.orgNumber}` : '', issuer.vatNumber ? `Momsnummer ${issuer.vatNumber}` : '', issuer.email ? `Kundtjänst ${issuer.email}` : '', issuer.phone ? `Telefon ${issuer.phone}` : ''].filter(Boolean)
  const cell = 'padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top'
  const table = (rows: ReturnType<typeof lines>) => `<table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr>${['Beskrivning', 'Antal', 'Före moms', 'Moms', 'Inklusive moms'].map(h => `<th scope="col" style="${cell}">${h}</th>`).join('')}</tr></thead><tbody>${
    rows.map(l => `<tr>${[l.description, l.quantity, l.net, l.vat, l.total].map(v => `<td style="${cell}">${escape(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const block = (values: readonly string[]) => values.map(escape).join('<br>')
  const html = `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(`Faktura ${row.invoice_number}`)}</title></head>
<body style="margin:0;background:#fff;color:#0f172a;font-family:Arial,sans-serif"><main style="max-width:760px;margin:0 auto;padding:24px">
<p style="font-size:18px;font-weight:700">${escape(issuer.name)}</p><p>${block([...issuer.address, ...contact])}</p>
<h1 style="font-size:24px">Faktura ${escape(row.invoice_number)}</h1><p>${block(customer as string[])}</p>
<p>${facts.map(([k, v]) => `<strong>${escape(k)}:</strong> ${escape(v)}`).join('<br>')}</p>
<h2 style="font-size:18px">El och avgifter</h2>${table(electricity)}<p>${totals.map(([k, v]) => `${escape(k)}: ${escape(v)}`).join('<br>')}</p>
<h2 style="font-size:18px">Produktion</h2>${table(deducted)}
<p style="font-size:20px;font-weight:700">Att betala: 0,00 kr</p><p>${SETTLED}</p>
${production.parts.map(p => `<section style="border-top:1px solid #cbd5e1;font-size:13px"><h2 style="font-size:16px">${escape(p.title)}</h2><p>${block(p.rows)}</p></section>`).join('')}
</main></body></html>`
  const textLines = (rows: ReturnType<typeof lines>) => rows.map(l => `${l.description}${l.quantity ? `, ${l.quantity}` : ''}: ${l.total}`)
  const text = [issuer.name, ...issuer.address, ...contact, '', `Faktura ${row.invoice_number}`, ...customer, ...facts.map(([k, v]) => `${k}: ${v}`), '', 'El och avgifter', ...textLines(electricity), ...totals.map(([k, v]) => `${k}: ${v}`),
    '', 'Produktion', ...textLines(deducted), '', 'Att betala: 0,00 kr', SETTLED, ...production.parts.flatMap(p => ['', p.title, ...p.rows])].join('\n')
  return { subject: `Faktura ${row.invoice_number} från ${issuer.name}, inget att betala`, html, text }
}
