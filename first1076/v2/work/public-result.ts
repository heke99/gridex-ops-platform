import { sendCompanyEmail } from './lib/email/sendCompanyEmail'
type Result=Awaited<ReturnType<typeof sendCompanyEmail>>
export type OtherFields=Pick<Result,'ok'|'duplicate'|'skipped'|'error'|'senderMode'|'log'>
