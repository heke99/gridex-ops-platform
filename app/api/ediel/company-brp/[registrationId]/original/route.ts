import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { COMPANY_BRP_READ_PERMISSIONS, readCompanyBrpOriginal } from '@/lib/ediel/production/brpRegister'
import { signedBrpHeaders, signedBrpHttp } from '@/lib/ediel/production/signedBrpDeclarationHttp'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withProtectedCustomerMask(async function GET(_request: NextRequest, { params }: { params: Promise<{ registrationId: string }> }) {
  return signedBrpHttp([...COMPANY_BRP_READ_PERMISSIONS], async guard => {
    const registrationId = z.string().uuid().parse((await params).registrationId)
    const original = await readCompanyBrpOriginal({ companyId: guard.companyId!, actorUserId: guard.userId }, registrationId)
    return new NextResponse(new Uint8Array(original.bytes), { headers: {
      ...signedBrpHeaders, 'Content-Type': original.mimeType, 'Content-Length': String(original.bytes.length),
      'Content-Disposition': `attachment; filename="balansansvarig-${registrationId}.${original.mimeType === 'application/pdf' ? 'pdf' : 'txt'}"`,
    } })
  })
})
