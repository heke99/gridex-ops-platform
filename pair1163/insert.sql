-- Private PG17 exercise only, append after check.sql in a fresh, isolated joint1162 test transaction.
DO $$
BEGIN
 IF to_regclass('public.companies') IS NOT NULL OR inet_server_addr() IS NOT NULL OR
    NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname='proven')
 THEN RAISE EXCEPTION 'isolated pg_temp.proven exercise only'; END IF;
END $$;
CREATE TEMP TABLE pair1163 AS SELECT d AS g FROM jsonb_array_elements($events$[
  {
    "companyId": "00000000-0000-4000-8000-000000000001",
    "actorUserId": "00000000-0000-4000-8000-000000000078",
    "snapshotId": "0179846a-d85c-42b3-a508-4ee837d8de8f",
    "hash": "29b9a00f6fc0ff9b81f21cbec694a5760d2b3f828d5d5c50bea01e8424e0b6f5",
    "lastId": "21efb5a8-eaa0-493d-877d-d1ea9f243c25",
    "expected": {
      "supplier": {
        "evidenceReference": "intyg:cd48a05d-9217-46af-a257-e860cdbf6150",
        "approvedAt": "2026-01-03T00:00:00+00:00",
        "routeProfileId": "00000000-0000-4000-8000-000000000030",
        "routeVersion": "7",
        "messageCode": "Z01"
      },
      "esco": {
        "evidenceReference": "intyg:96971975-bfe5-4100-a37e-45ea1eb89a7a",
        "approvedAt": "2026-01-03T00:01:00+00:00",
        "routeProfileId": "00000000-0000-4000-8000-000000000031",
        "routeVersion": "7",
        "messageCode": "Z13"
      }
    },
    "events": [
      {
        "id": "19e19351-d2ac-41be-87d9-8aff89b4e7cb",
        "created_at": "2026-12-31T05:27:51.590Z",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "event_type": "production_dry_run",
        "from_status": "prepared",
        "to_status": "allowed",
        "reason": "Production dry run passerade utan blockerare.",
        "actor_user_id": "00000000-0000-4000-8000-000000000078",
        "readiness_check_id": "1a7d28f5-72d6-485e-83c0-2bb83f3fe3db",
        "configuration_snapshot_id": "0179846a-d85c-42b3-a508-4ee837d8de8f",
        "configuration_hash": "29b9a00f6fc0ff9b81f21cbec694a5760d2b3f828d5d5c50bea01e8424e0b6f5",
        "expires_at": "2027-01-01T05:27:51.590Z",
        "is_stale": false,
        "stale_reason": null,
        "metadata": {
          "success": true,
          "status": "allowed",
          "blockingIssues": [],
          "warnings": [],
          "previewMetadata": {
            "dryRunOnly": true,
            "selection": {
              "actorRole": "supplier",
              "messageFamily": "PRODAT",
              "messageCode": "Z01",
              "routeProfileId": "00000000-0000-4000-8000-000000000030",
              "trialGroupId": "7c475508-e06e-4b17-bad3-2e4c57947c66",
              "trialId": "4c810503-aa44-4d62-ada7-ff2e8a2fe77a",
              "routeVersion": "7"
            },
            "approvedCapabilities": [
              {
                "actorRole": "supplier",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:cd48a05d-9217-46af-a257-e860cdbf6150",
                "approvedAt": "2026-01-03T00:00:00+00:00"
              },
              {
                "actorRole": "esco",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:96971975-bfe5-4100-a37e-45ea1eb89a7a",
                "approvedAt": "2026-01-03T00:01:00+00:00"
              }
            ],
            "excludedCapabilities": [],
            "companyId": "00000000-0000-4000-8000-000000000001",
            "environment": "production",
            "edielId": "88881",
            "senderSubAddress": null,
            "receiverSubAddress": null,
            "productionRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionProdatRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionUtiltsRouteProfileId": null,
            "productionMailboxId": "00000000-0000-4000-8000-000000000082",
            "receiverResolution": "selected_production_route",
            "wouldResolveReceiverFrom": "kundprocess -> anläggning/mätpunkt -> verifierad nätägare -> Ediel route/certifikat",
            "wouldSend": false,
            "wouldBeBlocked": false
          },
          "edifactPreview": null
        }
      },
      {
        "id": "21efb5a8-eaa0-493d-877d-d1ea9f243c25",
        "created_at": "2026-12-31T05:27:51.591Z",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "event_type": "production_dry_run",
        "from_status": "prepared",
        "to_status": "allowed",
        "reason": "Production dry run passerade utan blockerare.",
        "actor_user_id": "00000000-0000-4000-8000-000000000078",
        "readiness_check_id": "a4bd7e36-4248-4baa-b618-2f1d5c9183b4",
        "configuration_snapshot_id": "0179846a-d85c-42b3-a508-4ee837d8de8f",
        "configuration_hash": "29b9a00f6fc0ff9b81f21cbec694a5760d2b3f828d5d5c50bea01e8424e0b6f5",
        "expires_at": "2027-01-01T05:27:51.591Z",
        "is_stale": false,
        "stale_reason": null,
        "metadata": {
          "success": true,
          "status": "allowed",
          "blockingIssues": [],
          "warnings": [],
          "previewMetadata": {
            "dryRunOnly": true,
            "selection": {
              "actorRole": "esco",
              "messageFamily": "PRODAT",
              "messageCode": "Z13",
              "routeProfileId": "00000000-0000-4000-8000-000000000031",
              "trialGroupId": "7c475508-e06e-4b17-bad3-2e4c57947c66",
              "trialId": "b3edd9a6-93d4-4680-a71f-1c0e0aea9faa",
              "routeVersion": "7"
            },
            "approvedCapabilities": [
              {
                "actorRole": "supplier",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:cd48a05d-9217-46af-a257-e860cdbf6150",
                "approvedAt": "2026-01-03T00:00:00+00:00"
              },
              {
                "actorRole": "esco",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:96971975-bfe5-4100-a37e-45ea1eb89a7a",
                "approvedAt": "2026-01-03T00:01:00+00:00"
              }
            ],
            "excludedCapabilities": [],
            "companyId": "00000000-0000-4000-8000-000000000001",
            "environment": "production",
            "edielId": "88881",
            "senderSubAddress": null,
            "receiverSubAddress": null,
            "productionRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionProdatRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionUtiltsRouteProfileId": null,
            "productionMailboxId": "00000000-0000-4000-8000-000000000082",
            "receiverResolution": "selected_production_route",
            "wouldResolveReceiverFrom": "kundprocess -> anläggning/mätpunkt -> verifierad nätägare -> Ediel route/certifikat",
            "wouldSend": false,
            "wouldBeBlocked": false
          },
          "edifactPreview": null
        }
      }
    ],
    "checks": [
      {
        "id": "1a7d28f5-72d6-485e-83c0-2bb83f3fe3db",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "checked_at": "2026-12-31T05:27:51.590Z",
        "checked_by": "00000000-0000-4000-8000-000000000078",
        "status": "ready",
        "configuration_hash": "29b9a00f6fc0ff9b81f21cbec694a5760d2b3f828d5d5c50bea01e8424e0b6f5",
        "configuration_snapshot_id": "0179846a-d85c-42b3-a508-4ee837d8de8f",
        "blocking_issues": [],
        "is_stale": false
      },
      {
        "id": "a4bd7e36-4248-4baa-b618-2f1d5c9183b4",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "checked_at": "2026-12-31T05:27:51.591Z",
        "checked_by": "00000000-0000-4000-8000-000000000078",
        "status": "ready",
        "configuration_hash": "29b9a00f6fc0ff9b81f21cbec694a5760d2b3f828d5d5c50bea01e8424e0b6f5",
        "configuration_snapshot_id": "0179846a-d85c-42b3-a508-4ee837d8de8f",
        "blocking_issues": [],
        "is_stale": false
      }
    ]
  },
  {
    "companyId": "00000000-0000-4000-8000-000000000001",
    "actorUserId": "00000000-0000-4000-8000-000000000078",
    "snapshotId": "5ed87e4d-6536-4d11-8e27-eea039f452db",
    "hash": "341f61514c692e263921ebe421a0b8c5d0dc0e444dbbb5e19f812cd31f8c5fbd",
    "lastId": "8082f5e8-9914-4da2-b4e1-7a04df7fb5f9",
    "expected": {
      "supplier": {
        "evidenceReference": "intyg:370da1c3-f584-4b1a-90cb-bb94b800b97b",
        "approvedAt": "2026-01-03T00:00:00+00:00",
        "routeProfileId": "00000000-0000-4000-8000-000000000030",
        "routeVersion": "7",
        "messageCode": "Z01"
      },
      "esco": {
        "evidenceReference": "intyg:0b001823-a2b4-471c-a54b-740f62350fe7",
        "approvedAt": "2026-01-03T00:01:00+00:00",
        "routeProfileId": "00000000-0000-4000-8000-000000000031",
        "routeVersion": "7",
        "messageCode": "Z13"
      }
    },
    "events": [
      {
        "id": "317cef90-c166-45d2-93e8-bdc1e0926128",
        "created_at": "2026-12-31T05:27:51.599Z",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "event_type": "production_dry_run",
        "from_status": "prepared",
        "to_status": "allowed",
        "reason": "Production dry run passerade utan blockerare.",
        "actor_user_id": "00000000-0000-4000-8000-000000000078",
        "readiness_check_id": "73fb638e-56bc-4a7c-827d-f99b6c2df490",
        "configuration_snapshot_id": "5ed87e4d-6536-4d11-8e27-eea039f452db",
        "configuration_hash": "341f61514c692e263921ebe421a0b8c5d0dc0e444dbbb5e19f812cd31f8c5fbd",
        "expires_at": "2027-01-01T05:27:51.599Z",
        "is_stale": false,
        "stale_reason": null,
        "metadata": {
          "success": true,
          "status": "allowed",
          "blockingIssues": [],
          "warnings": [],
          "previewMetadata": {
            "dryRunOnly": true,
            "selection": {
              "actorRole": "esco",
              "messageFamily": "PRODAT",
              "messageCode": "Z13",
              "routeProfileId": "00000000-0000-4000-8000-000000000031",
              "trialGroupId": "91ca6292-be8e-483f-8735-b53323bc9c56",
              "trialId": "aa0c2cf1-e785-4b5d-9c01-b7acddd315d0",
              "routeVersion": "7"
            },
            "approvedCapabilities": [
              {
                "actorRole": "supplier",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:370da1c3-f584-4b1a-90cb-bb94b800b97b",
                "approvedAt": "2026-01-03T00:00:00+00:00"
              },
              {
                "actorRole": "esco",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:0b001823-a2b4-471c-a54b-740f62350fe7",
                "approvedAt": "2026-01-03T00:01:00+00:00"
              }
            ],
            "excludedCapabilities": [],
            "companyId": "00000000-0000-4000-8000-000000000001",
            "environment": "production",
            "edielId": "88881",
            "senderSubAddress": null,
            "receiverSubAddress": null,
            "productionRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionProdatRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionUtiltsRouteProfileId": null,
            "productionMailboxId": "00000000-0000-4000-8000-000000000082",
            "receiverResolution": "selected_production_route",
            "wouldResolveReceiverFrom": "kundprocess -> anläggning/mätpunkt -> verifierad nätägare -> Ediel route/certifikat",
            "wouldSend": false,
            "wouldBeBlocked": false
          },
          "edifactPreview": null
        }
      },
      {
        "id": "8082f5e8-9914-4da2-b4e1-7a04df7fb5f9",
        "created_at": "2026-12-31T05:27:51.600Z",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "event_type": "production_dry_run",
        "from_status": "prepared",
        "to_status": "allowed",
        "reason": "Production dry run passerade utan blockerare.",
        "actor_user_id": "00000000-0000-4000-8000-000000000078",
        "readiness_check_id": "f7115f2f-c58c-4dd5-bc84-39e738be3f01",
        "configuration_snapshot_id": "5ed87e4d-6536-4d11-8e27-eea039f452db",
        "configuration_hash": "341f61514c692e263921ebe421a0b8c5d0dc0e444dbbb5e19f812cd31f8c5fbd",
        "expires_at": "2027-01-01T05:27:51.600Z",
        "is_stale": false,
        "stale_reason": null,
        "metadata": {
          "success": true,
          "status": "allowed",
          "blockingIssues": [],
          "warnings": [],
          "previewMetadata": {
            "dryRunOnly": true,
            "selection": {
              "actorRole": "supplier",
              "messageFamily": "PRODAT",
              "messageCode": "Z01",
              "routeProfileId": "00000000-0000-4000-8000-000000000030",
              "trialGroupId": "91ca6292-be8e-483f-8735-b53323bc9c56",
              "trialId": "2243b8e7-5e47-4d11-baaf-c11d4978d9f7",
              "routeVersion": "7"
            },
            "approvedCapabilities": [
              {
                "actorRole": "supplier",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:370da1c3-f584-4b1a-90cb-bb94b800b97b",
                "approvedAt": "2026-01-03T00:00:00+00:00"
              },
              {
                "actorRole": "esco",
                "messageFamily": "PRODAT",
                "evidenceReference": "intyg:0b001823-a2b4-471c-a54b-740f62350fe7",
                "approvedAt": "2026-01-03T00:01:00+00:00"
              }
            ],
            "excludedCapabilities": [],
            "companyId": "00000000-0000-4000-8000-000000000001",
            "environment": "production",
            "edielId": "88881",
            "senderSubAddress": null,
            "receiverSubAddress": null,
            "productionRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionProdatRouteProfileId": "00000000-0000-4000-8000-000000000045",
            "productionUtiltsRouteProfileId": null,
            "productionMailboxId": "00000000-0000-4000-8000-000000000082",
            "receiverResolution": "selected_production_route",
            "wouldResolveReceiverFrom": "kundprocess -> anläggning/mätpunkt -> verifierad nätägare -> Ediel route/certifikat",
            "wouldSend": false,
            "wouldBeBlocked": false
          },
          "edifactPreview": null
        }
      }
    ],
    "checks": [
      {
        "id": "73fb638e-56bc-4a7c-827d-f99b6c2df490",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "checked_at": "2026-12-31T05:27:51.598Z",
        "checked_by": "00000000-0000-4000-8000-000000000078",
        "status": "ready",
        "configuration_hash": "341f61514c692e263921ebe421a0b8c5d0dc0e444dbbb5e19f812cd31f8c5fbd",
        "configuration_snapshot_id": "5ed87e4d-6536-4d11-8e27-eea039f452db",
        "blocking_issues": [],
        "is_stale": false
      },
      {
        "id": "f7115f2f-c58c-4dd5-bc84-39e738be3f01",
        "company_id": "00000000-0000-4000-8000-000000000001",
        "checked_at": "2026-12-31T05:27:51.600Z",
        "checked_by": "00000000-0000-4000-8000-000000000078",
        "status": "ready",
        "configuration_hash": "341f61514c692e263921ebe421a0b8c5d0dc0e444dbbb5e19f812cd31f8c5fbd",
        "configuration_snapshot_id": "5ed87e4d-6536-4d11-8e27-eea039f452db",
        "blocking_issues": [],
        "is_stale": false
      }
    ]
  }
]$events$::jsonb) q(d);
INSERT INTO public.ediel_production_readiness_checks (id,company_id,checked_at,checked_by,status,configuration_hash,configuration_snapshot_id,blocking_issues,is_stale)
 SELECT r.id,r.company_id,r.checked_at,r.checked_by,r.status,r.configuration_hash,r.configuration_snapshot_id,r.blocking_issues,r.is_stale FROM pair1163, LATERAL jsonb_populate_recordset(NULL::public.ediel_production_readiness_checks,g->'checks') r;
