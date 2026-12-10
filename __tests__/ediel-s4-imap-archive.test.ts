// ediel-s4: IMAP-arkivering efter durabel lagring och Seen, idempotent
import { afterEach, describe, expect, it, vi } from 'vitest'
import { archiveAcknowledgedImapMessage, DEFAULT_EDIEL_IMAP_ARCHIVE_FOLDER, resolveImapArchiveFolder } from '@/lib/inbound-mail/imapArchive'

function fakeImap(initial: number[]) {
  const inbox = new Set(initial)
  const archive = new Set<number>()
  const folders = new Set<string>(['INBOX'])
  return {
    inbox, archive, folders, creates: 0,
    async mailboxCreate(path: string) {
      this.creates += 1
      if (folders.has(path)) throw Object.assign(new Error('Mailbox already exists'), { serverResponseCode: 'ALREADYEXISTS' })
      folders.add(path)
    },
    async messageMove(uid: number | string, destination: string) {
      if (!folders.has(destination)) throw new Error('TRYCREATE')
      if (!inbox.delete(Number(uid))) return false
      archive.add(Number(uid))
      return { uidMap: new Map([[Number(uid), Number(uid)]]) }
    },
    async search(query: { uid: string }) { return inbox.has(Number(query.uid)) ? [Number(query.uid)] : [] },
  }
}

afterEach(() => vi.unstubAllEnvs())

describe('Steg 4: processed IMAP messages are archived, not kept forever', () => {
  it('moves the message once and is idempotent on a repeated run', async () => {
    const client = fakeImap([7, 8])
    const ensured = new Set<string>()
    expect(await archiveAcknowledgedImapMessage({ client, uid: 7, archiveFolder: 'Ediel-arkiv', ensured })).toBe('moved')
    expect(await archiveAcknowledgedImapMessage({ client, uid: 7, archiveFolder: 'Ediel-arkiv', ensured })).toBe('already_archived')
    expect([...client.inbox]).toEqual([8])
    expect([...client.archive]).toEqual([7])
    expect(client.creates).toBe(1)
  })

  it('reuses an existing archive folder from an earlier connection', async () => {
    const client = fakeImap([3]); client.folders.add('Ediel-arkiv')
    expect(await archiveAcknowledgedImapMessage({ client, uid: 3, archiveFolder: 'Ediel-arkiv', ensured: new Set() })).toBe('moved')
  })

  it('reports failure, without claiming archived, when the message is still in the source folder', async () => {
    const client = fakeImap([5])
    client.messageMove = async () => false
    expect(await archiveAcknowledgedImapMessage({ client, uid: 5, archiveFolder: 'Ediel-arkiv', ensured: new Set() })).toBe('failed')
    client.messageMove = async () => { throw new Error('NO [CANNOT]') }
    expect(await archiveAcknowledgedImapMessage({ client, uid: 5, archiveFolder: 'Ediel-arkiv', ensured: new Set() })).toBe('failed')
  })

  it('resolves the folder from mailbox metadata, env or default, and never archives into the polled folder', () => {
    expect(resolveImapArchiveFolder({}, 'INBOX')).toBe(DEFAULT_EDIEL_IMAP_ARCHIVE_FOLDER)
    vi.stubEnv('EDIEL_IMAP_ARCHIVE_FOLDER', 'Arkiv/Ediel')
    expect(resolveImapArchiveFolder({}, 'INBOX')).toBe('Arkiv/Ediel')
    expect(resolveImapArchiveFolder({ imap_archive_folder: 'Behandlat' }, 'INBOX')).toBe('Behandlat')
    expect(resolveImapArchiveFolder({ imap_archive: false }, 'INBOX')).toBeNull()
    expect(resolveImapArchiveFolder({ imap_archive_folder: 'inbox' }, 'INBOX')).toBeNull()
  })
})
