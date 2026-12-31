export async function requestedEarlyStart(pending: OnlineSignatureReceipt, version?: number | null) {
  if (!version || !Number.isSafeInteger(version) || version < 1 ||
      !pending.legal_versions.some(row => hasWithdrawalInformation(row.module_key ?? row.type)) ||
      pending.signed_at || pending.used_at || pending.already_signed) return null;
  const scope = { companyId: pending.company_id, customerId: pending.customer_id, contractId: pending.contract_id };
  const wait = await getNewBusinessWait({ ...scope, action: "contract_sign" });
  if (wait.waiting?.requestKey === pending.request_id) return null;
  const offer = await getEarlyStartOffer(scope);
  if (!offer?.text.trim() || offer.version !== version) return null;
  return { ...scope, source: "signing" as const, reference: pending.request_id, version };
}


export async function record(waiting,result,receipt,earlyStart,pending){
  const accepted = waiting
    ? result.action === "contract_sign" && typeof result.waiting_id === "string" && result.waiting_id.length > 0 &&
      typeof result.requested_at === "string" && Number.isFinite(Date.parse(result.requested_at))
    : result.already_signed === false && receipt?.signed_at && receipt.used_at === receipt.signed_at;
  if (earlyStart && accepted && result.request_id === pending.request_id &&
      result.company_id === pending.company_id && result.customer_id === pending.customer_id &&
      result.contract_id === pending.contract_id) {
    await recordEarlyStartRequest(earlyStart).catch(() => false);
  }

}