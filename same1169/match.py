def compare(pg,ts,g):
 def same(record,wanted,keys):
  for key in keys.split():
   assert record[key]==wanted[key],key
 assert ts['oldCount']==172 and g['companyId']==ts['company'] and g['actorUserId']==ts['viewer']
 assert ts['owner']['id']==pg['owner'] and ts['source']['sourceSha256']==pg['hash']
 assert ts['card']['production_mailbox']==ts['mailbox']['email_address']
 same(pg['mailbox'],ts['mailbox'],'id company_id environment is_active email_address')
 same(pg['registry'],dict(id=ts['source']['routeId'],actor_id=ts['source']['actorId'],registry_market=ts['source']['market'],
     communication_address=ts['source']['wire']['address'],subaddress=ts['source']['wire']['subaddress'],
     interchange_party_id=ts['source']['wire']['interchangePartyId'],party_id=ts['source']['wire']['partyId']),
     'id actor_id registry_market communication_address subaddress interchange_party_id party_id')
 for k in ('profiles','channels','actors','targets'): assert len(pg[k])==len(ts[k])
 for actor in ts['actors']:
  p=next(x for x in pg['actors'] if x['id']==actor['id'])
  same(p,actor,'id company_id environment is_active actor_ediel_id ediel_id actor_role mailbox receiver_subaddress sender_subaddress_prodat')
 for ch in ts['channels']:
  p=next(x for x in pg['channels'] if x['id']==ch['id'])
  same(p,ch,'id company_id is_active environment_type grid_owner_id target_email')
 for profile in ts['profiles']:
  p=next(x for x in pg['profiles'] if x['id']==profile['id'])
  same(p,profile,'id company_id environment communication_route_id actor_setting_id sender_ediel_id mailbox_id mailbox receiver_source receiver_ediel_id application_reference is_enabled is_active message_family production_mode encryption_mode tls_required')
  if profile['receiver_ediel_id']:
   same(p,profile,'receiver_sub_address receiver_subaddress smtp_to receiver_email receiver_certificate_id route_version message_code')
   assert p['sender_subaddress'] is None and p['receiver_message_subaddress'] is None
 for target in ts['targets']:
  p=next(x for x in pg['targets'] if x['role']==target['role'])
  same(p,target,'company registry actor family role setting sender receiver subaddress address code codes live approver')
  assert p['sender']==ts['card']['production_ediel_id']
  assert p['receiver']==ts['owner']['ediel_id'] and p['address']==ts['source']['wire']['address']
  assert target['unb']==target['sender']+':ZZ:'
 for ev in g['events']:
  v=ev['metadata']['previewMetadata'];x=v['selection']
  p=next(xp for xp in ts['profiles'] if xp['id']==x['routeProfileId'])
  assert v['productionRouteProfileId']==p['id']==v['productionProdatRouteProfileId']
  assert v['edielId']==p['sender_ediel_id'] and v['senderSubAddress'] is None
  assert p['mailbox_id']==v['productionMailboxId'] and p['receiver_subaddress']==v['receiverSubAddress']
  assert str(p['route_version'])==x['routeVersion'] and x['actorRole']==p['attestedRole']
 print('PASS same TS fixture inputs and exported bindings. Sender, owner, EL registry, addresses, settings, channels, mailbox, certificate ID, profiles.')
