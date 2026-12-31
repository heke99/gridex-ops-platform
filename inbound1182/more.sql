 AND NOT EXISTS (SELECT FROM targets t WHERE NOT EXISTS (
   SELECT FROM public.ediel_route_profiles p JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id
    WHERE p.company_id=$2 AND p.id=t.profile_id AND p.message_family='EDIEL_ACK' AND p.metadata->>'replyFamily'='UTILTS'
     AND cr.route_scope='ediel_ack' AND p.environment='production' AND cr.environment_type='production'
     AND p.is_active AND p.is_enabled AND cr.is_active AND p.is_production_ready AND p.production_mode='live'
     AND NOT coalesce(p.is_test_route,false) AND p.message_standard='edifact' AND p.payload_format='edifact'
     AND (p.direction IS NULL OR p.direction='outbound') AND coalesce(p.signing_mode,'none')='none'
     AND p.certificate_required IS NOT TRUE AND p.certificate_id IS NULL AND p.receiver_certificate_id IS NULL
     AND p.receiver_ediel_id=t.receiver AND cr.target_email=t.address
     AND (nullif(p.smtp_to,'') IS NULL OR p.smtp_to=t.address) AND (nullif(p.receiver_email,'') IS NULL OR p.receiver_email=t.address)
     AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
     AND p.sender_ediel_id=gridex_ediel_technical_ack.reply_sender_v1($2,'UTILTS')->>'sender'
     AND nullif(coalesce(p.sender_sub_address,''),'') IS NULL AND nullif(coalesce(p.sender_subaddress,''),'') IS NULL
     AND nullif(coalesce(p.receiver_sub_address,''),'') IS NULL AND nullif(coalesce(p.receiver_subaddress,''),'') IS NULL
     AND gridex_ediel_technical_ack.reply_reference_matches_v1(p,cr.target_email,NULL,'UTILTS')))
 AND NOT EXISTS (SELECT FROM targets GROUP BY receiver HAVING count(*)<>1)
