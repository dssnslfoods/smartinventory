// PostgREST caps one response (1,000 rows on Supabase) and drops the rest
// without an error. Lists that grow read every page through this helper.
// The query must end in a unique order, or rows can repeat or go missing.

export const PAGE_SIZE = 1000;

interface Page { data: unknown; error: unknown }

export async function fetchAllRows<T>(page: (from: number, to: number) => PromiseLike<Page>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw error;
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length < PAGE_SIZE) return rows;
  }
}
