export const PAGE_SIZE = 50;
export function listPage(params: URLSearchParams, statuses: readonly string[]) {
  const input = params.get("page");
  const status = params.get("status");
  if ((status && !statuses.includes(status)) ||
      (input !== null && !/^[1-9]\d{0,5}$/.test(input)) ||
      (params.get("search")?.length ?? 0) > 300) return null;
  return { page: input ? Number(input) : undefined };
}
export function pageWindow(page?: number, legacyLimit?: number): { skip?: number; take?: number } {
  return page ? { skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE } : { take: legacyLimit };
}
