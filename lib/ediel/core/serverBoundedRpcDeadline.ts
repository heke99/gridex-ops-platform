/** Client deadline for service-role RPCs that WRITE (append/insert) in one
 * server transaction. Such a transaction may wait on a transient conflicting
 * lock (e.g. autoanalyze, cancelled only after deadlock_timeout). Aborting the
 * HTTP request does not roll the transaction back, so a client deadline below
 * the server bound reports a committed write as failed/unconfirmed. The
 * server's statement/lock timeout (authenticator 8 s) is the authoritative
 * bound and rolls back on expiry; the client only waits past it. Server errors
 * and receipt mismatches must still fail closed. */
export const SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS = 10_000
