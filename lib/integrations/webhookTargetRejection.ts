/**
 * Structural check for a permanent webhook target rejection (`target_not_public`
 * from publicWebhookTransport). Kept in its own dependency-free module so
 * dispatch can classify errors even where the transport module is replaced by
 * a test double; it checks name and code instead of the class identity.
 */
export function isPermanentWebhookTargetRejection(error: unknown): error is Error & { code: 'target_not_public' } {
  return error instanceof Error
    && error.name === 'PublicWebhookTargetError'
    && (error as Error & { code?: unknown }).code === 'target_not_public'
}
