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
