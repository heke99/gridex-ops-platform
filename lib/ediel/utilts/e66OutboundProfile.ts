import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { parseUtiltsTimeSeriesProduct } from './fieldMatrixConditions'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from './fieldMatrixOccurrences'
import { getUtiltsFieldRules } from './utiltsFaltPlacering'

// E51 • U 53–56, 130. Inspect each product independently across all value fields.
export function reviewE66Product(product:string,direction:'inbound' | 'outbound') {
  const rows = UTILTS_TIME_SERIES_PRODUCTS.filter(row => row.messageCode === 'E66' && row.productCode === product)
  if (!rows.length || (direction !== 'inbound' && direction !== 'outbound')) return { status:'held' }
  const fields = ['262','510'].filter(field => rows.some(row => row.identityFields.includes(field)))
  if (!fields.length) return { status:'continue_checks' }
  return { status:direction === 'outbound' ? 'blocked' : 'review_keep_ack', fields }
}

const excludedPartyFields = getUtiltsFieldRules('E66').filter(rule =>
  rule.scope === 'transaction' && (rule.fieldNo === '262' || rule.fieldNo === '510'))

// E51 is an internal outbound hold. Never derive an inbound rejection or
// a market error code from this catalogue conflict. SG2 roles are separate.
export function e66OutboundProfileConflict(raw: string | null): string | null {
  // The shared send guards also receive AI lists and XML. Only inspect
  // physical interchange/message starts, regardless of the stored row label.
  if (!raw || !/^(?:UNA(?:[^a-zA-Z0-9]|$)|(?:UNB|UNH)\+)/i.test(raw.trimStart())) return null
  const { transactions, una } = observeUtiltsFieldScopes(raw)
  for (const tx of transactions) {
    if (tx.messageCode !== 'E66') continue
    for (const rule of excludedPartyFields) {
      if (readUtiltsFieldOccurrences(rule, tx, una).length) {
        return `E51 – F${rule.fieldNo} är uteslutet i E66. Granska transaktionen före sändning.`
      }
    }
    const product = parseUtiltsTimeSeriesProduct(tx, una)
    if (product.kind === 'qualified' && product.rows.some(row =>
      reviewE66Product(row.productCode, 'outbound').status === 'blocked')) {
      return 'E51 – Tidsserieprodukten kräver partfält som är uteslutna i E66. Granska profilen före sändning.'
    }
  }
  return null
}
