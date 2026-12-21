import { isProdatEnergySharingToken } from '@/lib/ediel/rulebook/prodatEnergySharingSubtype'
import {resolveCanonicalProdatRuntimeProfile} from '@/lib/ediel/rulebook/prodatRuntimeProfileRegistry'
import { resolveProdatDateInputs } from '@/lib/ediel/prodat/render/dateSegments'
import { prodatDate203 } from '@/lib/ediel/prodat/render/dates'
// lib/ediel/prodat/render/validate.ts

import type { ProdatEngineProductionContext, ProdatEngineValidationIssue } from '@/lib/ediel/prodat/types'
import { compactProdatReference, sanitizeProdatText } from '@/lib/ediel/prodat/render/segments'

export function validateProdatContext(context: ProdatEngineProductionContext): ProdatEngineValidationIssue[] {
  const issues: ProdatEngineValidationIssue[] = []
  if (!sanitizeProdatText(context.senderEdielId)) {
    issues.push({
      severity: 'error',
      code: 'prodat_engine_sender_missing',
      title: 'Avsändare saknas',
      description: 'PRODAT engine kräver senderEdielId innan EDIFACT kan renderas.',
    })
  }
  if (!sanitizeProdatText(context.receiverEdielId)) {
    issues.push({
      severity: 'error',
      code: 'prodat_engine_receiver_missing',
      title: 'Mottagare saknas',
      description: 'PRODAT engine kräver receiverEdielId innan EDIFACT kan renderas.',
    })
  }
  // S-profilen (S19, P 27.A) har V-profilens fältkrav i registret (Z13S = Z13V, Z18S = Z18V);
  // undertypen och dagen prövas av den kanoniska policyn, inte här.
  const reason = context.reasonForTransaction ?? context.contractClosureReason
  const profile = resolveCanonicalProdatRuntimeProfile({code:context.code,subtypeOrReasonCode:isProdatEnergySharingToken(context.code,reason) ? 'V' : reason,version:'26A'})
  if (profile?.requiresMeterPoint !== false && !sanitizeProdatText(context.meterPointId)) {
    issues.push({
      severity: 'error',
      code: 'prodat_engine_metering_point_missing',
      title: 'Anläggnings-id saknas',
      description: 'PRODAT engine kräver mätpunkt/anläggnings-id till LIN.',
    })
  }
  if (!context.bgmReference.trim()) {
    issues.push({
      severity: 'error',
      code: 'prodat_engine_bgm_reference_missing',
      title: 'Meddelande-id saknas',
      description: 'PRODAT engine kräver BGM/1004.',
    })
  }
  if (!compactProdatReference(context.transactionReference, 35)) {
    issues.push({
      severity: 'error',
      code: 'prodat_engine_case_reference_missing',
      title: 'Ärendereferens saknas',
      description: 'PRODAT engine kräver RFF+LI för PRODAT-ärendet.',
    })
  }

  if (context.code === 'Z13') {
    const reason = sanitizeProdatText(context.reasonForTransaction).toUpperCase()
    const isHistoricalRequest = reason === 'S18' || reason === 'VH' || reason === 'Z13VH'
    const hasEndUserIdentity = Boolean(sanitizeProdatText(context.customerId) && sanitizeProdatText(context.customerName))

    if (!hasEndUserIdentity) {
      issues.push({
        severity: 'error',
        code: 'prodat_z13_end_user_missing',
        title: 'Slutkund saknas för Z13',
        description: 'PRODAT Z13 ska innehålla SG17 NAD+UD med både kund-id och namn. Systemet ska inte skicka historisk eller löpande mätvärdesbegäran utan identifierbar kund.',
      })
    }

    const dates = resolveProdatDateInputs(context.code, isHistoricalRequest ? 'VH' : 'V', context)
    if (isHistoricalRequest && !prodatDate203(dates.reportStartDate)) {
      issues.push({
        severity: 'error',
        code: 'prodat_z13vh_report_start_missing',
        title: 'Rapportstart saknas för Z13VH',
        description: 'PRODAT Z13VH ska innehålla DTM+90 med historiskt rapportstartdatum.',
      })
    }

    if (isHistoricalRequest && !prodatDate203(dates.reportEndDate)) {
      issues.push({
        severity: 'error',
        code: 'prodat_z13vh_report_end_missing',
        title: 'Rapportslut saknas för Z13VH',
        description: 'PRODAT Z13VH ska innehålla DTM+91 med historiskt rapportslutdatum.',
      })
    }
  }

  if (context.code === 'Z18') {
    const hasEndUserIdentity = Boolean(sanitizeProdatText(context.customerId) || sanitizeProdatText(context.customerName))
    const hasPermissionId = Boolean(sanitizeProdatText(context.permissionId) || sanitizeProdatText(context.powerOfAttorneyReference))
    const hasEndReason = Boolean(sanitizeProdatText(context.permissionEndReason))
    const hasEndDate = Boolean(prodatDate203(context.permissionEndDate))

    if (!hasEndUserIdentity) {
      issues.push({
        severity: 'error',
        code: 'prodat_z18_end_user_missing',
        title: 'Slutkund saknas för Z18',
        description: 'PRODAT Z18 ska innehålla SG17 NAD+UD. I produktion måste slutkund kopplas från aktivt tillstånd/kund innan avslutsbegäran skickas.',
      })
    }

    if (!hasPermissionId) {
      issues.push({
        severity: 'error',
        code: 'prodat_z18_permission_id_missing',
        title: 'Tillståndets id saknas för Z18',
        description: 'PRODAT Z18 ska innehålla RFF+Z09 med tillståndets id. Systemet ska inte gissa detta i produktion.',
      })
    }

    if (!hasEndReason) {
      issues.push({
        severity: 'error',
        code: 'prodat_z18_end_reason_missing',
        title: 'Avslutsorsak saknas för Z18',
        description: 'PRODAT Z18 ska innehålla CCI++Z25/CAV med orsak till att tillståndet upphör.',
      })
    }

    if (!hasEndDate) {
      issues.push({
        severity: 'error',
        code: 'prodat_z18_end_date_missing',
        title: 'Sluttid saknas för Z18',
        description: 'PRODAT Z18 ska innehålla DTM+164 med tidpunkt då tjänsten/rapporteringen upphör.',
      })
    }
  }
  return issues
}
