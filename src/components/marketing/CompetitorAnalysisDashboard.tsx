"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import {
  AlertTriangle,
  Building2,
  Download,
  ExternalLink,
  Globe2,
  HelpCircle,
  Loader2,
  Map,
  MapPin,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  CompetitorGridMap,
  type CompetitorMapMode,
  type CompetitorMapPoint,
} from "@/components/marketing/CompetitorGridMap";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { nativeSelectClassName } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

type JsonObject = Record<string, unknown>;
type Profile = {
  id: string;
  title: string;
  placeId: string | null;
  cid: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  primaryCategory: string | null;
  phone: string | null;
  websiteUrl: string | null;
  snapshots: Array<{
    capturedAt: string;
    rating: number | null;
    reviewCount: number | null;
    totalPhotos: number | null;
    description: string | null;
    isClaimed: boolean | null;
    workHours: unknown;
    ratingDistribution: unknown;
  }>;
  services: Array<{ id: string; name: string; category: string | null }>;
};
type Audit = {
  id: string;
  capturedAt: string;
  status: string;
  websiteJson: unknown;
  organicJson: unknown;
  reviewMetrics: unknown;
  costUsd: number | null;
  errorMessage: string | null;
};
type Competitor = {
  id: string;
  name: string;
  websiteUrl: string | null;
  domain: string | null;
  profiles: Profile[];
  auditSnapshots: Audit[];
  backlinkSnapshots: Array<{
    capturedAt: string;
    rank: number | null;
    backlinks: number | null;
    referringDomains: number | null;
    brokenBacklinks: number | null;
    rawJson: unknown;
  }>;
};
type CurveRow = {
  label: string;
  observations: number;
  topThree: number;
  probability: number | null;
};
type DashboardData = {
  configured: boolean;
  competitors: Competitor[];
  curve: CurveRow[];
  recentRuns: Array<{
    id: string;
    keyword: string;
    surface: string;
    status: string;
    pointCount: number;
    costUsd: number | null;
    createdAt: string;
  }>;
  grid: {
    savedPointCount: number;
    previewPointCount: number;
    trackedCities: number;
    serviceAreaZips: number;
    resolvedZips: number;
    territorySource: string;
    spacingMiles: number;
    needsRegeneration: boolean;
    capped: boolean;
    selectionMode: "AUTOMATIC" | "MANUAL";
  };
};

const asObject = (value: unknown): JsonObject =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};
const asArray = (value: unknown) => (Array.isArray(value) ? value : []);
const text = (value: unknown, fallback = "—") =>
  typeof value === "string" && value.trim() ? value : fallback;
const number = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : null);
const percent = (value: number | null) => (value === null ? "No data" : `${Math.round(value * 100)}%`);
const compact = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : new Intl.NumberFormat("en-US", { notation: "compact" }).format(value);
const pointKey = (point: CompetitorMapPoint) =>
  `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)}`;
const milesBetween = (a: CompetitorMapPoint, b: CompetitorMapPoint) => {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLat = radians(b.latitude - a.latitude);
  const deltaLng = radians(b.longitude - a.longitude);
  const value =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(deltaLng / 2) ** 2;
  return 2 * 3958.7613 * Math.asin(Math.sqrt(value));
};

