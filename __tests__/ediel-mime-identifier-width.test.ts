import { expect, it, vi } from 'vitest'
import { buildMultipartValidationBase64Mime } from '@/lib/ediel/transport/index.part-1'

const headers = {
  from: 'sender@example.invalid', to: 'receiver@example.invalid',
  subject: 'EDIEL', filename: 'source.edi', contentType: 'application/EDIFACT',
  encoding: 'latin1' as const,
}

it('keeps eight base36 characters on MIME boundaries and Message-ID independently of Math.random', () => {
  const ordinary = vi.spyOn(Math, 'random').mockReturnValue(0)
  try {
    const mime = buildMultipartValidationBase64Mime({ ...headers, decodedPayload: "FTX+AAO+++Test'" }).toString('ascii')
    expect(mime).toMatch(/Message-ID: <ediel-\d{14}-[a-z0-9]{8}@/)
    expect(mime).toMatch(/boundary="gridex_ediel_\d+_[a-z0-9]{8}"/)
  } finally {
    ordinary.mockRestore()
  }
})
