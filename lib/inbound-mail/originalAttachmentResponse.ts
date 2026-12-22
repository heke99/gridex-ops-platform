/** An original mail attachment is untrusted content: always a private download, never rendered. */
export function originalAttachmentResponse(bytes: Uint8Array, filename: string, fallbackName: string): Response {
  const safeName = filename.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120) || fallbackName
  return new Response(new Uint8Array(bytes), { headers: {
    'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${safeName}"`,
    'Content-Security-Policy': "sandbox; default-src 'none'", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
  } })
}
