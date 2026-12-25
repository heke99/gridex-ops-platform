type JsonRecord = Record<string, unknown>
const PAGE_SIZE = 1_000;
const RECONCILIATION_PAGE_SIZE = 100;

export async function paginatedRows<T extends JsonRecord>(
  loader: (
    from: number,
    to: number,
  ) => Promise<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const response = await loader(from, from + PAGE_SIZE - 1);
    if (response.error) throw response.error;
    const page = response.data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

export async function readReconciliationPages<T extends { id: string }>(
  load: (afterId: string | undefined) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | undefined;
  for (;;) {
    const { data, error } = await load(afterId);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < RECONCILIATION_PAGE_SIZE) return rows;
    afterId = page[page.length - 1].id;
  }
}
