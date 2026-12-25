import { EventEmitter } from 'node:events'
import { OPS_ADDRESS } from './supplyReceptionStack'

type Search = { uid?: string; seen?: boolean }
type Letter = { uid: number; source: Buffer; internalDate: Date }

export const inbox = {
  letters: [] as Letter[],
  seen: new Set<number>(),
  archived: [] as number[],
  interrupted: 0,
  offline: false,
  deliver(wire: string) {
    const uid = this.letters.length + 1
    const source = Buffer.from(['From: sender@example.invalid', 'To: ' + OPS_ADDRESS, 'Subject: Test',
      'Message-ID: <week-' + uid + '@example.invalid>', 'Content-Type: text/plain; charset=utf-8', '', wire].join('\r\n'))
    this.letters.push({ uid, source, internalDate: new Date() })
    return uid
  },
  duplicate(original: number) {
    const uid = this.letters.length + 1
    this.letters.push({ uid, source: Buffer.from(this.letters[original - 1].source), internalDate: new Date() })
    return uid
  },
}

// Behåll både lästa och flyttade brev för avstämningen. UID återanvänds aldrig.
export class ImapFlow extends EventEmitter {
  async connect() {
    if (inbox.offline) throw new Error('IMAP connection refused')
  }
  get mailbox() { return { uidValidity: BigInt(7), path: 'INBOX', uidNext: inbox.letters.length + 1 } }
  async getMailboxLock() { return { release: () => undefined } }
  async search(query: Search) {
    const [from, to] = (query.uid || '1:4294967295').split(':').map(Number)
    return inbox.letters.map(m => m.uid).filter(uid => uid >= from && uid <= to && !inbox.archived.includes(uid)
      && (query.seen !== false || !inbox.seen.has(uid)))
  }
  async fetchOne(ref: string) {
    const uid = Number(ref)
    if (inbox.interrupted === uid) {
      inbox.interrupted = 0
      throw new Error('IMAP stream interrupted')
    }
    const letter = inbox.letters.find(m => m.uid === uid)
    if (!letter || inbox.archived.includes(uid)) return false
    return { ...letter, flags: new Set(inbox.seen.has(uid) ? ['\\Seen'] : []) }
  }
  async *fetch(query: Search) {
    for (const uid of await this.search(query)) yield await this.fetchOne(String(uid))
  }
  async messageFlagsAdd(uid: number) { inbox.seen.add(uid); return true }
  async mailboxCreate() { return { created: true } }
  async messageMove(uid: number) { inbox.archived.push(uid); return { uidMap: new Map() } }
  async logout() {}
}
