// r4456: NY.20, NY.25
// A draft may fail before it has a message ID. Keep the corrective instruction
// available to its caller without including any submitted value.
export function outgoingCorrection(field: string) {
  const description = field === '207' || field === '208'
    ? 'Ange SE som land för ' + (field === '207' ? 'avsändaren.' : 'mottagaren.')
    : 'Kontrollera datumet och ange kl. 00.00 i svensk normaltid (UTC+1).'
  return { field, description }
}

export class ProdatCorrectionRequired extends Error {
  readonly task: ReturnType<typeof outgoingCorrection>
  constructor(field: string) {
    const task = outgoingCorrection(field)
    super((field === '207' || field === '208' ? 'prodat_legal_party_invalid. ' : '') + 'Fält ' + field + '. ' + task.description)
    this.task = task
  }
}

export const standardMidnightFields = ['210','211','216','302'] as const
