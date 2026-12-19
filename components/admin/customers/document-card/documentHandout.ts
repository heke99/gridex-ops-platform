// "Lämna ut kopia" runs from the card instead of a GET form, so a refusal from
// /api/admin/customer-documents/[id]?mode=handout is shown as text, never as raw JSON.

export const HANDOUT_FAILED_MESSAGE = 'Kopian kunde inte lämnas ut just nu. Försök igen eller kontakta support.'

export type HandoutResult =
  | { ok: true; blob: Blob; fileName: string }
  | { ok: false; message: string }

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

export function documentHandoutUrl(documentId: string, purpose: string, channel: string): string {
  const params = new URLSearchParams({ mode: 'handout', purpose, channel })
  return `/api/admin/customer-documents/${encodeURIComponent(documentId)}?${params.toString()}`
}

function fileNameFrom(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim())
    } catch {
      // fall through to the plain name
    }
  }
  return /filename="([^"]+)"/i.exec(disposition)?.[1] ?? fallback
}

export async function requestDocumentHandout(
  fetcher: Fetcher,
  documentId: string,
  purpose: string,
  channel: string,
): Promise<HandoutResult> {
  let response: Response
  try {
    response = await fetcher(documentHandoutUrl(documentId, purpose, channel), { credentials: 'same-origin', cache: 'no-store' })
  } catch {
    return { ok: false, message: HANDOUT_FAILED_MESSAGE }
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const message = body && typeof body === 'object' ? (body as { error?: unknown }).error : null
    return { ok: false, message: typeof message === 'string' && message.trim() ? message.trim() : HANDOUT_FAILED_MESSAGE }
  }
  try {
    const blob = await response.blob()
    return { ok: true, blob, fileName: fileNameFrom(response.headers.get('Content-Disposition'), `dokument-${documentId}`) }
  } catch {
    // An interrupted stream is logged as aborted by the server; it is not a handed-out copy.
    return { ok: false, message: HANDOUT_FAILED_MESSAGE }
  }
}
