import { isUuid } from "@/lib/validation/uuid";
import { object, type JsonRecord } from "./underlayIntervals";

/** Raised only by local contract checks after the point's values were loaded. */
export class UnderlaySnapshotError extends Error {
  constructor(message: string, readonly sourceRows: number) {
    super(message);
  }
}

/** What the store receives and what it refused, read for the month run in underlayEngine. */
export function compactE66SourceMetadata(item: JsonRecord): JsonRecord {
  const metadata = object(item.metadata);
  const basis = object(metadata.source_basis);
  return {
    ...item,
    metadata: {
      ...metadata,
      // The native writer retains the full authoritative basis separately.
      billing_gate_snapshot: { status: object(metadata.billing_gate_snapshot).status },
      source_basis: {
        version: basis.version,
        qualified: basis.qualified,
        reason: basis.reason,
        projectionVersion: basis.projectionVersion,
        normalizedValueId: basis.normalizedValueId,
        sourceMessageId: basis.sourceMessageId,
        sourcePayloadHash: basis.sourcePayloadHash,
        contractHash: basis.contractHash,
        observationOrdinal: basis.observationOrdinal,
        quantityKwh: basis.quantityKwh,
        quantityType: basis.quantityType,
        quality: basis.quality,
        qualityEstablished: basis.qualityEstablished,
        productCode: basis.productCode,
        registerCode: basis.registerCode,
      },
    },
  };
}

export function isPriceTimelineConflict(issue: JsonRecord): boolean {
  return issue.code === "PT409" && issue.message === "billing_price_timeline_changed";
}

// TERM01.05: the store names the contract whose supply/contract/price basis it refused.
function isPriceBasisRefusal(issue: JsonRecord): boolean {
  return issue.code === "23514" && issue.message === "billing_underlay_supply_contract_price_basis_required";
}

export function refusedPriceBasisContract(error: unknown, companyId: string): string | null {
  return isPriceBasisRefusal(object(error)) ? scopedContract(error, companyId) : null;
}

export function conflictedPriceContract(error: unknown, companyId: string): string | null {
  return isPriceTimelineConflict(object(error)) ? scopedContract(error, companyId) : null;
}

function scopedContract(error: unknown, companyId: string): string | null {
  const issue = object(error);
  if (typeof issue.details !== "string") return null;
  let scope: JsonRecord;
  try {
    scope = object(JSON.parse(issue.details));
  } catch {
    return null;
  }
  return scope.companyId === companyId.toLowerCase() && typeof scope.contractId === "string" &&
    isUuid(scope.contractId) ? scope.contractId : null;
}
