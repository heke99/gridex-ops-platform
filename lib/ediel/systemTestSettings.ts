import { supabaseService } from "@/lib/supabase/service";
import { canonicalEdielActorRole } from "@/lib/ediel/actorRole";

export type EdielSystemTestSuite =
  | "AGT"
  | "TGT"
  | "PRODAT"
  | "UTILTS"
  | "NBS"
  | "AI_LIST"
  | "OTHER";

export type EdielSystemTestSettings = {
  id: string | null;
  companyId: string | null;
  environment: "test";
  testSuite: EdielSystemTestSuite;
  testPortalCounterpartyId: string | null;
  testPortalEdielId: string | null;
  testPortalName: string | null;
  testPortalEmail: string | null;
  testBrpCounterpartyId: string | null;
  testBrpEdielId: string | null;
  testBrpName: string | null;
  defaultReceiverSubaddress: string | null;
  defaultSenderSubaddress: string | null;
  routeProfileId: string | null;
  transportProfileId: string | null;
  setupPackage: string | null;
  actorRole: string | null;
  messageFamily: string | null;
  applicationReference: string | null;
  environmentType: string | null;
  certificateEnvironment: string | null;
  transportEnvironment: string | null;
  smtpProvider: string | null;
  metadata: Record<string, unknown> | null;
  isActive: boolean;
};

export type SaveEdielSystemTestSettingsInput = {
  companyId: string;
  actorUserId: string;
  testSuite: EdielSystemTestSuite;
  testPortalEdielId: string;
  testPortalName?: string | null;
  testPortalEmail?: string | null;
  testBrpEdielId?: string | null;
  testBrpName?: string | null;
  defaultReceiverSubaddress?: string | null;
  defaultSenderSubaddress?: string | null;
  routeProfileId?: string | null;
  transportProfileId?: string | null;
  setupPackage?: string | null;
  actorRole?: string | null;
  messageFamily?: string | null;
  applicationReference?: string | null;
  environmentType?: string | null;
  certificateEnvironment?: string | null;
  transportEnvironment?: string | null;
  smtpProvider?: string | null;
  metadata?: Record<string, unknown> | null;
  isActive?: boolean;
};

export type EdielSystemTestSettingsSelector = {
  companyId?: string | null;
  testSuite?: EdielSystemTestSuite | string | null;
  actorRole?: string | null;
  messageFamily?: string | null;
  setupPackage?: string | null;
  environmentType?: string | null;
};

