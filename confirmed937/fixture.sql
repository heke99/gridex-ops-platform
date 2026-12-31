alter table communication_logs add column complained_at timestamptz;
alter table customer_contracts add document_sha256 text,add snapshot_hash text,add contract_product_version_id uuid;
create table customer_contract_documents(id uuid,company_id uuid,customer_contract_id uuid,document_type text,storage_bucket text,storage_path text,
 mime_type text,archived_at timestamptz,verified_at timestamptz,document_sha256 text,generation_snapshot jsonb);
create table customer_contract_evidence(company_id uuid,customer_contract_id uuid,evidence_type text,captured_at timestamptz,
 evidence_snapshot jsonb,evidence_sha256 text);
create table powers_of_attorney(id uuid,company_id uuid,customer_id uuid,customer_contract_id uuid,status text,source text,revoked_at timestamptz,
 accepted_at timestamptz,document_id uuid,document_path text,fullmakt_snapshot jsonb,evidence_payload jsonb,metadata jsonb);
create table customer_authorization_documents(id uuid,company_id uuid,customer_id uuid,customer_contract_id uuid,
 file_checksum text,mime_type text,status text,document_type text,storage_bucket text,file_path text,metadata jsonb);
create table proof912.signed(binding uuid primary key references proof912.chosen,digest bytea not null);
create table customer_cases(company_id uuid,customer_id uuid,case_type text,status text,customer_contract_id uuid);