export function CompetitorAnalysisDashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const gridLoadedRef = useRef(false);
  const [form, setForm] = useState({ name: "", websiteUrl: "", placeId: "", latitude: "", longitude: "" });
  const [availableGridPoints, setAvailableGridPoints] = useState<CompetitorMapPoint[]>([]);
  const [gridPoints, setGridPoints] = useState<CompetitorMapPoint[]>([]);
  const [gridDirty, setGridDirty] = useState(false);
  const [mapMode, setMapMode] = useState<CompetitorMapMode>(null);
  const [radiusCenter, setRadiusCenter] = useState<CompetitorMapPoint | null>(null);
  const [radiusMiles, setRadiusMiles] = useState(10);
  const [keyword, setKeyword] = useState("sprinkler repair near me");
  const [surface, setSurface] = useState<"MAPS" | "ORGANIC">("MAPS");
  const [scanOffset, setScanOffset] = useState(0);
  const [discovery, setDiscovery] = useState({ keyword: "sprinkler repair near me", latitude: "40.39", longitude: "-111.85" });
  const [discoveryResults, setDiscoveryResults] = useState<JsonObject[]>([]);
  const [locationTargetId, setLocationTargetId] = useState("");
  const [simulator, setSimulator] = useState({ currentLatitude: "", currentLongitude: "", latitude: "40.39", longitude: "-111.85" });
  const [simulation, setSimulation] = useState<JsonObject | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/marketing/competitors", { cache: "no-store" });
    if (!response.ok) throw new Error("Unable to load competitor analysis");
    const payload = await response.json();
    setData(payload);
    setLocationTargetId((current) =>
      payload.competitors?.some((competitor: Competitor) => competitor.id === current)
        ? current
        : payload.competitors?.[0]?.id ?? ""
    );
    if (!gridLoadedRef.current) {
      const gridResponse = await fetch("/api/marketing/competitors/grid", { cache: "no-store" });
      if (gridResponse.ok) {
        const gridPayload = await gridResponse.json();
        setAvailableGridPoints(gridPayload.points ?? []);
        setGridPoints(gridPayload.savedPoints ?? []);
        setGridDirty(false);
        gridLoadedRef.current = true;
      }
    }
  }, []);

  useEffect(() => {
    void load()
      .catch((error) => toast.error(error instanceof Error ? error.message : "Unable to load"))
      .finally(() => setLoading(false));
  }, [load]);

  const request = async (key: string, url: string, options: RequestInit = {}) => {
    setBusy(key);
    try {
      const response = await fetch(url, {
        ...options,
        headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Request failed");
      return payload;
    } finally {
      setBusy(null);
    }
  };

  const addCompetitor = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await request("add", "/api/marketing/competitors", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setForm({ name: "", websiteUrl: "", placeId: "", latitude: "", longitude: "" });
      await load();
      toast.success("Competitor added");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to add competitor");
    }
  };

  const runAudit = async (competitor: Competitor) => {
    try {
      const result = await request(`audit-${competitor.id}`, `/api/marketing/competitors/${competitor.id}/audit`, {
        method: "POST",
      });
      await load();
      if (result.audit?.status === "COMPLETE") toast.success(`${competitor.name} audit complete`);
      else toast.warning(`${competitor.name} audit finished with partial data`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Audit failed");
    }
  };

  const refreshReviews = async (competitor: Competitor, audit: Audit) => {
    try {
      const result = await request(
        `reviews-${competitor.id}`,
        `/api/marketing/competitors/${competitor.id}/reviews`,
        { method: "POST", body: JSON.stringify({ auditId: audit.id }) }
      );
      await load();
      result.ready ? toast.success("Review history loaded") : toast.message("Reviews are still processing");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to refresh reviews");
    }
  };

  const removeCompetitor = async (competitor: Competitor) => {
    if (!window.confirm(`Stop tracking ${competitor.name}? Historical snapshots will be retained.`)) return;
    try {
      await request(`delete-${competitor.id}`, `/api/marketing/competitors/${competitor.id}`, {
        method: "DELETE",
      });
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to remove competitor");
    }
  };

  const loadGridPreview = async () => {
    try {
      const payload = await request("map", "/api/marketing/competitors/grid");
      setAvailableGridPoints(payload.points ?? []);
      setMapMode("select");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to build grid preview");
    }
  };

  const generateGrid = async () => {
    try {
      const payload = await request("grid", "/api/marketing/competitors/grid", { method: "POST" });
      const gridResponse = await fetch("/api/marketing/competitors/grid", { cache: "no-store" });
      const gridPayload = await gridResponse.json();
      setAvailableGridPoints(gridPayload.points ?? []);
      setGridPoints(gridPayload.savedPoints ?? []);
      setGridDirty(false);
      await load();
      toast.success(`${payload.pointCount} two-mile search points ready`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to generate grid");
    }
  };

  const saveSelectedGrid = async () => {
    try {
      const payload = await request("save-grid", "/api/marketing/competitors/grid", {
        method: "POST",
        body: JSON.stringify({ points: gridPoints }),
      });
      setGridDirty(false);
      setScanOffset(0);
      await load();
      toast.success(`${payload.pointCount} selected scan points saved`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save selected points");
    }
  };

  const scanBatch = async () => {
    if (gridDirty) {
      toast.error("Save the selected map points before scanning");
      return;
    }
    if (!window.confirm(`Run ${surface} searches for up to 20 grid points? This uses paid DataForSEO API calls.`)) return;
    try {
      const payload = await request("scan", "/api/marketing/competitors/scan", {
        method: "POST",
        body: JSON.stringify({ keyword, surface, offset: scanOffset, limit: 20 }),
      });
      setScanOffset(payload.nextOffset ?? 0);
      await load();
      toast.success(`Scanned ${payload.processed} points; API cost $${Number(payload.costUsd || 0).toFixed(4)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Grid scan failed");
    }
  };

  const handleMapClick = useCallback(
    (point: CompetitorMapPoint) => {
      const latitude = point.latitude.toFixed(7);
      const longitude = point.longitude.toFixed(7);
      if (mapMode === "current") {
        setSimulator((value) => ({
          ...value,
          currentLatitude: latitude,
          currentLongitude: longitude,
        }));
      } else if (mapMode === "proposed") {
        setSimulator((value) => ({ ...value, latitude, longitude }));
      } else if (mapMode === "radius") {
        setRadiusCenter({ latitude: Number(latitude), longitude: Number(longitude) });
      }
    },
    [mapMode]
  );

  const handleGridPointClick = useCallback((index: number) => {
    const point = availableGridPoints[index];
    if (!point) return;
    setGridPoints((value) => {
      const key = pointKey(point);
      const selected = value.some((candidate) => pointKey(candidate) === key);
      return selected
        ? value.filter((candidate) => pointKey(candidate) !== key)
        : [...value, point];
    });
    setGridDirty(true);
  }, [availableGridPoints]);

  const selectRadiusPoints = (replace: boolean) => {
    if (!radiusCenter) {
      toast.error("Choose the radius center on the map first");
      setMapMode("radius");
      return;
    }
    const matches = availableGridPoints.filter(
      (point) => milesBetween(radiusCenter, point) <= radiusMiles
    );
    if (!matches.length) {
      toast.error("No two-mile grid points fall inside that radius");
      return;
    }
    setGridPoints((value) => {
      if (replace) return matches;
      const merged = new globalThis.Map(value.map((point) => [pointKey(point), point]));
      for (const point of matches) merged.set(pointKey(point), point);
      return [...merged.values()];
    });
    setGridDirty(true);
    setMapMode("select");
    toast.success(`${matches.length} grid points selected inside the radius`);
  };

  const discover = async () => {
    try {
      const payload = await request("discover", "/api/marketing/competitors/discover", {
        method: "POST",
        body: JSON.stringify(discovery),
      });
      setDiscoveryResults(payload.results ?? []);
      toast.success(`Found ${(payload.results ?? []).length} local results`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Discovery failed");
    }
  };

  const addDiscovered = (result: JsonObject) => {
    setForm({
      name: text(result.title, ""),
      websiteUrl: text(result.url, ""),
      placeId: text(result.place_id, ""),
      latitude: String(number(result.latitude) ?? ""),
      longitude: String(number(result.longitude) ?? ""),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const addDiscoveredLocation = async (result: JsonObject) => {
    if (!locationTargetId) {
      toast.error("Choose the competitor this GBP belongs to");
      return;
    }
    try {
      await request("add-location", `/api/marketing/competitors/${locationTargetId}/locations`, {
        method: "POST",
        body: JSON.stringify(result),
      });
      await load();
      toast.success("GBP location assigned to competitor");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to assign GBP location");
    }
  };

  const exportCompetitorsCsv = () => {
    if (!data) return;
    const headers = [
      "competitor_name", "competitor_website", "competitor_domain", "gbp_location_name",
      "place_id", "cid", "address", "latitude", "longitude", "category", "phone",
      "rating", "reviews", "photos", "services", "audit_status", "audit_date",
      "domain_rank_0_1000", "backlinks", "referring_domains", "broken_backlinks",
      "organic_results", "audit_cost_usd", "audit_errors",
    ];
    const csvCell = (value: unknown) => {
      const raw = value === null || value === undefined ? "" : String(value);
      return `"${raw.replace(/"/g, '""')}"`;
    };
    const rows = data.competitors.flatMap((competitor) => {
      const audit = competitor.auditSnapshots[0];
      const backlink = competitor.backlinkSnapshots[0];
      const profiles: Array<Profile | null> = competitor.profiles.length
        ? competitor.profiles
        : [null];
      return profiles.map((profile) => {
        const snapshot = profile?.snapshots[0];
        return [
          competitor.name,
          competitor.websiteUrl,
          competitor.domain,
          profile?.title,
          profile?.placeId,
          profile?.cid,
          profile?.address,
          profile?.latitude,
          profile?.longitude,
          profile?.primaryCategory,
          profile?.phone,
          snapshot?.rating,
          snapshot?.reviewCount,
          snapshot?.totalPhotos,
          profile?.services.map((service) => service.name).join(" | "),
          audit?.status,
          audit?.capturedAt,
          backlink?.rank,
          backlink?.backlinks,
          backlink?.referringDomains,
          backlink?.brokenBacklinks,
          asArray(audit?.organicJson).length,
          audit?.costUsd,
          audit?.errorMessage,
        ];
      });
    });
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `competitor-analysis-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const simulate = async () => {
    const currentLocations =
      simulator.currentLatitude && simulator.currentLongitude
        ? [{ latitude: simulator.currentLatitude, longitude: simulator.currentLongitude }]
        : [];
    try {
      const payload = await request("simulate", "/api/marketing/competitors/simulate", {
        method: "POST",
        body: JSON.stringify({
          latitude: simulator.latitude,
          longitude: simulator.longitude,
          currentLocations,
        }),
      });
      setSimulation(payload);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Simulation failed");
    }
  };

  const competitorLocations = useMemo(
    () =>
      (data?.competitors ?? []).flatMap((competitor) =>
        competitor.profiles
          .filter((profile) => profile.latitude !== null && profile.longitude !== null)
          .map((profile) => ({
            name: competitor.name,
            latitude: profile.latitude!,
            longitude: profile.longitude!,
          }))
      ),
    [data]
  );
  const proposed =
    Number.isFinite(Number(simulator.latitude)) && Number.isFinite(Number(simulator.longitude))
      ? { latitude: Number(simulator.latitude), longitude: Number(simulator.longitude) }
      : null;
  const current =
    Number.isFinite(Number(simulator.currentLatitude)) &&
    Number.isFinite(Number(simulator.currentLongitude)) &&
    simulator.currentLatitude !== "" &&
    simulator.currentLongitude !== ""
      ? {
          latitude: Number(simulator.currentLatitude),
          longitude: Number(simulator.currentLongitude),
        }
      : null;

  if (loading) {
    return <div className="flex min-h-[300px] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }
  if (!data) return <p className="text-sm text-destructive">Unable to load competitor analysis.</p>;

  return (
    <div className="space-y-6">
      {!data.configured ? (
        <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/20">
          <CardContent className="flex gap-3 pt-6 text-sm">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
            <div><p className="font-medium">DataForSEO credentials are not configured.</p><p className="text-muted-foreground">Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD to enable discovery, audits, backlinks, reviews, and grid scans. Territory planning still works without them.</p></div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4"><div><CardTitle className="flex items-center gap-2"><Building2 className="h-5 w-5" />Tracked competitors</CardTitle><CardDescription>Add up to ten brands. A brand may have multiple GBP locations.</CardDescription></div><Button variant="outline" size="sm" disabled={!data.competitors.length} onClick={exportCompetitorsCsv}><Download className="mr-2 h-4 w-4" />Export CSV</Button></CardHeader>
          <CardContent>
            <form onSubmit={addCompetitor} className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              <Input required placeholder="Competitor name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <Input placeholder="Website URL" value={form.websiteUrl} onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })} />
              <Input placeholder="Place ID (optional)" value={form.placeId} onChange={(e) => setForm({ ...form, placeId: e.target.value })} />
              <Input inputMode="decimal" placeholder="Latitude (optional)" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} />
              <div className="flex gap-2"><Input inputMode="decimal" placeholder="Longitude" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} /><Button disabled={busy === "add" || data.competitors.length >= 10} type="submit"><Plus className="mr-1 h-4 w-4" />Add</Button></div>
            </form>
            <p className="mt-3 text-xs text-muted-foreground">{data.competitors.length} of 10 competitor slots used. Enter the business name and website; the audit will search Google Maps and save the matching GBP automatically. Place ID is optional.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Territory coverage</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm">
            <Metric label="Tracked cities" value={data.grid.trackedCities} />
            <Metric label="Service ZIPs" value={`${data.grid.resolvedZips}/${data.grid.serviceAreaZips}`} />
            <Metric label="Planned grid" value={compact(data.grid.previewPointCount)} />
            <Metric label="Saved points" value={compact(data.grid.savedPointCount)} />
          </CardContent>
        </Card>
      </div>

      {data.competitors.length ? (
        <Tabs defaultValue={data.competitors[0].id}>
          <TabsList className="h-auto flex-wrap justify-start">
            {data.competitors.map((competitor) => <TabsTrigger key={competitor.id} value={competitor.id}>{competitor.name}</TabsTrigger>)}
          </TabsList>
          {data.competitors.map((competitor) => (
            <TabsContent key={competitor.id} value={competitor.id} className="mt-4">
              <CompetitorReport competitor={competitor} busy={busy} runAudit={runAudit} refreshReviews={refreshReviews} removeCompetitor={removeCompetitor} />
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <Card className="border-dashed"><CardContent className="py-10 text-center text-sm text-muted-foreground">Add a competitor or use local discovery below to begin.</CardContent></Card>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Search className="h-5 w-5" />Local competitor discovery</CardTitle><CardDescription>Search Google Maps from a precise coordinate, then add matching businesses above.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-4"><Input value={discovery.keyword} onChange={(e) => setDiscovery({ ...discovery, keyword: e.target.value })} className="sm:col-span-2" /><Input value={discovery.latitude} onChange={(e) => setDiscovery({ ...discovery, latitude: e.target.value })} placeholder="Latitude" /><Input value={discovery.longitude} onChange={(e) => setDiscovery({ ...discovery, longitude: e.target.value })} placeholder="Longitude" /></div>
            <Button variant="outline" disabled={!data.configured || busy === "discover"} onClick={discover}>{busy === "discover" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Radar className="mr-2 h-4 w-4" />}Discover competitors</Button>
            {discoveryResults.length ? <><div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3"><span className="text-xs font-medium">Assign a found GBP to:</span><select className={nativeSelectClassName} value={locationTargetId} onChange={(event) => setLocationTargetId(event.target.value)}><option value="">Choose competitor</option>{data.competitors.map((competitor) => <option key={competitor.id} value={competitor.id}>{competitor.name}</option>)}</select></div><div className="max-h-80 divide-y overflow-auto rounded-md border">{discoveryResults.slice(0, 20).map((result, index) => <div key={`${text(result.place_id)}-${index}`} className="flex items-center justify-between gap-3 p-3 text-sm"><div><p className="font-medium">{text(result.title)}</p><p className="text-xs text-muted-foreground">Rank {number(result.rank_group) ?? index + 1} · {text(result.address)}</p></div><div className="flex gap-1"><Button size="sm" variant="outline" disabled={!locationTargetId || busy === "add-location"} onClick={() => addDiscoveredLocation(result)}>Add location</Button><Button size="sm" variant="ghost" disabled={data.competitors.length >= 10} onClick={() => addDiscovered(result)}>New competitor</Button></div></div>)}</div></> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Distance vs. top-three probability</CardTitle><CardDescription>Observed from saved competitor rankings. Empty bands use a conservative decay model only during simulation.</CardDescription></CardHeader>
          <CardContent className="space-y-3">{data.curve.map((row) => <div key={row.label} className="grid grid-cols-[72px_1fr_72px] items-center gap-3 text-sm"><span>{row.label}</span><div className="h-3 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(row.probability ?? 0) * 100}%` }} /></div><span className="text-right text-muted-foreground">{percent(row.probability)} <span className="text-[10px]">({row.observations})</span></span></div>)}</CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Map className="h-5 w-5" />GBP location placement simulator</CardTitle><CardDescription>Select the pre-generated two-mile points individually, or choose a center and radius to select the grid points inside it. Empty map clicks never create scan points.</CardDescription></CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy === "map"} onClick={loadGridPreview}>Show automatic two-mile grid</Button>
            <Button variant="outline" disabled={busy === "grid"} onClick={generateGrid}>Select and save entire grid</Button>
            <Button disabled={busy === "save-grid" || !gridPoints.length || !gridDirty} onClick={saveSelectedGrid}>Save {gridPoints.length} selected points</Button>
            <Button variant="ghost" disabled={!gridPoints.length} onClick={() => { setGridPoints([]); setGridDirty(true); setMapMode("select"); }}>Clear selection</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">Map click mode:</span>
            <Button size="sm" variant={mapMode === "select" ? "default" : "outline"} onClick={() => setMapMode(mapMode === "select" ? null : "select")}>Select grid points</Button>
            <Button size="sm" variant={mapMode === "radius" ? "default" : "outline"} onClick={() => setMapMode(mapMode === "radius" ? null : "radius")}>Choose radius center</Button>
            <Button size="sm" variant={mapMode === "current" ? "default" : "outline"} onClick={() => setMapMode(mapMode === "current" ? null : "current")}>Set current office</Button>
            <Button size="sm" variant={mapMode === "proposed" ? "default" : "outline"} onClick={() => setMapMode(mapMode === "proposed" ? null : "proposed")}>Set proposed office</Button>
            <span className="text-xs text-muted-foreground">{gridPoints.length} of {availableGridPoints.length} grid points selected{gridDirty ? " · unsaved changes" : ` · ${data.grid.selectionMode.toLowerCase()} set saved`}</span>
          </div>
          <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/20 p-3">
            <div><p className="mb-1 text-xs font-medium text-muted-foreground">Selection radius (miles)</p><Input className="w-36" type="number" min={1} max={100} value={radiusMiles} onChange={(event) => setRadiusMiles(Math.max(1, Number(event.target.value) || 1))} /></div>
            <Button variant="outline" disabled={!availableGridPoints.length} onClick={() => selectRadiusPoints(false)}>Add points in radius</Button>
            <Button variant="outline" disabled={!availableGridPoints.length} onClick={() => selectRadiusPoints(true)}>Only points in radius</Button>
            <span className="pb-2 text-xs text-muted-foreground">{radiusCenter ? `Center: ${radiusCenter.latitude.toFixed(4)}, ${radiusCenter.longitude.toFixed(4)}` : "Click Choose radius center, then click the map."}</span>
          </div>
          {data.grid.capped ? <p className="text-xs text-amber-700">The preview reached the 2,500-point safety cap. Narrow the tracked territory before scanning every point.</p> : null}
          <div className="grid gap-3 lg:grid-cols-[1fr_170px_160px_auto]"><Input value={keyword} onChange={(e) => setKeyword(e.target.value)} /><select className={nativeSelectClassName} value={surface} onChange={(e) => setSurface(e.target.value as "MAPS" | "ORGANIC")}><option value="MAPS">Google Maps</option><option value="ORGANIC">Google Organic</option></select><Input type="number" min={0} value={scanOffset} onChange={(e) => setScanOffset(Number(e.target.value) || 0)} aria-label="Scan offset" /><Button disabled={!data.configured || !data.grid.savedPointCount || gridDirty || busy === "scan"} onClick={scanBatch}>{busy === "scan" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Scan next 20</Button></div>
          <CompetitorGridMap points={availableGridPoints} selectedPoints={gridPoints} competitorLocations={competitorLocations} currentLocation={current} proposedLocation={proposed} radiusCenter={radiusCenter} radiusMiles={radiusMiles} interactionMode={mapMode} onMapClick={handleMapClick} onPointClick={handleGridPointClick} />
          <div className="grid gap-4 lg:grid-cols-[1fr_1fr_auto]"><div><p className="mb-1 text-xs font-medium text-muted-foreground">Current office (optional)</p><div className="grid grid-cols-2 gap-2"><Input placeholder="Latitude" value={simulator.currentLatitude} onChange={(e) => setSimulator({ ...simulator, currentLatitude: e.target.value })} /><Input placeholder="Longitude" value={simulator.currentLongitude} onChange={(e) => setSimulator({ ...simulator, currentLongitude: e.target.value })} /></div></div><div><p className="mb-1 text-xs font-medium text-muted-foreground">Proposed office</p><div className="grid grid-cols-2 gap-2"><Input placeholder="Latitude" value={simulator.latitude} onChange={(e) => setSimulator({ ...simulator, latitude: e.target.value })} /><Input placeholder="Longitude" value={simulator.longitude} onChange={(e) => setSimulator({ ...simulator, longitude: e.target.value })} /></div></div><Button className="self-end" disabled={busy === "simulate" || !data.grid.savedPointCount || gridDirty} onClick={simulate}><MapPin className="mr-2 h-4 w-4" />Simulate placement</Button></div>
          {simulation ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><Metric label="Grid points" value={compact(number(simulation.gridPoints))} /><Metric label="Current coverage" value={compact(number(simulation.baselineCovered))} /><Metric label="Proposed coverage" value={compact(number(simulation.proposedCovered))} /><Metric label="Incremental sq. mi." value={compact(number(simulation.incrementalSquareMiles))} /><Metric label="Mean probability lift" value={percent(number(simulation.meanProbabilityLift))} /></div> : null}
          {data.recentRuns.length ? <div><h3 className="mb-2 text-sm font-medium">Recent scan batches</h3><Table><TableHeader><TableRow><TableHead>Keyword</TableHead><TableHead>Surface</TableHead><TableHead>Points</TableHead><TableHead>Status</TableHead><TableHead>Cost</TableHead><TableHead>Run</TableHead></TableRow></TableHeader><TableBody>{data.recentRuns.map((run) => <TableRow key={run.id}><TableCell>{run.keyword}</TableCell><TableCell>{run.surface}</TableCell><TableCell>{run.pointCount}</TableCell><TableCell><Badge variant="outline">{run.status}</Badge></TableCell><TableCell>${Number(run.costUsd || 0).toFixed(4)}</TableCell><TableCell>{format(new Date(run.createdAt), "MMM d, h:mm a")}</TableCell></TableRow>)}</TableBody></Table></div> : null}
        </CardContent>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg border bg-muted/25 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></div>;
}

