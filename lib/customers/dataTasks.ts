import { supabaseService } from "@/lib/supabase/service";


function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: string } | null)?.code ?? "")
  const message = String((error as { message?: string } | null)?.message ?? "")
  return ["42P01", "42703", "PGRST205"].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

async function hasOpenTask(input: {
  table: "customer_data_tasks" | "customer_operation_tasks";
  companyId: string;
  customerId: string;
  customerSiteId?: string | null;
  meteringPointId?: string | null;
  taskType: string;
  description: string;
  matchDescription?: boolean;
  includeClosed?: boolean;
  onWriteError?: "stop";
}) {
  const siteColumn = input.table === "customer_data_tasks" ? "customer_site_id" : "site_id"
  let query = supabaseService
    .from(input.table)
    .select("id")
    .eq("company_id", input.companyId)
    .eq("customer_id", input.customerId)
    .eq("task_type", input.taskType)
    .limit(1)

  if (!input.includeClosed) query = query.in("status", ["open", "in_progress", "blocked", "pending_review"])
  query = input.customerSiteId ? query.eq(siteColumn, input.customerSiteId) : query.is(siteColumn, null)
  query = input.meteringPointId ? query.eq("metering_point_id", input.meteringPointId) : query.is("metering_point_id", null)

  if (input.matchDescription) query = query.eq("description", input.description)

  const { data, error, status } = await query
  // Only an explicit empty response allows another write after uncertain delivery.
  if (input.onWriteError === "stop") {
    if (error !== null || status !== 200 || !Array.isArray(data) || data.length > 1 ||
        data.some(row => typeof row?.id !== "string" || !row.id.trim())) {
      throw new Error("Tidigare handläggningsuppgifter kunde inte kontrolleras.");
    }
    return data.length === 1;
  }
  if (error) {
    if (missingSchema(error)) return false
    throw error
  }
  return Boolean(data?.length)
}

export type CustomerDataTaskType =
  | "missing_facility_id"
  | "missing_metering_point"
  | "missing_grid_owner"
  | "grid_owner_review_required"
  | "invoice_review_required"
  | "contact_customer"
  | "contact_grid_owner"
  | "request_customer_completion"
  | "send_z18_market_termination"
  | "energy_sharing_end_review"
  | "cancelled_permission_request";

export async function createCustomerDataTask(input: {
  companyId: string;
  customerId: string;
  customerSiteId?: string | null;
  meteringPointId?: string | null;
  taskType: CustomerDataTaskType;
  description: string;
  actorUserId?: string | null;
  priority?: "low" | "normal" | "high";
  requirePersisted?: boolean;
  matchDescription?: boolean;
  /** En uppgift med samma text skapas inte om när handläggaren har stängt den. */
  includeClosed?: boolean;
  onWriteError?: "stop";
}): Promise<void> {
  if (await hasOpenTask({ table: "customer_data_tasks", ...input })) return
  if (await hasOpenTask({ table: "customer_operation_tasks", ...input })) return

  // Tillståndsuppgifter hör till driftkön. customer_data_tasks_type_check tillåter
  // inte dessa typer. Läs båda köerna ovan även för äldre installationer.
  const permissionTask = input.taskType === "send_z18_market_termination"
    || input.taskType === "energy_sharing_end_review"
    || input.taskType === "cancelled_permission_request";
  const payload = {
    company_id: input.companyId,
    customer_id: input.customerId,
    metering_point_id: input.meteringPointId ?? null,
    task_type: input.taskType,
    status: "open",
    priority: input.priority ?? "normal",
    description: input.description,
    created_by: input.actorUserId ?? null,
    updated_by: input.actorUserId ?? null,
  };

  const operation = {
    ...payload,
    site_id: input.customerSiteId ?? null,
    title: input.description.slice(0, 140),
    metadata: {
      source: permissionTask ? "service_permission" : "customer_data_tasks_fallback",
      taskType: input.taskType,
    },
  };
  const write = permissionTask
    ? supabaseService.from("customer_operation_tasks").insert(operation)
    : supabaseService.from("customer_data_tasks").insert({ ...payload, customer_site_id: input.customerSiteId ?? null });
  if (input.onWriteError === "stop") {
    // A lost response can hide a committed row. Never insert into the other table.
    const receipt = await write.select("id").single();
    if (receipt.error !== null || ![200, 201].includes(receipt.status) ||
        typeof receipt.data?.id !== "string" || !receipt.data.id.trim()) {
      throw new Error("Handläggningsuppgiften kunde inte bekräftas.");
    }
    return;
  }
  const { error } = await write;
  if (!error) return;

  if (permissionTask) throw new Error("Handläggningsuppgiften kunde inte sparas.", { cause: error });

  if (!missingSchema(error)) {
    console.warn(
      "[customerDataTasks] Kunde inte skapa customer_data_tasks",
      error,
    );
  }

  const { error: fallbackError } = await supabaseService
    .from("customer_operation_tasks")
    .insert(operation);
  if (fallbackError) {
    console.warn(
      "[customerDataTasks] Kunde inte skapa fallback customer_operation_tasks",
      fallbackError,
    );
    if (input.requirePersisted) {
      throw new Error("Handläggningsuppgiften kunde inte sparas.");
    }
  }
}

export async function createMissingCustomerDataTasks(input: {
  companyId: string;
  customerId: string;
  customerSiteId?: string | null;
  meteringPointId?: string | null;
  facilityId?: string | null;
  meterPointId?: string | null;
  gridOwnerId?: string | null;
  actorUserId?: string | null;
}): Promise<void> {
  const tasks: Array<Promise<void>> = [];

  if (!input.gridOwnerId) {
    tasks.push(
      createCustomerDataTask({
        companyId: input.companyId,
        customerId: input.customerId,
        customerSiteId: input.customerSiteId ?? null,
        meteringPointId: input.meteringPointId ?? null,
        taskType: "missing_grid_owner",
        priority: "high",
        description:
          "Saknar vald nätägare. Välj nätägare innan Ediel kan skickas.",
        actorUserId: input.actorUserId ?? null,
      }),
    );
  }

  if (!input.facilityId && !input.meterPointId) {
    tasks.push(
      createCustomerDataTask({
        companyId: input.companyId,
        customerId: input.customerId,
        customerSiteId: input.customerSiteId ?? null,
        meteringPointId: input.meteringPointId ?? null,
        taskType: "missing_facility_id",
        priority: "high",
        description:
          "Saknar anläggnings-ID/mätpunkts-ID. Kunden kan sparas men Ediel som kräver anläggning blockeras tills uppgiften är kompletterad.",
        actorUserId: input.actorUserId ?? null,
      }),
    );
  }

  await Promise.all(tasks);
}
