export type ContractType =
  | "fixed"
  | "variable_monthly"
  | "variable_hourly"
  | "variable_quarterly"
  | "portfolio"
  | "mixed";

export type GreenFeeMode = "none" | "sek_month" | "ore_per_kwh";

export type ContractEnergyDirection = "consumption" | "production";

export type CustomerContractTerminationReason =
  | "switch_supplier"
  | "stop_supply"
  | "move_out"
  | "manual_override"
  | "other"
  // Skrivs av SQL: leveransslut, ånger och kundens egen begäran.
  | "supplier_switch"
  | "supply_end"
  | "customer_withdrawal"
  | "customer_request";

export type ContractOfferStatus = "draft" | "active" | "inactive";

export type ContractLifecycleStatus =
  | "draft"
  | "ready"
  | "published"
  | "paused"
  | "expired"
  | "closed"
  | "archived"
  | "superseded";

export type ContractPublicationChannel = "internal" | "website" | "api";

export type ContractChannelStatus =
  | "missing"
  | "draft"
  | "active"
  | "paused"
  | "unpublished"
  | "ended"
  | "archived";

export type ContractChannelReadiness = {
  ready: boolean;
  blockers: Array<{
    code: string;
    message: string;
  }>;
};

export type CustomerContractStatus =
  | "draft"
  | "pending_signature"
  | "signature_failed"
  | "signed"
  | "active"
  | "terminated"
  | "cancelled"
  | "expired";

export type ContractOfferRow = {
  id: string;
  contract_offer_id: string;
  company_id: string;
  assignment_id: string | null;
  name: string;
  slug: string;
  status: ContractOfferStatus;
  offer_status: ContractOfferStatus;
  lifecycle_status: ContractLifecycleStatus;
  assignment_status: "active" | "paused" | "ended" | "missing";
  version_series_id?: string | null;
  supersedes_offer_id?: string | null;
  superseded_at?: string | null;
  version_number?: number | null;
  contract_product_id?: string | null;
  contract_product_version_id?: string | null;
  legal_bundle_version_id?: string | null;
  canonical_product_code?: string | null;
  canonical_product_status?: string | null;
  canonical_version_number?: number | null;
  canonical_version_status?: string | null;
  canonical_content_sha256?: string | null;
  currently_sellable: boolean;
  internally_sellable_now: boolean;
  website_available_now: boolean;
  api_available_now: boolean;
  internal_sales_allowed: boolean;
  website_publication_allowed: boolean;
  api_publication_allowed: boolean;
  internal_channel_status: ContractChannelStatus;
  website_channel_status: ContractChannelStatus;
  api_channel_status: ContractChannelStatus;
  internal_channel_valid_from: string | null;
  internal_channel_valid_to: string | null;
  website_channel_valid_from: string | null;
  website_channel_valid_to: string | null;
  api_channel_valid_from: string | null;
  api_channel_valid_to: string | null;
  active_publication_version_count: number;
  internal_readiness: ContractChannelReadiness;
  website_readiness: ContractChannelReadiness;
  api_readiness: ContractChannelReadiness;
  readiness?: { status?: string; can_publish?: boolean; blockers?: string[] } | null;
  deletion_preview?: {
    ok?: boolean;
    can_delete?: boolean;
    deletable?: boolean;
    has_business_usage?: boolean;
    requires_archive?: boolean;
    requires_unpublish?: boolean;
    result_mode?: "delete" | "archive_only";
    business_blockers?: Record<string, number>;
    business_references?: Record<string, number>;
    removable_system_dependencies?: Record<string, number>;
    system_references?: Record<string, number>;
    shared_or_unsafe_dependencies?: Record<string, number | boolean | string>;
    foreign_key_blockers?: {
      count?: number;
      items?: Array<{
        constraint?: string;
        relation?: string;
        column?: string;
        rows?: number;
        delete_rule?: string;
      }>;
    };
    canonical_mapping_complete?: boolean;
    legacy_cleanup_supported?: boolean;
    recommended_action?: string;
    reason_codes?: string[];
  } | null;
  contract_type: ContractType;
  energy_direction: ContractEnergyDirection;
  customer_type?: "private" | "business" | "both";
  campaign_name: string | null;
  campaign_code?: string | null;
  campaign_version?: string | null;
  price_version?: string | null;
  terms_version?: string | null;
  offer_version?: string | null;
  terms_document_url?: string | null;
  version_snapshot?: Record<string, unknown> | null;
  max_customers?: number | null;
  discount_value?: number | null;
  discount_unit?: string | null;
  discount_months?: number | null;
  discount_calculation_base?: string | null;
  discount_starts_on_mode?: string | null;
  start_fee_sek?: number | null;
  admin_fee_sek?: number | null;
  break_fee_sek?: number | null;
  vat_rate?: number | null;
  description: string | null;
  fixed_price_ore_per_kwh: number | null;
  spot_markup_ore_per_kwh: number | null;
  variable_fee_ore_per_kwh: number | null;
  monthly_fee_sek: number | null;
  green_fee_mode: GreenFeeMode;
  green_fee_value: number | null;
  default_binding_months: number | null;
  default_notice_months: number | null;
  automatic_renewal?: boolean | null;
  automatic_renewal_term_months?: number | null;
  power_of_attorney_required?: boolean | null;
  power_of_attorney_mode?: "always_required" | "required_when_information_missing" | "not_required" | null;
  invoice_fee_sek?: number | null;
  price_plan_id?: string | null;
  price_plan_version_id?: string | null;
  price_book_id?: string | null;
  commercial_snapshot?: Record<string, unknown> | null;
  optional_fee_lines: Array<Record<string, unknown>> | null;
  is_active: boolean;
  valid_from: string | null;
  valid_to: string | null;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
  created_by: string | null;
  updated_by: string | null;
};