function CompetitorReport({ competitor, busy, runAudit, refreshReviews, removeCompetitor }: { competitor: Competitor; busy: string | null; runAudit: (competitor: Competitor) => void; refreshReviews: (competitor: Competitor, audit: Audit) => void; removeCompetitor: (competitor: Competitor) => void }) {
  const [showBacklinks, setShowBacklinks] = useState(false);
  const [showOrganic, setShowOrganic] = useState(false);
  const profile = competitor.profiles[0];
  const snapshot = profile?.snapshots[0];
  const audit = competitor.auditSnapshots[0];
  const backlink = competitor.backlinkSnapshots[0];
  const backlinkRows = asArray(asObject(backlink?.rawJson).sampleBacklinks).map(asObject);
  const organicRows = asArray(audit?.organicJson).flatMap((entry) => {
    const item = asObject(entry);
    const children = asArray(item.items).map(asObject);
    return children.length ? children : [item];
  });
  const website = asObject(audit?.websiteJson);
  const review = asObject(audit?.reviewMetrics);
  const topPages = asArray(website.topPages).filter((page): page is string => typeof page === "string");
  const sections = asArray(website.sections).map(asObject);
  const safeUrl = (value: unknown) => {
    const raw = typeof value === "string" ? value : "";
    return /^https?:\/\//i.test(raw) ? raw : null;
  };

  return <TooltipProvider delayDuration={200}><Card><CardHeader className="flex flex-row items-start justify-between gap-4"><div><div className="flex flex-wrap items-center gap-2"><CardTitle>{competitor.name}</CardTitle>{audit ? <Badge variant={audit.status === "COMPLETE" ? "success" : "outline"}>{audit.status}</Badge> : null}<Badge variant="outline">{competitor.profiles.length} GBP {competitor.profiles.length === 1 ? "location" : "locations"}</Badge></div><CardDescription className="mt-1">{profile?.address || competitor.domain || "Run an audit to resolve the GBP profile."}</CardDescription></div><div className="flex gap-2"><Button size="sm" disabled={busy === `audit-${competitor.id}`} onClick={() => runAudit(competitor)}>{busy === `audit-${competitor.id}` ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{audit ? "Refresh audit" : "Run audit"}</Button><Button size="icon" variant="ghost" onClick={() => removeCompetitor(competitor)} aria-label="Remove competitor"><Trash2 className="h-4 w-4" /></Button></div></CardHeader><CardContent className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><Metric label="Rating" value={snapshot?.rating ? `${snapshot.rating.toFixed(1)} ★` : "—"} /><Metric label="Reviews" value={compact(snapshot?.reviewCount)} /><Metric label="Photos" value={compact(snapshot?.totalPhotos)} /><button type="button" className="rounded-lg border bg-muted/25 p-3 text-left transition hover:border-primary hover:bg-muted/50" onClick={() => setShowBacklinks((value) => !value)}><p className="text-xs text-primary underline-offset-2 hover:underline">Backlinks · view sources</p><p className="mt-1 text-lg font-semibold">{compact(backlink?.backlinks)}</p></button><Metric label="Referring domains" value={compact(backlink?.referringDomains)} /></div>

    {showBacklinks ? <div className="rounded-lg border"><div className="border-b p-3"><h3 className="text-sm font-semibold">Top referring backlink sources</h3><p className="text-xs text-muted-foreground">One high-authority source page per referring domain, up to 50 from the latest audit.</p></div>{backlinkRows.length ? <div className="max-h-96 overflow-auto"><Table><TableHeader><TableRow><TableHead>Referring domain</TableHead><TableHead>Source page</TableHead><TableHead>Links to</TableHead><TableHead>Domain rank</TableHead></TableRow></TableHeader><TableBody>{backlinkRows.map((row, index) => { const source = safeUrl(row.url_from); const target = safeUrl(row.url_to); return <TableRow key={`${text(row.domain_from)}-${index}`}><TableCell className="font-medium">{text(row.domain_from)}</TableCell><TableCell>{source ? <a className="text-primary hover:underline" href={source} target="_blank" rel="noreferrer">{text(row.page_from_title, source)}</a> : text(row.page_from_title)}</TableCell><TableCell>{target ? <a className="text-primary hover:underline" href={target} target="_blank" rel="noreferrer">{target}</a> : "—"}</TableCell><TableCell>{number(row.domain_from_rank) ?? "—"}</TableCell></TableRow>; })}</TableBody></Table></div> : <p className="p-4 text-sm text-muted-foreground">Refresh this audit to load referring domains and source pages.</p>}</div> : null}

    <div><h3 className="mb-2 text-sm font-semibold">Google Business Profile locations</h3>{competitor.profiles.length ? <div className="grid gap-3 lg:grid-cols-2">{competitor.profiles.map((location) => { const locationSnapshot = location.snapshots[0]; return <div key={location.id} className="rounded-lg border p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-medium">{location.title}</p><p className="text-xs text-muted-foreground">{location.address || "Address not loaded yet"}</p></div>{locationSnapshot?.rating ? <Badge variant="outline">{locationSnapshot.rating.toFixed(1)} ★ · {compact(locationSnapshot.reviewCount)}</Badge> : null}</div><dl className="mt-3 grid grid-cols-[100px_1fr] gap-x-3 gap-y-1 text-xs"><dt className="text-muted-foreground">Category</dt><dd>{location.primaryCategory || "—"}</dd><dt className="text-muted-foreground">Place ID</dt><dd className="break-all">{location.placeId || "—"}</dd><dt className="text-muted-foreground">Coordinates</dt><dd>{location.latitude == null || location.longitude == null ? "—" : `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`}</dd><dt className="text-muted-foreground">Photos</dt><dd>{compact(locationSnapshot?.totalPhotos)}</dd><dt className="text-muted-foreground">Services</dt><dd>{location.services.length ? location.services.slice(0, 10).map((service) => service.name).join(", ") : "—"}</dd></dl></div>; })}</div> : <p className="text-sm text-muted-foreground">No GBP locations allocated yet. Use Local competitor discovery below to assign one or more.</p>}</div>

    <div className="grid gap-6 lg:grid-cols-2"><div><h3 className="mb-2 text-sm font-semibold">Review velocity</h3>{review.status === "PENDING" ? <div className="rounded-md border border-dashed p-4 text-sm"><p>Review history is processing at DataForSEO.</p><Button className="mt-3" size="sm" variant="outline" disabled={busy === `reviews-${competitor.id}`} onClick={() => refreshReviews(competitor, audit)}><RefreshCw className="mr-2 h-4 w-4" />Check results</Button></div> : <div className="grid grid-cols-2 gap-2"><Metric label="Last 30 days" value={compact(number(review.reviews30Days))} /><Metric label="Last 90 days" value={compact(number(review.reviews90Days))} /><Metric label="Last year" value={compact(number(review.reviews365Days))} /><Metric label="Response rate" value={percent(number(review.ownerResponseRate))} /></div>}</div><div><h3 className="mb-2 text-sm font-semibold">Website structure</h3>{website.totalPages ? <><p className="mb-2 text-sm text-muted-foreground">{compact(number(website.totalPages))} sitemap pages across {sections.length} top-level sections.</p><div className="flex flex-wrap gap-2">{sections.slice(0, 12).map((section, index) => <Badge key={`${text(section.name)}-${index}`} variant="outline">{text(section.name)} · {compact(number(section.pages))}</Badge>)}</div>{topPages.length ? <div className="mt-3 max-h-44 space-y-1 overflow-auto rounded-md border p-3">{topPages.slice(0, 30).map((page) => <a key={page} href={page} target="_blank" rel="noreferrer" className="flex items-center gap-1 truncate text-xs text-primary hover:underline"><ExternalLink className="h-3 w-3 shrink-0" />{page}</a>)}</div> : null}</> : <p className="text-sm text-muted-foreground">No sitemap structure captured yet.</p>}</div></div>

    <div><h3 className="mb-2 text-sm font-semibold">Authority & audit</h3><dl className="grid grid-cols-[180px_1fr] gap-x-3 gap-y-2 text-sm"><dt className="flex items-center gap-1 text-muted-foreground">Domain Rank<Tooltip><TooltipTrigger asChild><button type="button" aria-label="Explain Domain Rank"><HelpCircle className="h-3.5 w-3.5" /></button></TooltipTrigger><TooltipContent className="max-w-xs">DataForSEO’s link-authority score on a 0–1,000 scale. Higher scores indicate a stronger backlink profile; it is not a Google ranking.</TooltipContent></Tooltip></dt><dd>{backlink?.rank ?? "—"}</dd><dt className="text-muted-foreground">Broken backlinks</dt><dd>{compact(backlink?.brokenBacklinks)}</dd><dt className="flex items-center gap-1 text-muted-foreground">Organic results<Tooltip><TooltipTrigger asChild><button type="button" aria-label="Explain Organic Results"><HelpCircle className="h-3.5 w-3.5" /></button></TooltipTrigger><TooltipContent className="max-w-xs">Search-result entries returned for the competitor’s latest branded organic search. Click the count to inspect ranks and pages.</TooltipContent></Tooltip></dt><dd><button type="button" className="text-primary hover:underline" onClick={() => setShowOrganic((value) => !value)}>{organicRows.length} · view results</button></dd><dt className="text-muted-foreground">Audit API cost</dt><dd>{audit?.costUsd == null ? "—" : `$${audit.costUsd.toFixed(4)}`}</dd><dt className="text-muted-foreground">Last audit</dt><dd>{audit ? format(new Date(audit.capturedAt), "MMM d, yyyy h:mm a") : "—"}</dd></dl>{audit?.errorMessage ? <p className="mt-3 text-xs text-amber-700">{audit.errorMessage}</p> : null}{competitor.websiteUrl ? <Button size="sm" variant="ghost" className="mt-2 px-0" asChild><a href={competitor.websiteUrl} target="_blank" rel="noreferrer"><Globe2 className="mr-2 h-4 w-4" />Open website</a></Button> : null}</div>

    {showOrganic ? <div className="rounded-lg border"><div className="border-b p-3"><h3 className="text-sm font-semibold">Organic search results</h3><p className="text-xs text-muted-foreground">Latest branded Google organic results captured by the audit.</p></div>{organicRows.length ? <div className="max-h-96 overflow-auto"><Table><TableHeader><TableRow><TableHead>Rank</TableHead><TableHead>Result</TableHead><TableHead>Type</TableHead></TableRow></TableHeader><TableBody>{organicRows.map((row, index) => { const url = safeUrl(row.url); return <TableRow key={`${text(row.title)}-${index}`}><TableCell>{number(row.rank_group ?? row.rank_absolute) ?? index + 1}</TableCell><TableCell>{url ? <a className="text-primary hover:underline" href={url} target="_blank" rel="noreferrer">{text(row.title, text(row.domain, url))}</a> : text(row.title, text(row.domain))}</TableCell><TableCell>{text(row.type)}</TableCell></TableRow>; })}</TableBody></Table></div> : <p className="p-4 text-sm text-muted-foreground">No organic result details are available yet.</p>}</div> : null}
  </CardContent></Card></TooltipProvider>;
}
