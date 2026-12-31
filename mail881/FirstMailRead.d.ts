// Förslag för serverns läsmodell. Endast typer. Ingen körbar åtgärd.
// Vald organisation och användare kommer från sessionen.
// Id:n i begäran är urval som måste bevisas i databasen, aldrig behörighet.
type Selection =
  | { kind: 'signature'; customerId: string; contractId: string; signatureRequestId: string }
  | { kind: 'grid_owner'; customerId: string; siteId: string; requestId: string; requestType: string; contactType: string }

type Unavailable = {
  status: 'unavailable' | 'needs_review' | 'decision_pending' | 'delivery_unknown' | 'already_accepted'
  approvedByRead: false
  queuedByRead: false
  sentByRead: false
}

type Content = {
  from: string
  to: string
  replyTo: string | null
  subjectText: string
  textVersion: string | null
  htmlAsInertText: string | null
  attachments: ReadonlyArray<{ kindLabel: string; versionLabel: string; sizeBytes: number }>
}

type Preview = {
  status: 'preview'
  approvedByRead: false
  queuedByRead: false
  sentByRead: false
  companyName: string
  customerNumber: string
  siteLabel: string
  createdAt: string
  queueState: 'held_for_first_mail'
  content: Content
  otherHeldCount: number
  reviewRef: string // tillfällig, slumpmässig, bunden till privat serverunderlag och session
} & (
  | { kind:'signature'; channel:'customer_email'; emailType:'contract.signature_requested';
      contractNumber:string; contractVersion:string; expiresAt:string }
  | { kind:'grid_owner'; channel:'manual_email'; gridOwnerName:string; gridOwnerEdielId:string;
      caseReference:string; periodLabel:string|null; purposeLabel:string; contactTypeLabel:string; poaStatusLabel:string }
)

// Ska aldrig serialiseras till klienten. Ingen kopia av mejltext, token eller bilagor.
type PrivateReviewBinding = {
  userId:string
  companyId:string
  ownerBindingId:string
  selection:Selection
  outboxId:string
  priorDecisionId:string|null
  mailBasisSha256:string
  businessScopeSha256:string
  displayedVersionSha256:string
  expiresAt:string
}

type InspectOnly = (selection:Selection) => Promise<Unavailable | Preview>
