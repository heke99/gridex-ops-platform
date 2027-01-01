// A company restriction requires intervention. This temporary platform veto
// is retried by the next worker, without consuming a delivery attempt.
export function isSharedOutboundPause(reason: unknown): boolean {
  return reason === 'platform_outbound_paused' ||
    (reason instanceof Error && 'sharedPause' in reason && reason.sharedPause === true)
}
