const DATAFORSEO_BASE_URL = "https://api.dataforseo.com";
const REQUEST_TIMEOUT_MS = 45_000;

type JsonObject = Record<string, unknown>;

export type DataForSeoTask = {
  id?: string;
  status_code?: number;
  status_message?: string;
  cost?: number;
  result?: unknown[] | null;
};

export type DataForSeoResponse = {
  status_code?: number;
  status_message?: string;
  cost?: number;
  tasks?: DataForSeoTask[];
};

export class DataForSeoError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = "DataForSeoError";
  }
}

export function dataForSeoConfigured() {
  return Boolean(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD);
}

function credentials() {
  const login = process.env.DATAFORSEO_LOGIN?.trim();
  const password = process.env.DATAFORSEO_PASSWORD?.trim();
  if (!login || !password) {
    throw new DataForSeoError(
      "DataForSEO is not configured. Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD."
    );
  }
  return Buffer.from(`${login}:${password}`).toString("base64");
}

async function request(
  path: string,
  init: RequestInit,
  options: { allowPendingTask?: boolean; timeoutMs?: number } = {}
): Promise<DataForSeoResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${DATAFORSEO_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Basic ${credentials()}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
      cache: "no-store",
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => ({}))) as DataForSeoResponse;
    if (!response.ok || (payload.status_code && payload.status_code !== 20000)) {
      throw new DataForSeoError(
        payload.status_message || `DataForSEO request failed (${response.status})`,
        payload.status_code ?? response.status
      );
    }
    const failedTask = payload.tasks?.find(
      (task) =>
        task.status_code &&
        ![20000, 20100, ...(options.allowPendingTask ? [40106, 40601, 40602] : [])].includes(
          task.status_code
        )
    );
    if (failedTask) {
      throw new DataForSeoError(failedTask.status_message || "DataForSEO task failed", failedTask.status_code);
    }
    return payload;
  } catch (error) {
    if (error instanceof DataForSeoError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new DataForSeoError("DataForSEO request timed out");
    }
    throw new DataForSeoError(error instanceof Error ? error.message : "DataForSEO request failed");
  } finally {
    clearTimeout(timeout);
  }
}

export async function dataForSeoPost(path: string, task: JsonObject) {
  return request(path, { method: "POST", body: JSON.stringify([task]) });
}

export async function dataForSeoGet(path: string) {
  return request(path, { method: "GET" });
}

export function responseCost(response: DataForSeoResponse) {
  return (
    response.tasks?.reduce((sum, task) => sum + (Number(task.cost) || 0), 0) ??
    (Number(response.cost) || 0)
  );
}

export function firstTaskResult(response: DataForSeoResponse): JsonObject | null {
  const value = response.tasks?.[0]?.result?.[0];
  return value && typeof value === "object" ? (value as JsonObject) : null;
}

export function resultItems(response: DataForSeoResponse): JsonObject[] {
  const result = firstTaskResult(response);
  const items = result?.items;
  return Array.isArray(items)
    ? items.filter((item): item is JsonObject => Boolean(item && typeof item === "object"))
    : [];
}

export async function fetchBusinessInfo(input: {
  keyword?: string;
  placeId?: string;
  cid?: string;
  locationName?: string;
}) {
  const identity = input.placeId
    ? { keyword: `place_id:${input.placeId}` }
    : input.cid
      ? { keyword: `cid:${input.cid}` }
      : { keyword: input.keyword };
  return dataForSeoPost("/v3/business_data/google/my_business_info/live", {
    ...identity,
    location_name: input.locationName || "Utah,United States",
    language_code: "en",
  });
}

export async function fetchMapsSerp(input: {
  keyword: string;
  latitude: number;
  longitude: number;
  zoom?: number;
  depth?: number;
  searchPlaces?: boolean;
  searchThisArea?: boolean;
}) {
  const zoom = input.zoom ?? 15;
  const mapsUrl = `https://www.google.com/maps/search/${encodeURIComponent(input.keyword)}/@${input.latitude.toFixed(7)},${input.longitude.toFixed(7)},${zoom}z?hl=en`;
  return dataForSeoPost("/v3/serp/google/maps/live/advanced", {
    // DataForSEO documents location_coordinate for this endpoint, but some live
    // accounts reject it as an invalid field. A direct Maps search URL preserves
    // the exact coordinate and zoom without relying on that request field.
    url: mapsUrl,
    language_code: "en",
    device: "mobile",
    os: "android",
    depth: input.depth ?? 20,
    search_this_area: input.searchThisArea ?? true,
    search_places: input.searchPlaces ?? false,
  });
}

export async function fetchOrganicSerp(input: {
  keyword: string;
  depth?: number;
  resolveRedirects?: boolean;
  timeoutMs?: number;
} & ({ latitude: number; longitude: number } | { locationName: string })) {
  const location = "locationName" in input
    ? { location_name: input.locationName }
    : { location_coordinate: `${input.latitude.toFixed(7)},${input.longitude.toFixed(7)},200` };
  const task = {
    keyword: input.keyword,
    ...location,
    language_code: "en",
    device: "mobile",
    os: "android",
    depth: input.depth ?? 20,
    resolve_goto_urls: input.resolveRedirects ?? false,
  };
  return request("/v3/serp/google/organic/live/advanced", {
    method: "POST",
    body: JSON.stringify([task]),
  }, { timeoutMs: input.timeoutMs ?? (input.resolveRedirects ? 265_000 : undefined) });
}

export async function fetchBacklinkSummary(domain: string) {
  return dataForSeoPost("/v3/backlinks/summary/live", {
    target: domain.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, ""),
    include_subdomains: true,
    backlinks_status_type: "all",
    internal_list_limit: 10,
  });
}

export async function fetchBacklinkDetails(domain: string, limit = 50) {
  return dataForSeoPost("/v3/backlinks/backlinks/live", {
    target: domain.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, ""),
    include_subdomains: true,
    exclude_internal_backlinks: true,
    backlinks_status_type: "all",
    mode: "one_per_domain",
    order_by: ["domain_from_rank,desc", "page_from_rank,desc"],
    limit,
  });
}

export async function postReviewTask(input: {
  placeId?: string;
  cid?: string;
  keyword?: string;
  depth?: number;
}) {
  return dataForSeoPost("/v3/business_data/google/reviews/task_post", {
    ...(input.placeId
      ? { place_id: input.placeId }
      : input.cid
        ? { cid: input.cid }
        : { keyword: input.keyword }),
    location_name: "Utah,United States",
    language_code: "en",
    depth: input.depth ?? 100,
    sort_by: "newest",
  });
}

export async function getReviewTask(taskId: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(taskId)) throw new DataForSeoError("Invalid review task id");
  return request(
    `/v3/business_data/google/reviews/task_get/${taskId}`,
    { method: "GET" },
    { allowPendingTask: true, timeoutMs: 15_000 }
  );
}
