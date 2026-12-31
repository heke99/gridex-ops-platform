// lib/operations/types.ts
import type { Database } from "@/supabase/database.types";

export type CustomerBlockerSeverity = "info" | "warning" | "blocking" | "critical";

export type CustomerBlockerStatus = "open" | "pending_review" | "resolved" | "dismissed" | "cancelled";

export type CustomerBlockerRow = {
  id: string;
  company_id: string;
  customer_id: string;
  customer_site_id: string | null;
  metering_point_id: string | null;
  contract_id: string | null;
  blocker_type: string;
  severity: CustomerBlockerSeverity;
  status: CustomerBlockerStatus;
  title: string;
  description: string | null;
  metadata: Record<string, unknown>;
  created_by: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
};

export type PowerOfAttorneyScope =
  | "supplier_switch"
  | "meter_data"
  | "billing_handoff"
  | "move_out";

export type PowerOfAttorneyStatus =
  | "draft"
  | "sent"
  | "signed"
  // Kundens fångade godkännande innan fullmakten är verifierad.
  | "pending_verification"
  | "expired"
  | "revoked";

export type PowerOfAttorneyRow = {
  id: string;
  // Older projections can omit ownership; callers must qualify it before use.
  company_id?: Database["public"]["Tables"]["powers_of_attorney"]["Row"]["company_id"];
  customer_id: string;
  site_id: string | null;
  scope: PowerOfAttorneyScope;
  status: PowerOfAttorneyStatus;
  signed_at: string | null;
  accepted_at?: string | null;
  valid_from: string | null;
  valid_to: string | null;
  revoked_at?: string | null;
  document_path: string | null;
  reference: string | null;
  notes: string | null;
  scope_summary?: Record<string, unknown> | null;
  signed_scope_snapshot?: unknown;
  legal_snapshot_id?: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

export type AuthorizationDocumentType =
  | "power_of_attorney"
  | "complete_agreement"
  | "grid_invoice_suggested";

export type AuthorizationDocumentStatus = "uploaded" | "active" | "archived" | "suggested";

export type CustomerAuthorizationDocumentRow = {
  id: string;
  company_id: string | null;
  customer_id: string;
  site_id: string | null;
  metering_point_id: string | null;
  customer_contract_id: string | null;
  power_of_attorney_id: string | null;
  replaced_document_id: string | null;
  document_type: AuthorizationDocumentType;
  status: AuthorizationDocumentStatus;
  title: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_size_bytes: number | null;
  storage_bucket: string | null;
  file_path: string;
  file_checksum: string | null;
  upload_idempotency_key: string | null;
  reference: string | null;
  notes: string | null;
  metadata: Record<string, unknown> | null;
  archived_reason: string | null;
  uploaded_at: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

export type CustomerOperationTaskStatus =
  | "open"
  | "in_progress"
  | "blocked"
  | "done"
  // Skrivs av SQL-ägarna för uppsägning, nätavtal och behandlingsbegränsning.
  | "action_required"
  | "completed"
  | "cancelled";

export type CustomerOperationTaskPriority =
  | "low"
  | "normal"
  | "high"
  | "critical"
  | "urgent";

export type CustomerOperationTaskType =
  | "customer_data_review"
  | "power_of_attorney_missing"
  | "power_of_attorney_not_signed"
  | "metering_point_missing"
  | "meter_point_id_missing"
  | "grid_owner_missing"
  | "grid_area_missing"
  | "price_area_missing"
  | "current_supplier_missing"
  | "move_in_date_missing";

export type CustomerOperationTaskRow = {
  id: string;
  company_id?: string | null;
  customer_id: string;
  site_id: string | null;
  metering_point_id: string | null;
  task_type: CustomerOperationTaskType | string;
  status: CustomerOperationTaskStatus;
  priority: CustomerOperationTaskPriority;
  title: string;
  description: string | null;
  assigned_to: string | null;
  due_at: string | null;
  resolved_at: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

export type SupplierSwitchRequestType =
  | "switch"
  | "move_in"
  | "move_out_takeover";

/** Lägen där nätägaren ännu inte har bekräftat bytet. Bara de får bli misslyckade av ett fel på utskicket. */
export const SWITCH_AWAITING_CONFIRMATION: ReadonlySet<string> = new Set(['draft', 'prepared', 'queued', 'submitted', 'manual_followup_required'])
/** Startdatumet bekräftas bara av nätägaren (Z04). Därefter är bytet bekräftat, även om det väntar på en handläggare. */
export const switchAwaitsConfirmation = (request: { status: string; confirmed_start_date?: string | null }) =>
  SWITCH_AWAITING_CONFIRMATION.has(request.status) && !request.confirmed_start_date

/** Orsaken när en nekande kvittens avvisar bytet. Den skiljer kvittensens steg från nätägarens eget nej (Z04N). */
export const switchAckRejectionReason = (family: 'CONTRL' | 'APERAK') => `${family} avvisade Ediel-meddelandet.`
/** Avvisat bara av en kvittens. Behandlingen av kvittensen är inte klar förrän bytet är misslyckat. */
export const switchRejectedByAck = (request: { status: string; confirmed_start_date?: string | null; failure_reason?: string | null }) =>
  request.status === 'rejected' && !request.confirmed_start_date
  && (['CONTRL', 'APERAK'] as const).some((family) => request.failure_reason === switchAckRejectionReason(family))

export type SupplierSwitchRequestStatus =
  | "draft"
  | "queued"
  // Z03 är renderat och bundet till bytet (ediel_bind_switch_original_v1).
  | "prepared"
  | "submitted"
  | "accepted"
  | "rejected"
  | "completed"
  | "failed"
  | "cancellation_requested"
  | "cancellation_sent"
  | "cancelled_before_start"
  | "manual_followup_required";

export type SupplierSwitchRequestRow = {
  id: string;
  company_id?: string | null;
  customer_id: string;
  site_id: string;
  metering_point_id: string;
  power_of_attorney_id: string | null;
  authorization_document_id: string | null;
  contract_id?: string | null;
  customer_contract_id?: string | null;
  readiness_snapshot?: Record<string, unknown> | null;
  readiness_checked_at?: string | null;
  request_type: SupplierSwitchRequestType;
  prodat_variant?: string | null;
  z03_variant?: string | null;
  outbound_z03_message_id?: string | null;
  prodat_reason?: string | null;
  status: SupplierSwitchRequestStatus;
  requested_start_date: string | null;
  current_supplier_id?: string | null;
  current_supplier_name: string | null;
  current_supplier_org_number: string | null;
  current_supplier_ediel_id?: string | null;
  current_supplier_unknown?: boolean | null;
  current_supplier_contract_status?: string | null;
  current_supplier_contract_end_date?: string | null;
  current_supplier_notice_period?: string | null;
  current_supplier_termination_fee?: number | null;
  current_supplier_response_status?: string | null;
  incoming_supplier_name: string;
  incoming_supplier_org_number: string | null;
  grid_owner_id: string | null;
  price_area_code: string | null;
  validation_snapshot: Record<string, unknown>;
  external_reference: string | null;
  inbound_z04_message_id?: string | null;
  confirmed_start_date?: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
  automation_origin: string | null;
  automation_key: string | null;
  metadata?: Record<string, unknown> | null;
  customer_site_id?: string | null;
  paused_at?: string | null;
  paused_by?: string | null;
  pause_reason?: string | null;
  lifecycle_blocked?: boolean | null;
  lifecycle_block_source?: string | null;
  lifecycle_block_id?: string | null;
};

export type SupplierSwitchEventRow = {
  id: string;
  switch_request_id: string;
  event_type: string;
  event_status: string;
  message: string | null;
  payload: Record<string, unknown>;
  created_at: string;
  created_by: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
  archive_reason?: string | null;
};

/** Det som en sida visar av en händelse. Uppgifterna i payload kan ha personnummer och hämtas inte hit. */
export type SupplierSwitchEventListRow = Pick<SupplierSwitchEventRow, 'id' | 'switch_request_id' | 'event_type' | 'event_status' | 'message' | 'created_at'>;

export type SwitchReadinessIssueCode =
  | "switch_contract_missing"
  | "switch_start_date_invalid"
  | "power_of_attorney_missing"
  | "power_of_attorney_not_signed"
  | "metering_point_missing"
  | "meter_point_id_missing"
  | "grid_owner_missing"
  | "grid_area_missing"
  | "price_area_missing"
  | "current_supplier_missing"
  | "move_in_date_missing";

export type SwitchReadinessIssue = {
  code: SwitchReadinessIssueCode;
  title: string;
  description: string;
  priority: CustomerOperationTaskPriority;
  taskType: CustomerOperationTaskType;
};

export type SwitchReadinessResult = {
  customerId: string;
  siteId: string;
  siteName: string;
  candidateMeteringPointId: string | null;
  latestPowerOfAttorneyId: string | null;
  /** Avtalen som den valda fullmakten är bunden till. */
  powerOfAttorneyContractIds?: string[];
  isReady: boolean;
  issues: SwitchReadinessIssue[];
};
