// Steg 4: behandlade Ediel-meddelanden flyttas ur inkorgen så att den inte växer
// för evigt. Flytten sker först EFTER att meddelandet är durabelt lagrat och
// dess Seen-markering (som kräver affärskvittens) är bekräftad; den logiken är
// oförändrad. Flytten är idempotent: ett meddelande som redan är borta från
// källmappen räknas som arkiverat, och en befintlig arkivmapp återanvänds.

export const DEFAULT_EDIEL_IMAP_ARCHIVE_FOLDER = 'Ediel-arkiv'

export type ImapArchiveClient = {
  mailboxCreate(path: string): Promise<unknown>
  messageMove(range: number | string, destination: string, options: { uid: true }): Promise<unknown>
  search?(query: { uid: string }, options: { uid: true }): Promise<number[] | false | undefined>
}

export type ImapArchiveOutcome = 'moved' | 'already_archived' | 'disabled' | 'failed'

/** Archive folder for a mailbox, or null when archiving is turned off. */
export function resolveImapArchiveFolder(metadata: Record<string, unknown> | null | undefined, sourceFolder: string): string | null {
  const meta = metadata ?? {}
  if (meta.imap_archive === false || meta.imap_archive === 'false') return null
  const configured = typeof meta.imap_archive_folder === 'string' && meta.imap_archive_folder.trim()
    ? meta.imap_archive_folder.trim()
    : (process.env.EDIEL_IMAP_ARCHIVE_FOLDER?.trim() || DEFAULT_EDIEL_IMAP_ARCHIVE_FOLDER)
  // Archiving into the folder that is polled would loop the message back.
  return configured.toLowerCase() === sourceFolder.trim().toLowerCase() ? null : configured
}

function alreadyExists(error: unknown): boolean {
  const record = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  return record.serverResponseCode === 'ALREADYEXISTS' || /already ?exists/i.test(String(record.responseText ?? record.message ?? ''))
}

export async function archiveAcknowledgedImapMessage(input: {
  client: ImapArchiveClient
  uid: number
  archiveFolder: string | null
  /** Folders already ensured during this connection. */
  ensured?: Set<string>
}): Promise<ImapArchiveOutcome> {
  if (!input.archiveFolder) return 'disabled'
  try {
    if (!input.ensured?.has(input.archiveFolder)) {
      try { await input.client.mailboxCreate(input.archiveFolder) } catch (error) { if (!alreadyExists(error)) throw error }
      input.ensured?.add(input.archiveFolder)
    }
    const moved = await input.client.messageMove(input.uid, input.archiveFolder, { uid: true })
    if (moved) return 'moved'
    // A false move result: the UID is no longer in the source folder (moved by
    // an earlier run that lost its receipt). Confirm before calling it archived.
    if (input.client.search) {
      const present = await input.client.search({ uid: String(input.uid) }, { uid: true })
      if (Array.isArray(present) && present.includes(input.uid)) return 'failed'
    }
    return 'already_archived'
  } catch {
    return 'failed'
  }
}
