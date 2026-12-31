CREATE TABLE public.platform_actor_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid NOT NULL,
    actor_role text NOT NULL,
    role_source text DEFAULT 'companies_xml'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.platform_actor_identifiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid NOT NULL,
    identifier_type text NOT NULL,
    identifier_value text NOT NULL,
    id_code_qualifier text,
    id_code_responsible text,
    source text DEFAULT 'companies_xml'::text NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    valid_from date,
    valid_to date,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.platform_actor_import_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source text NOT NULL,
    import_type text DEFAULT 'companies_xml'::text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    records_seen integer DEFAULT 0 NOT NULL,
    records_upserted integer DEFAULT 0 NOT NULL,
    records_failed integer DEFAULT 0 NOT NULL,
    safe boolean DEFAULT true NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    created_by uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    error_log jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT platform_actor_import_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'completed_with_warnings'::text, 'failed'::text, 'cancelled'::text])))
);