export type CustomerContractRow = {
  id: string;
  company_id?: string | null;
  customer_id: string;
  site_id: string | null;
  customer_site_id?: string | null;
  metering_point_id?: string | null;
  contract_offer_id: string | null;
  public_contract_offer_id?: string | null;
  contract_product_id?: string | null;
  contract_product_version_id?: string | null;
  contract_publication_version_id?: string | null;
  price_plan_id?: string | null;
  price_plan_version_id?: string | null;
  price_book_id?: string | null;
  legal_bundle_version_id?: string | null;
  offer_reference?: string | null;
  commercial_snapshot?: Record<string, unknown> | null;
  legal_snapshot?: Record<string, unknown> | null;
  document_sha256?: string | null;
  locked_at?: string | null;
  legal_versions_snapshot?: Array<Record<string, unknown>> | null;
  signature_snapshot?: Record<string, unknown> | null;
  signature_snapshot_sha256?: string | null;
  signed_ip_hash?: string | null;
  signed_user_agent?: string | null;
  withdrawal_deadline_at?: string | null;
  source_type:
    | "catalog"
    | "manual_override"
    | "manual"
    | "admin"
    | "api"
    | "external_website"
    | "website_application"
    | "website_application_review"
    | "customer_portal"
    | "import"
    | "migration"
    | "system"
    | null;
  status: CustomerContractStatus;
  contract_name: string;
  contract_type: ContractType;
  energy_direction: ContractEnergyDirection;
  campaign_name: string | null;
  campaign_code?: string | null;
  campaign_version?: string | null;
  price_version?: string | null;
  terms_version?: string | null;
  contract_version?: string | null;
  signed_version?: string | null;
  terms_signed_version?: string | null;
  version_snapshot?: Record<string, unknown> | null;
  start_status?: string | null;
  old_supplier_start_at?: string | null;
  grid_owner_confirmed_start_at?: string | null;
  ediel_confirmed_start_at?: string | null;
  export_blocked?: boolean | null;
  export_block_reason?: string | null;
  price_snapshot?: Record<string, unknown> | null;
  campaign_snapshot?: Record<string, unknown> | null;
  billing_ready_status?: string | null;
  billing_blocker_reasons?: Array<Record<string, unknown>> | null;
  withdrawal_requested_at?: string | null;
  rejected_reason?: string | null;
  discount_value?: number | null;
  discount_unit?: string | null;
  /** Whole months the per-customer discount lasts (owner decision 2026-12-19); read with select("*"). */
  discount_months?: number | null;
  start_fee_sek?: number | null;
  admin_fee_sek?: number | null;
  break_fee_sek?: number | null;
  vat_rate?: number | null;
  fixed_price_ore_per_kwh: number | null;
  spot_markup_ore_per_kwh: number | null;
  variable_fee_ore_per_kwh: number | null;
  monthly_fee_sek: number | null;
  invoice_fee_sek?: number | null;
  green_fee_mode: GreenFeeMode;
  green_fee_value: number | null;
  binding_months: number | null;
  notice_months: number | null;
  /** AVT-015 (migration 20261231620000): notice period in days; at most one of notice_days and notice_months is set. */
  notice_days?: number | null;
  /** Avtalsmallar step D (migration 20261231740000): the person signing a business contract; no BankID or ID check. */
  business_representative_name?: string | null;
  /** Optional 12-digit personal number of the business representative; only with a name. */
  business_representative_personal_number?: string | null;
  optional_fee_lines: Array<Record<string, unknown>> | null;
  starts_at: string | null;
  expected_start_at?: string | null;
  confirmed_start_at?: string | null;
  actual_start_at?: string | null;
  confirmed_start_date?: string | null;
  actual_start_date?: string | null;
  start_date_source?: string | null;
  invoice_recipient?: string | null;
  invoice_email?: string | null;
  invoice_reference?: string | null;
  billing_street?: string | null;
  billing_postal_code?: string | null;
  billing_city?: string | null;
  billing_country?: string | null;
  billing_address_same_as_site?: boolean | null;
  billing_level?: string | null;
  consolidated_invoice?: boolean | null;
  ends_at: string | null;
  signed_at: string | null;
  termination_notice_date: string | null;
  termination_reason: CustomerContractTerminationReason | null;
  auto_renew_enabled: boolean;
  auto_renew_term_months: number | null;
  override_reason: string | null;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
  created_by: string | null;
  updated_by: string | null;
};

export type CustomerContractEventType =
  | "created"
  | "signature_requested"
  | "signature_failed"
  | "signature_retry_requested"
  | "signed"
  | "activated"
  | "updated"
  | "termination_notice_received"
  | "terminated"
  | "cancelled"
  | "note"
  // Leverantörens egen uppsägning av ett uttagsavtal (J03, T26).
  | "supplier_termination_withdrawal";

export type CustomerContractEventRow = {
  id: string;
  company_id?: string | null;
  customer_contract_id: string;
  customer_id: string;
  event_type: CustomerContractEventType;
  happened_at: string;
  note: string | null;
  metadata: Record<string, unknown> | null;
  actor_user_id: string | null;
  created_at: string;
};
