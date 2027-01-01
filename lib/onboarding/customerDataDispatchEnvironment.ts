export function customerDataDispatchEnvironmentOverride():
  | "test"
  | "production"
  | null {
  const raw =
    process.env.GRIDEX_CUSTOMER_DATA_EDIEL_ENVIRONMENT ??
    process.env.GRIDEX_EDIEL_ENVIRONMENT ??
    null;
  return raw === "test" || raw === "production" ? raw : null;
}
