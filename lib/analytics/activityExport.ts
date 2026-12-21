import { buildXlsxWorkbook } from '@/lib/billing/xlsx'
import { buildCsv } from './utils'
import { activityReport } from './activityReport'
import type { ActivityMode } from './activityScope'

export async function exportActivity(mode: ActivityMode, params: URLSearchParams) {
  const format = params.get('format')
  const error = (status: number) =>
    new Response('Kontrollera urval och behörighet.', { status, headers: { 'cache-control': 'no-store' } })
  if (
    (format !== 'csv' && format !== 'xlsx') ||
    params.getAll('format').length !== 1 ||
    (mode === 'company' && !params.get('expected_company_id')) ||
    (mode === 'whitelabel' && !params.get('platform'))
  )
    return error(400)

  const report = await activityReport(mode, params).catch(() => null)
  if (!report) return error(403)
  const { current, previous } = report
  const headers = [
    'Bolag',
    'Nyckeltal',
    'Värde',
    'Föregående',
    'Från',
    'Till',
    'Föregående från',
    'Föregående till',
  ]
  const rows = report.lines.map((line) => ({
    Bolag: line.company,
    Nyckeltal: line.key,
    Värde: line.current,
    Föregående: line.previous,
    Från: current.from,
    Till: current.to,
    'Föregående från': previous.from,
    'Föregående till': previous.to,
  }))
  const csv = format === 'csv'
  const body = csv ? '\uFEFF' + buildCsv(headers, rows) : new Uint8Array(buildXlsxWorkbook(headers, rows, 'Verksamhetsstatistik'))
  return new Response(body, {
    headers: {
      'content-type': csv
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition':
        'attachment; filename="statistik-' + current.from + '-' + current.to + '.' + format + '"',
      'cache-control': 'private, no-store',
    },
  })
}
