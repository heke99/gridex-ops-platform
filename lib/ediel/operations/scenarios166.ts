import { parseInterchange } from '@/lib/ediel/core/parsedInterchange'

// B.Q3 applies to the physical exchange before splitting posts. An
// unreadable envelope cannot be cleared for automatic application processing.
export function requiresUtiltsPackagingReview(rawPayload: string): boolean {
  try {
    const { messages } = parseInterchange(rawPayload)
    return messages.length > 1 && messages.some(message => message.family === 'UTILTS')
  } catch {
    return true
  }
}
