CREATE TABLE gridex_outbound_dispatch.attempts (
    id uuid NOT NULL,
    message_id uuid NOT NULL,
    company_id uuid NOT NULL,
    environment text NOT NULL,
    actor_user_id uuid NOT NULL,
    owner jsonb NOT NULL,
    binding jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    created_xid xid8 DEFAULT pg_current_xact_id() NOT NULL,
    CONSTRAINT attempts_binding_check CHECK ((octet_length((binding)::text) <= 6291456))
);

ALTER TABLE ONLY gridex_outbound_dispatch.attempts FORCE ROW LEVEL SECURITY;
