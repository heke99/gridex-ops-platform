// Environment for the product's Ediel SMTP path against the owned local mail infrastructure.
// The sender chain itself is the product's normal-switch Z03 fixture (real owners, real queued outbox row).
import {HOST, SMTPS, OUT_ADDRESS} from './natMailFixture'

export function configureEdielSmtpEnv(port: number = SMTPS, stub: (k: string, v: string) => void) {
  // The Ediel path requires user and from to equal the shared mailbox address. GreenMail runs with auth disabled
  // (its configured-user logins cannot contain '@'); TLS verification is unchanged.
  for (const [k, v] of Object.entries({EDIEL_EMAIL_PROVIDER: 'strato', EDIEL_SMTP_HOST: HOST, EDIEL_SMTP_PORT: String(port),
    EDIEL_SMTP_SECURE: 'true', EDIEL_SMTP_USER: OUT_ADDRESS, EDIEL_SMTP_FROM: OUT_ADDRESS, EDIEL_SMTP_PASS: 'outpw',
    EDIEL_SHARED_MAILBOX_ADDRESS: OUT_ADDRESS, EDIEL_APP_DKIM_ENABLED: 'false', EDIEL_SMTP_REPLY_TO: OUT_ADDRESS})) stub(k, v)
}