INSERT INTO public.ediel_go_live_events (id,created_at,company_id,event_type,from_status,to_status,reason,actor_user_id,readiness_check_id,configuration_snapshot_id,configuration_hash,expires_at,is_stale,stale_reason,metadata)
 SELECT r.id,r.created_at,r.company_id,r.event_type,r.from_status,r.to_status,r.reason,r.actor_user_id,r.readiness_check_id,r.configuration_snapshot_id,r.configuration_hash,r.expires_at,r.is_stale,r.stale_reason,r.metadata FROM pair1163, LATERAL jsonb_populate_recordset(NULL::public.ediel_go_live_events,g->'events') r;
DO $$
DECLARE n int;
BEGIN
 SELECT count(*) INTO n FROM pair1163 WHERE pg_temp.proven((g->>'companyId')::uuid,(g->>'actorUserId')::uuid,
  (g->>'snapshotId')::uuid,g->>'hash',(g->>'lastId')::uuid,g->'expected') IS TRUE;
 IF n<>2 THEN RAISE EXCEPTION 'expected two valid pairs, got %',n; END IF;
 IF EXISTS (SELECT FROM pair1163 WHERE pg_temp.proven((g->>'companyId')::uuid,(g->>'actorUserId')::uuid,
  (g->>'snapshotId')::uuid,g->>'hash',(g->>'lastId')::uuid,jsonb_set(g->'expected','{supplier,messageCode}','"Z03"')) IS DISTINCT FROM false)
 THEN RAISE EXCEPTION 'mismatched Z03'; END IF;
 RAISE NOTICE 'PASS pair1163, TS metadata Z01+Z13 and Z13+Z01, Z03 rejected for both';
END $$;
ROLLBACK;
