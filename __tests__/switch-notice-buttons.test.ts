import { describe, expect, it } from 'vitest'
import { canGiveSwitchNotice, canSendChangedDetails, plainMessageName, switchNoticeLabel } from '@/lib/operations/switchNotice'

const sent = { direction: 'outbound', message_code: 'Z03', status: 'sent', message_sent_at: '2027-01-10T10:00:00Z' }
const draft = { ...sent, status: 'prepared', message_sent_at: null }
describe('knapparna i bytesärendet', () => {
  it('knappen heter efter ärendets typ', () => {
    expect(switchNoticeLabel('switch')).toBe('Anmäl leverantörsbyte')
    expect(switchNoticeLabel('move_in')).toBe('Anmäl inflyttning')
    expect(switchNoticeLabel('move_out_takeover')).toBe('Anmäl inflyttning')
  })
  it('anmälan visas medan något återstår att göra', () => {
    expect(canGiveSwitchNotice({ status: 'queued' }, [])).toBe(true)
    expect(canGiveSwitchNotice({ status: 'prepared' }, [draft])).toBe(true)
  })
  it.each([['skickad', { status: 'submitted' }, [sent]], ['redan på väg', { status: 'queued' }, [{ ...draft, status: 'sending' }]], ['nekad', { status: 'rejected' }, []], ['klar', { status: 'completed' }, []],
    ['pausad', { status: 'queued', paused_at: '2027-01-01' }, []], ['stoppad efter ånger', { status: 'queued', lifecycle_blocked: true }, []], ['bekräftad', { status: 'queued', confirmed_start_date: '2027-02-01' }, []]] as const)(
    'anmälan göms när den är %s', (_, request, messages) => { expect(canGiveSwitchNotice(request as never, [...messages])).toBe(false) })
  it('ändrade uppgifter kräver en bekräftad leverans', () => {
    expect(canSendChangedDetails({ status: 'accepted', confirmed_start_date: '2027-02-01' })).toBe(true)
    expect(canSendChangedDetails({ status: 'submitted', confirmed_start_date: null })).toBe(false)
    expect(canSendChangedDetails({ status: 'accepted', confirmed_start_date: '2027-02-01', lifecycle_blocked: true } as never)).toBe(false)
  })
  it('meddelanden visas utan kod', () => {
    for (const [message_family, message_code] of [['PRODAT', 'Z03'], ['PRODAT', 'Z05'], ['APERAK', 'APERAK'], ['CONTRL', 'CONTRL'], ['UTILTS', 'E66'], ['PRODAT', 'Z99']])
      expect(plainMessageName({ message_family, message_code })).not.toMatch(/Z\d|PRODAT|APERAK|CONTRL|UTILTS|E66/)
  })
})
