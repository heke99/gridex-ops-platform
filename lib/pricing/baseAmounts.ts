import { addInvoiceDecimals, invoiceDecimal } from "@/lib/pricing/exactInvoiceDecimal";
import type { UnfinalizedPricingLine } from "@/lib/pricing/types";

/** What percentage rows are taken from: the unrounded energy price, in total and per share (null without that share). */
export function baseAmountsForComponents(lines: UnfinalizedPricingLine[]) {
  const share = (source: string) => lines.filter((row) => row.metadata?.source_type === source);
  const net = (rows: UnfinalizedPricingLine[]) => rows.reduce((sum, row) => sum + row.amountExVat, 0);
  const exact = (rows: UnfinalizedPricingLine[]) => rows.reduce(
    (sum, row) => addInvoiceDecimals(sum, row.unroundedAmountExVat ?? invoiceDecimal(row.amountExVat)), invoiceDecimal(0));
  const spot = share("spot"), portfolio = share("portfolio");
  return {
    baseAmountExVat: net(lines),
    spotAmountExVat: spot.length ? net(spot) : null,
    portfolioAmountExVat: portfolio.length ? net(portfolio) : null,
    exactBaseAmounts: {
      total: exact(lines),
      spot: spot.length ? exact(spot) : undefined,
      portfolio: portfolio.length ? exact(portfolio) : undefined,
    },
  };
}