function clean(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function upper(value: unknown): string | null {
  const normalized = clean(value)?.toUpperCase() ?? null;
  return normalized && normalized.length > 0 ? normalized : null;
}

function metadata(row: Record<string, unknown>): Record<string, unknown> {
  const value = row.metadata;
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function databaseActorRole(
  value: unknown,
): "supplier" | "energy_service_company" | null {
  const role = canonicalEdielActorRole(value);
  if (role === "supplier") return "supplier";
  if (role === "esco") return "energy_service_company";
  return null;
}

function isMissingRelationError(error: unknown): boolean {
  const code =
    typeof error === "object" && error && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  return code === "42P01" || code === "42703" || code === "PGRST204";
}

async function findCounterparty(
  companyId: string,
  id: string | null,
  role: "test_portal" | "brp",
): Promise<Record<string, unknown> | null> {
  if (!id) return null;
  const { data, error } = await supabaseService
    .from("ediel_counterparties")
    .select("counterparty_ediel_id,ediel_id,role,name,counterparty_name,email_address,email")
    .eq("company_id", companyId)
    .eq("id", id)
    .eq("environment", "test")
    .eq("counterparty_role", role)
    .eq("is_active", true)
    .eq("lifecycle_status", "active")
    .maybeSingle();
  if (error) throw error;

  // A configured but invalid reference must not enable a fallback address.
  // Legacy aliases are optional, but cannot contradict the scoped identity.
  if (!data || !upper(data.counterparty_ediel_id) ||
      (data.role != null && clean(data.role) !== role) ||
      (data.ediel_id != null && upper(data.ediel_id) !== upper(data.counterparty_ediel_id)) ||
      (clean(data.email) && clean(data.email_address) && clean(data.email) !== clean(data.email_address))) {
    throw new Error("Ogiltig systemtestmotpart. Kontrollera bolag, testmiljö, roll och identitet.");
  }
  return data;
}

async function prepareTestCounterparty(params: {
  companyId: string;
  actorUserId: string;
  role: "test_portal" | "brp";
  name: string;
  edielId: string;
  email?: string | null;
}) {
  const edielId = upper(params.edielId);
  if (!edielId) throw new Error("Ediel-ID saknas för systemtestmotpart.");

  const existing = await supabaseService
    .from("ediel_counterparties")
    .select("id,is_active,lifecycle_status")
    .eq("company_id", params.companyId)
    .eq("environment", "test")
    .eq("counterparty_role", params.role)
    .eq("counterparty_ediel_id", edielId)
    .order("id", { ascending: true })
    .limit(2);

  if (existing.error) throw existing.error;

  // Include blocked rows in the lookup. Filtering them out here would
  // turn a blocked identity into a new, active counterparty on insert.
  const existingRows = existing.data ?? [];
  if (existingRows.length > 1) {
    throw new Error("Flera systemtestmotparter matchar samma tenantidentitet.");
  }
  const current = existingRows[0];
  const existingId = clean(current?.id);
  if (current && (!existingId || current.is_active !== true || current.lifecycle_status !== "active")) {
    throw new Error("Vald systemtestmotpart är inte aktiv.");
  }

  const payload = {
    company_id: params.companyId,
    environment: "test",
    counterparty_name:
      clean(params.name) ??
      (params.role === "test_portal"
        ? "Edielportalen systemtest"
        : "Test-BRP"),
    name:
      clean(params.name) ??
      (params.role === "test_portal"
        ? "Edielportalen systemtest"
        : "Test-BRP"),
    counterparty_ediel_id: edielId,
    ediel_id: edielId,
    counterparty_role: params.role,
    role: params.role,
    email: clean(params.email),
    email_address: clean(params.email),
    metadata: {
      managedBy: "ediel_system_test_settings",
      systemTest: true,
      role: params.role,
    },
    updated_by: params.actorUserId,
    updated_at: new Date().toISOString(),
  };

  return { params, edielId, existingId, payload };
}

async function saveTestCounterparty(
  prepared: Awaited<ReturnType<typeof prepareTestCounterparty>>,
): Promise<string> {
  const { params, edielId, existingId, payload } = prepared;
  if (existingId) {
    const { data, error } = await supabaseService
      .from("ediel_counterparties")
      .update(payload)
      .eq("company_id", params.companyId)
      .eq("id", existingId)
      .eq("environment", "test")
      .eq("counterparty_role", params.role)
      .eq("counterparty_ediel_id", edielId)
      .eq("is_active", true)
      .eq("lifecycle_status", "active")
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (data?.id !== existingId) throw new Error("Vald systemtestmotpart har ändrats. Läs in profilen på nytt.");
    return existingId;
  }

  const { data, error } = await supabaseService
    .from("ediel_counterparties")
    .insert({ ...payload, lifecycle_status: "active", is_active: true, created_by: params.actorUserId })
    .select("id")
    .maybeSingle();
  if (error) throw error;
  const id = clean((data as { id?: string } | null)?.id);
  if (!id) throw new Error("Kunde inte spara systemtestmotpart.");
  return id;
}

function settingsFromRow(
  row: Record<string, unknown>,
  params: {
    companyId: string;
    suite: string;
    portal: Record<string, unknown> | null;
    brp: Record<string, unknown> | null;
  },
): EdielSystemTestSettings {
  const rowMetadata = metadata(row);
  return {
    id: clean(row.id),
    companyId: params.companyId,
    environment: "test",
    testSuite: params.suite as EdielSystemTestSuite,
    testPortalCounterpartyId: clean(row.test_portal_counterparty_id),
    testPortalEdielId: upper(
      params.portal?.ediel_id ?? params.portal?.counterparty_ediel_id,
    ),
    testPortalName: clean(
      params.portal?.name ?? params.portal?.counterparty_name,
    ),
    testPortalEmail: clean(
      params.portal?.email_address ?? params.portal?.email,
    ),
    testBrpCounterpartyId: clean(row.test_brp_counterparty_id),
    testBrpEdielId: upper(
      params.brp?.ediel_id ?? params.brp?.counterparty_ediel_id,
    ),
    testBrpName: clean(params.brp?.name ?? params.brp?.counterparty_name),
    defaultReceiverSubaddress: upper(row.default_receiver_subaddress),
    defaultSenderSubaddress: upper(row.default_sender_subaddress),
    routeProfileId: clean(row.route_profile_id),
    transportProfileId: clean(row.transport_profile_id),
    setupPackage: clean(row.setup_package) ?? clean(rowMetadata.setupPackage),
    actorRole:
      canonicalEdielActorRole(row.actor_role ?? rowMetadata.actorRole) ??
      clean(row.actor_role ?? rowMetadata.actorRole),
    messageFamily: upper(row.message_family ?? rowMetadata.messageFamily),
    applicationReference: upper(
      row.application_reference ?? rowMetadata.applicationReference,
    ),
    environmentType:
      clean(row.environment_type) ?? clean(rowMetadata.environmentType),
    certificateEnvironment:
      clean(row.certificate_environment) ??
      clean(rowMetadata.certificateEnvironment),
    transportEnvironment:
      clean(row.transport_environment) ??
      clean(rowMetadata.transportEnvironment),
    smtpProvider: clean(row.smtp_provider) ?? clean(rowMetadata.smtpProvider),
    metadata: rowMetadata,
    isActive: row.is_active !== false,
  };
}

export async function getEdielSystemTestSettings(
  params: EdielSystemTestSettingsSelector,
): Promise<EdielSystemTestSettings | null> {
  const companyId = clean(params.companyId);
  if (!companyId) return null;
  const suite = upper(params.testSuite) ?? "AGT";
  const actorRole = canonicalEdielActorRole(params.actorRole);
  const messageFamily = upper(params.messageFamily);
  const setupPackage = clean(params.setupPackage);
  const environmentType = clean(params.environmentType);

  let query = supabaseService
    .from("ediel_system_test_settings")
    .select("*")
    .eq("company_id", companyId)
    .eq("environment", "test")
    .eq("test_suite", suite)
    .eq("is_active", true);

  if (actorRole) query = query.eq("actor_role", actorRole);
  if (messageFamily) query = query.eq("message_family", messageFamily);
  if (setupPackage) query = query.eq("setup_package", setupPackage);
  if (environmentType) query = query.eq("environment_type", environmentType);

  const { data, error } = await query
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(3);

  if (error) {
    if (isMissingRelationError(error)) return null;
    throw error;
  }

  const rows = (data ?? []) as Array<Record<string, unknown>>;
  if (rows.length > 1) {
    throw new Error(
      "Flera aktiva systemtestinställningar matchar samma tenant och runtimekontext. Ange roll, meddelandefamilj och testpaket explicit.",
    );
  }
  const row = rows[0] ?? null;
  if (!row) return null;

  const [portal, brp] = await Promise.all([
    findCounterparty(companyId, clean(row.test_portal_counterparty_id), "test_portal"),
    findCounterparty(companyId, clean(row.test_brp_counterparty_id), "brp"),
  ]);

  return settingsFromRow(row, { companyId, suite, portal, brp });
}

async function getActiveTestActorSetting(
  companyId: string,
  actorRole?: string | null,
): Promise<Record<string, unknown> | null> {
  let query = supabaseService
    .from("ediel_actor_settings")
    .select("*")
    .eq("company_id", companyId)
    .eq("environment", "test")
    .eq("is_active", true);

  const role = canonicalEdielActorRole(actorRole);
  if (role === "supplier") {
    query = query.or(
      "role.eq.supplier,role.eq.electricity_supplier,actor_role.eq.supplier,actor_role.eq.electricity_supplier",
    );
  } else if (role === "esco") {
    query = query.or(
      "role.eq.esco,role.eq.energy_service_company,actor_role.eq.esco,actor_role.eq.energy_service_company",
    );
  }

  const { data, error } = await query
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(2);

  if (error) {
    if (isMissingRelationError(error)) return null;
    throw error;
  }

  const rows = (data ?? []) as Array<Record<string, unknown>>;
  if (rows.length > 1) {
    throw new Error(
      "Flera aktiva Ediel-aktörsprofiler matchar samma tenant och aktörsroll.",
    );
  }
  return rows[0] ?? null;
}

async function captureRoleScopedSnapshot(params: {
  companyId: string;
  actorUserId: string;
  actorProfileId: string;
  routeProfileId: string;
  reason: string;
}): Promise<string> {
  const { data, error } = await supabaseService.rpc(
    "canonical_capture_ediel_test_configuration_snapshot",
    {
      p_company_id: params.companyId,
      p_actor_user_id: params.actorUserId,
      p_actor_profile_id: params.actorProfileId,
      p_route_profile_id: params.routeProfileId,
      p_reason: params.reason,
    },
  );
  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;
  const snapshotId = clean(
    row && typeof row === "object"
      ? (row as Record<string, unknown>).id
      : null,
  );
  if (!snapshotId) {
    throw new Error(
      "Kunde inte fånga rollscopad Ediel-konfigurationssnapshot.",
    );
  }
  return snapshotId;
}

async function activateCanonicalTestConfiguration(params: {
  companyId: string;
  actorUserId: string;
  actorRole: "supplier" | "esco";
  messageFamily: string;
  setupPackage: string;
  environmentType: string;
  configurationSnapshotId: string;
  actorProfileId: string;
  routeProfileId: string;
  systemTestSettingsId: string;
}) {
  const dbRole = databaseActorRole(params.actorRole);
  if (!dbRole)
    throw new Error("Ogiltig Ediel-roll för aktiv testkonfiguration.");

  const deactivate = await supabaseService
    .from("ediel_active_test_configurations")
    .update({ status: "inactive", updated_at: new Date().toISOString() })
    .eq("company_id", params.companyId)
    .eq("environment", "test")
    .eq("environment_type", params.environmentType)
    .eq("test_suite", params.messageFamily)
    .eq("actor_role", dbRole)
    .eq("message_family", params.messageFamily)
    .eq("setup_package", params.setupPackage)
    .eq("status", "active");
  if (deactivate.error && !isMissingRelationError(deactivate.error)) {
    throw deactivate.error;
  }

  const { error } = await supabaseService
    .from("ediel_active_test_configurations")
    .insert({
      company_id: params.companyId,
      environment: "test",
      environment_type: params.environmentType,
      test_suite: params.messageFamily,
      actor_role: dbRole,
      message_family: params.messageFamily,
      setup_package: params.setupPackage,
      configuration_snapshot_id: params.configurationSnapshotId,
      actor_profile_id: params.actorProfileId,
      route_profile_id: params.routeProfileId,
      system_test_settings_id: params.systemTestSettingsId,
      status: "active",
      created_by: params.actorUserId,
    });
  if (error) throw error;
}

export async function saveEdielSystemTestSettings(
  input: SaveEdielSystemTestSettingsInput,
): Promise<EdielSystemTestSettings> {
  const companyId = clean(input.companyId);
  const portalEdielId = upper(input.testPortalEdielId);
  if (!companyId) {
    throw new Error("company_id saknas för systemtestinställning.");
  }
  if (!portalEdielId) {
    throw new Error("Systemtestportalens Ediel-ID måste fyllas i.");
  }

  const suite = upper(input.testSuite) ?? "AGT";

  const actorRole = canonicalEdielActorRole(input.actorRole);
  const messageFamily = upper(input.messageFamily);
  const setupPackage = clean(input.setupPackage);
  const environmentType = clean(input.environmentType);

  if (!actorRole || !messageFamily || !setupPackage || !environmentType) {
    throw new Error(
      "Systemtestprofil kräver explicit aktörsroll, meddelandefamilj, setup package och environment type. AGT/TGT ensam är inte en säker runtimeidentitet.",
    );
  }

  const actor = await getActiveTestActorSetting(companyId, actorRole);
  const actorProfileId = clean(actor?.id);
  if (!actorProfileId) {
    throw new Error(
      `Aktiv testprofil saknas för rollen ${actorRole}. Systemet får inte återanvända en annan rolls Ediel-ID.`,
    );
  }

  // Inspect both identities before writing either one. Each update still
  // checks its own tenant and status in case a block arrives later.
  const portal = await prepareTestCounterparty({
    companyId,
    actorUserId: input.actorUserId,
    role: "test_portal",
    edielId: portalEdielId,
    name: input.testPortalName ?? "Edielportalen systemtest",
    email: input.testPortalEmail,
  });

  const brpEdielId = upper(input.testBrpEdielId);
  const brp = brpEdielId
    ? await prepareTestCounterparty({
        companyId,
        actorUserId: input.actorUserId,
        role: "brp",
        edielId: brpEdielId,
        name: input.testBrpName ?? "Test-BRP",
      })
    : null;

  const portalCounterpartyId = await saveTestCounterparty(portal);
  const brpCounterpartyId = brp ? await saveTestCounterparty(brp) : null;
  const routeProfileId = clean(input.routeProfileId);

  const deactivate = await supabaseService
    .from("ediel_system_test_settings")
    .update({
      is_active: false,
      updated_by: input.actorUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("company_id", companyId)
    .eq("environment", "test")
    .eq("test_suite", suite)
    .eq("actor_role", actorRole)
    .eq("message_family", messageFamily)
    .eq("setup_package", setupPackage)
    .eq("environment_type", environmentType)
    .eq("is_active", true);
  if (deactivate.error) throw deactivate.error;

  const activationState = routeProfileId ? "ready_to_activate" : "pending_route";
  const rowMetadata = {
    ...(input.metadata ?? {}),
    canonicalRuntimeIdentity: {
      logicalSuite: suite,
      actorRole,
      messageFamily,
      setupPackage,
      environmentType,
    },
    activationState,
    setupPackage,
    actorRole,
    actorProfileId,
    messageFamily,
    applicationReference: upper(input.applicationReference),
    environmentType,
    certificateEnvironment: clean(input.certificateEnvironment),
    transportEnvironment: clean(input.transportEnvironment),
    smtpProvider: clean(input.smtpProvider),
  };

  const payload = {
    company_id: companyId,
    environment: "test",
    test_suite: suite,
    test_portal_counterparty_id: portalCounterpartyId,
    test_brp_counterparty_id: brpCounterpartyId,
    sender_actor_setting_id: actorProfileId,
    default_receiver_subaddress: upper(input.defaultReceiverSubaddress),
    default_sender_subaddress: upper(input.defaultSenderSubaddress),
    route_profile_id: routeProfileId,
    transport_profile_id: clean(input.transportProfileId),
    setup_package: setupPackage,
    actor_role: actorRole,
    message_family: messageFamily,
    application_reference: upper(input.applicationReference),
    environment_type: environmentType,
    certificate_environment: clean(input.certificateEnvironment),
    transport_environment: clean(input.transportEnvironment),
    smtp_provider: clean(input.smtpProvider),
    metadata: rowMetadata,
    is_active: input.isActive !== false,
    created_by: input.actorUserId,
    updated_by: input.actorUserId,
  };

  const { data: inserted, error } = await supabaseService
    .from("ediel_system_test_settings")
    .insert(payload)
    .select("id")
    .single();
  if (error) throw error;

  const systemTestSettingsId = clean(
    (inserted as { id?: string | null } | null)?.id,
  );
  if (!systemTestSettingsId) {
    throw new Error("Systemtestinställningen saknar id efter insert.");
  }

  let configurationSnapshotId: string | null = null;
  if (routeProfileId && input.isActive !== false) {
    configurationSnapshotId = await captureRoleScopedSnapshot({
      companyId,
      actorUserId: input.actorUserId,
      actorProfileId,
      routeProfileId,
      reason: `system_test_profile:${suite}:${actorRole}:${messageFamily}:${setupPackage}`,
    });

    await activateCanonicalTestConfiguration({
      companyId,
      actorUserId: input.actorUserId,
      actorRole,
      messageFamily,
      setupPackage,
      environmentType,
      configurationSnapshotId,
      actorProfileId,
      routeProfileId,
      systemTestSettingsId,
    });
  }

  await supabaseService
    .from("audit_logs")
    .insert({
      company_id: companyId,
      actor_user_id: input.actorUserId,
      action: "ediel.system_test_settings.updated",
      entity_type: "ediel_system_test_settings",
      entity_id: systemTestSettingsId,
      new_values: {
        testSuite: suite,
        actorRole,
        actorProfileId,
        messageFamily,
        setupPackage,
        environmentType,
        testPortalCounterpartyId: portalCounterpartyId,
        testBrpCounterpartyId: brpCounterpartyId,
        routeProfileId,
        transportProfileId: clean(input.transportProfileId),
        applicationReference: upper(input.applicationReference),
        configurationSnapshotId,
        activationState:
          configurationSnapshotId && routeProfileId ? "active" : "pending_route",
      },
      metadata: {
        source: "ediel_system_test_settings",
        multitenantRuntimeIdentity: true,
      },
    })
    .then((result: { error?: { code?: string } | null }) => {
      const auditError = result.error ?? null;
      if (
        auditError &&
        auditError.code !== "42P01" &&
        auditError.code !== "42703"
      ) {
        console.warn(
          "Audit log kunde inte sparas för systemtestinställning",
          auditError,
        );
      }
    });

  const saved = await getEdielSystemTestSettings({
    companyId,
    testSuite: suite,
    actorRole,
    messageFamily,
    setupPackage,
    environmentType,
  });
  if (!saved) {
    throw new Error(
      "Systemtestinställningen sparades men kunde inte läsas tillbaka.",
    );
  }
  return saved;
}

export type EdielSystemTestRuntimeContext = {
  companyId: string;
  testSuite: EdielSystemTestSuite;
  actorSettingId: string | null;
  actorEdielId: string;
  actorName: string | null;
  senderSubaddress: string | null;
  testPortalEdielId: string;
  testPortalName: string | null;
  testPortalEmail: string | null;
  defaultReceiverSubaddress: string | null;
  testBrpEdielId: string | null;
  testBrpName: string | null;
  settings: EdielSystemTestSettings | null;
};

export async function getEdielSystemTestRuntimeContext(params: {
  companyId?: string | null;
  testSuite?: EdielSystemTestSuite | string | null;
  actorRole?: string | null;
  messageFamily?: string | null;
  setupPackage?: string | null;
  environmentType?: string | null;
}): Promise<EdielSystemTestRuntimeContext | null> {
  const companyId = clean(params.companyId);
  if (!companyId) return null;

  const suite = (upper(params.testSuite) ?? "TGT") as EdielSystemTestSuite;
  const actorRole = canonicalEdielActorRole(params.actorRole);
  if (!actorRole) return null;
  const [settings, actor] = await Promise.all([
    getEdielSystemTestSettings({
      companyId,
      testSuite: suite,
      actorRole,
      messageFamily: params.messageFamily,
      setupPackage: params.setupPackage,
      environmentType: params.environmentType,
    }),
    getActiveTestActorSetting(companyId, actorRole),
  ]);

  const actorEdielId = upper(actor?.actor_ediel_id ?? actor?.ediel_id);
  const portalEdielId = upper(settings?.testPortalEdielId);

  if (!actorEdielId || !portalEdielId) return null;

  return {
    companyId,
    testSuite: suite,
    actorSettingId: clean(actor?.id),
    actorEdielId,
    actorName: clean(
      actor?.legal_name ?? actor?.actor_name ?? actor?.sender_name,
    ),
    senderSubaddress: upper(
      settings?.defaultSenderSubaddress ??
        actor?.sender_subaddress_prodat ??
        actor?.sender_subaddress ??
        actor?.sender_sub_address,
    ),
    testPortalEdielId: portalEdielId,
    testPortalName: settings?.testPortalName ?? "Edielportalen systemtest",
    testPortalEmail: settings?.testPortalEmail ?? null,
    defaultReceiverSubaddress: upper(settings?.defaultReceiverSubaddress),
    testBrpEdielId: upper(settings?.testBrpEdielId),
    testBrpName: settings?.testBrpName ?? null,
    settings,
  };
}

export async function requireEdielSystemTestRuntimeContext(params: {
  companyId?: string | null;
  testSuite?: EdielSystemTestSuite | string | null;
  actorRole?: string | null;
  messageFamily?: string | null;
  setupPackage?: string | null;
  environmentType?: string | null;
}): Promise<EdielSystemTestRuntimeContext> {
  const context = await getEdielSystemTestRuntimeContext(params);
  if (!context) {
    throw new Error(
      "Systemtest kräver en aktiv, tenant- och rollscopad testprofil med explicit testpaket, Ediel-aktör och systemtestportal. Konfigurera profilen under Ediel & Go-live innan testet körs.",
    );
  }
  return context;
}
