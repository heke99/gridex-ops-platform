import { ApiInputError } from '@/lib/api/strictRequest'
import { SupportConversationError } from '@/lib/customer-service/supportConversation'
import { SupportAttachmentError, SupportAttachmentUploadAbortedError } from '@/lib/customer-service/supportAttachments'
import { PortalCursorError } from '@/lib/customer-portal/keysetPagination'

/** Maps support domain errors onto the public API error model. */
export function toSupportApiError(error: unknown): unknown {
  if (error instanceof SupportConversationError) {
    return new ApiInputError(error.message, error.code, error.status, error.field)
  }
  if (error instanceof SupportAttachmentError) {
    // Only an aborted upload left nothing behind and released the key: that one is retryable (O4).
    return new ApiInputError(error.message, error.code, error.status, null, { retryable: error instanceof SupportAttachmentUploadAbortedError })
  }
  if (error instanceof PortalCursorError) return new ApiInputError(error.message, error.code, error.status, error.field)
  return error
}

