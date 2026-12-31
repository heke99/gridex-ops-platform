ALTER TABLE ediel_route_profiles ADD COLUMN business_code text, ADD COLUMN tls_required boolean, ADD COLUMN encryption_mode text,
 ADD COLUMN transport_security_mode text, ADD COLUMN signing_mode text, ADD COLUMN certificate_required boolean, ADD COLUMN direction text,
 ADD COLUMN valid_from timestamptz, ADD COLUMN valid_to timestamptz, ADD COLUMN sender_subaddress text, ADD COLUMN sender_sub_address text, ADD COLUMN receiver_sub_address text,
 ADD COLUMN smtp_to text, ADD COLUMN receiver_email text, ADD COLUMN message_standard text, ADD COLUMN payload_format text;
ALTER TABLE communication_routes ADD COLUMN route_scope text;
UPDATE communication_routes SET route_scope='ediel_ack' WHERE id=uid(14);
UPDATE ediel_route_profiles SET tls_required=true,encryption_mode='none',transport_security_mode='unencrypted',direction='outbound',receiver_email='u@example.invalid',message_standard='edifact',payload_format='edifact' WHERE id=uid(24);
