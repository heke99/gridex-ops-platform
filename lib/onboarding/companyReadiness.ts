import { supabaseService } from "@/lib/supabase/service";

// Company onboarding readiness checklist.
//
// Readiness is persisted in company_onboarding_tasks (seeded on company
// creation) and recomputed from real data. We never invent Ediel IDs, routes,
// approvals or certificates — a task only flips to 'complete' when the
// underlying real, tenant-scoped data exists.

export type CompanyOnboardingTask = {
  task_key: string;
  title: string;
  category: string;
  environment: string | null;
  status: "pending" | "in_progress" | "complete" | "blocked";
  blocker_reason: string | null;
  next_required_action: string | null;
};

function isMissingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  const message = String((error as { message?: unknown } | null)?.message ?? "");
  return (
    ["42P01", "42703", "PGRST204", "PGRST205"].includes(code) ||
    /schema cache|does not exist|column .* does not exist|could not find the table/i.test(message)
  );
}

export async function seedCompanyOnboardingTasks(companyId: string): Promise<void> {
  try {
    const { error } = await supabaseService.rpc("gridex_seed_company_onboarding_tasks", {
      p_company_id: companyId,
    });
    if (error && !isMissingSchema(error)) throw error;
  } catch (error) {
    if (!isMissingSchema(error)) throw error;
  }
}

// En enda väg räknar om stegen: databasfunktionen. Den kräver rätt behörigheter, publicerad juridik,
// aktiv brevlåda i rätt miljö och väg per roll. Säker att köra flera gånger.
export async function recalculateCompanyOnboardingReadiness(
  companyId: string,
): Promise<void> {
  if (!companyId) return;
  const { error } = await (supabaseService as unknown as {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ error: unknown }>;
  }).rpc("gridex_reconcile_company_onboarding_tasks_v1", { p_company_id: companyId });
  if (error && !isMissingSchema(error)) throw error;
}

export async function getCompanyOnboardingReadiness(
  companyId: string,
): Promise<{ tasks: CompanyOnboardingTask[]; ready: boolean }> {
  const { data, error } = await supabaseService
    .from("company_onboarding_tasks")
    .select("task_key,title,category,environment,status,blocker_reason,next_required_action")
    .eq("company_id", companyId)
    .order("category", { ascending: true });
  if (error) {
    if (isMissingSchema(error)) return { tasks: [], ready: false };
    throw error;
  }
  const tasks = (data ?? []) as CompanyOnboardingTask[];
  const ready = tasks.length > 0 && tasks.every((task) => task.status === "complete");
  return { tasks, ready };
}
