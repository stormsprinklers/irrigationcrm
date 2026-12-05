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
import { haversineMiles, type simulateIncrementalCoverage } from "@/lib/marketing/competitor-geo";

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

function officePoint(latitude: string, longitude: string) {
  if (!latitude.trim() || !longitude.trim()) return null;
  const point = { latitude: Number(latitude), longitude: Number(longitude) };
  return Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180 ? point : null;
}

export function CompetitorAnalysisDashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const gridLoadedRef = useRef(false);
  const [form, setForm] = useState({ name: "", websiteUrl: "", placeId: "", latitude: "", longitude: "" });
  const [availableGridPoints, setAvailableGridPoints] = useState<CompetitorMapPoint[]>([]);
  const [gridPoints, setGridPoints] = useState<CompetitorMapPoint[]>([]);
  const [gridDirty, setGridDirty] = useState(false);
  const [mapView, setMapView] = useState<"compare" | "scan">("compare");
  const [mapMode, setMapMode] = useState<CompetitorMapMode>("proposed");
  const [radiusCenter, setRadiusCenter] = useState<CompetitorMapPoint | null>(null);
  const [radiusMiles, setRadiusMiles] = useState(10);
  const [keyword, setKeyword] = useState("sprinkler repair near me");
  const [surface, setSurface] = useState<"MAPS" | "ORGANIC">("MAPS");
  const [scanOffset, setScanOffset] = useState<number | null>(0);
  const [discovery, setDiscovery] = useState({ keyword: "sprinkler repair near me", latitude: "40.39", longitude: "-111.85" });
  const [discoveryResults, setDiscoveryResults] = useState<JsonObject[]>([]);
  const [locationTargetId, setLocationTargetId] = useState("");
  const [simulator, setSimulator] = useState({ currentLatitude: "", currentLongitude: "", latitude: "", longitude: "" });
  const [simulation, setSimulation] = useState<ReturnType<typeof simulateIncrementalCoverage> | null>(null);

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

  const reviewPending = data?.competitors.some((competitor) =>
    asObject(competitor.auditSnapshots[0]?.reviewMetrics).status === "PENDING"
  );
  useEffect(() => {
    if (!reviewPending) return;
    const timer = window.setInterval(() => { void load().catch(() => {}); }, 30_000);
    return () => window.clearInterval(timer);
  }, [load, reviewPending]);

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

  const repairOrganicLinks = async () => {
    if (!window.confirm("Try to resolve up to 500 saved Google links? DataForSEO charges $0.001 per batch of up to 100 links. Expired links may be unavailable.")) return;
    try {
      const result = await request("organic-repair", "/api/marketing/competitors/repair-organic-links", { method: "POST" });
      await load();
      const message = `${result.resolved} links resolved, ${result.unavailable} unavailable, ${result.remaining} remaining. API cost $${Number(result.costUsd).toFixed(3)}.`;
      if (result.failedBatches) toast.warning(message);
      else toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to repair saved search links");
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

  const scanBatch = async () => {
    if (scanOffset === null || !gridPoints.length) return;
    const count = Math.min(20, gridPoints.length - scanOffset);
    const searchType = surface === "MAPS" ? "Google Maps" : "Google Search";
    if (!window.confirm(`Run ${count} paid DataForSEO ${searchType} searches for “${keyword.trim()}”?`)) return;
    try {
      if (gridDirty) {
        await request("save-grid", "/api/marketing/competitors/grid", {
          method: "POST",
          body: JSON.stringify({ points: gridPoints }),
        });
        setGridDirty(false);
      }
      const payload = await request("scan", "/api/marketing/competitors/scan", {
        method: "POST",
        body: JSON.stringify({ keyword, surface, offset: scanOffset, limit: 20 }),
      });
      setScanOffset(payload.failures === payload.processed ? scanOffset : payload.nextOffset);
      await load();
      const cost = `$${Number(payload.costUsd || 0).toFixed(4)}`;
      if (payload.failures) toast.warning(`${payload.failures} of ${payload.processed} searches failed. API cost ${cost}.`);
      else toast.success(`Scanned ${payload.processed} points. API cost ${cost}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Grid scan failed");
    }
  };

  const handleMapClick = useCallback(
    (point: CompetitorMapPoint) => {
      if (busy === "simulate" || busy === "scan" || busy === "save-grid") return;
      const latitude = point.latitude.toFixed(7);
      const longitude = point.longitude.toFixed(7);
      if (mapMode === "current") {
        setSimulator((value) => ({
          ...value,
          currentLatitude: latitude,
          currentLongitude: longitude,
        }));
        setSimulation(null);
        setMapMode("proposed");
      } else if (mapMode === "proposed") {
        setSimulator((value) => ({ ...value, latitude, longitude }));
        setSimulation(null);
      } else if (mapMode === "radius") {
        setRadiusCenter({ latitude: Number(latitude), longitude: Number(longitude) });
      }
    },
    [busy, mapMode]
  );

  const handleGridPointClick = useCallback((index: number) => {
    if (busy === "scan" || busy === "save-grid") return;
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
    setScanOffset(0);
  }, [availableGridPoints, busy]);

  const radiusPoints = useMemo(() => radiusCenter ? availableGridPoints.filter(
    (point) => haversineMiles(radiusCenter, point) <= radiusMiles
  ) : [], [availableGridPoints, radiusCenter, radiusMiles]);

  const selectScanPoints = (points: CompetitorMapPoint[]) => {
    setGridPoints(points);
    setGridDirty(true);
    setScanOffset(0);
    setMapMode("select");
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

  const proposed = officePoint(simulator.latitude, simulator.longitude);
  const current = officePoint(simulator.currentLatitude, simulator.currentLongitude);
  const hasInvalidCurrent = Boolean(simulator.currentLatitude || simulator.currentLongitude) && !current;

  const simulate = async () => {
    if (!proposed || hasInvalidCurrent) return;
    try {
      const payload = await request("simulate", "/api/marketing/competitors/simulate", {
        method: "POST",
        body: JSON.stringify({
          ...proposed,
          currentLocations: current ? [current] : [],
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
          .filter((profile) => profile.latitude !== null && profile.longitude !== null &&
            (profile.latitude !== 0 || profile.longitude !== 0))
          .map((profile) => ({
            name: profile.title,
            latitude: profile.latitude!,
            longitude: profile.longitude!,
          }))
      ),
    [data]
  );
  const comparing = mapView === "compare";
  const scanLocked = busy === "scan" || busy === "save-grid";
  const nextScanCount = scanOffset === null ? 0 : Math.min(20, gridPoints.length - scanOffset);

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
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
            <div><CardTitle className="flex items-center gap-2"><Building2 className="h-5 w-5" />Tracked competitors</CardTitle><CardDescription>Each competitor can have multiple GBP locations.</CardDescription></div>
            {data.competitors.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" size="sm" disabled={!data.configured || busy === "organic-repair"} onClick={repairOrganicLinks}>Repair saved Google links</Button>
                <Button variant="outline" size="sm" asChild>
                  <a href="/api/marketing/competitors/export" download><Download className="mr-2 h-4 w-4" />Download full audit CSV</a>
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent>
            <form onSubmit={addCompetitor} className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              <Input required placeholder="Competitor name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <Input placeholder="Website URL" value={form.websiteUrl} onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })} />
              <Input placeholder="Place ID (optional)" value={form.placeId} onChange={(e) => setForm({ ...form, placeId: e.target.value })} />
              <Input inputMode="decimal" placeholder="Latitude (optional)" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} />
              <div className="flex gap-2"><Input inputMode="decimal" placeholder="Longitude" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} /><Button disabled={busy === "add"} type="submit"><Plus className="mr-1 h-4 w-4" />Add</Button></div>
            </form>
            <p className="mt-3 text-xs text-muted-foreground">Enter the business name and website so the audit can find and save the matching Google Business Profile. Place ID is optional.</p>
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
              <CompetitorReport competitor={competitor} busy={busy} runAudit={runAudit} removeCompetitor={removeCompetitor} />
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <Card className="border-dashed"><CardContent className="py-10 text-center text-sm text-muted-foreground">Add a competitor or use local discovery below to begin.</CardContent></Card>
      )}

      <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Search className="h-5 w-5" />Local competitor discovery</CardTitle><CardDescription>Search Google Maps from a precise coordinate, then add matching businesses above.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-4"><Input value={discovery.keyword} onChange={(e) => setDiscovery({ ...discovery, keyword: e.target.value })} className="sm:col-span-2" /><Input value={discovery.latitude} onChange={(e) => setDiscovery({ ...discovery, latitude: e.target.value })} placeholder="Latitude" /><Input value={discovery.longitude} onChange={(e) => setDiscovery({ ...discovery, longitude: e.target.value })} placeholder="Longitude" /></div>
            <Button variant="outline" disabled={!data.configured || busy === "discover"} onClick={discover}>{busy === "discover" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Radar className="mr-2 h-4 w-4" />}Discover competitors</Button>
            {discoveryResults.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3">
                  <label htmlFor="discovered-location-competitor" className="text-xs font-medium">Assign a found GBP to:</label>
                  <select id="discovered-location-competitor" className={nativeSelectClassName} value={locationTargetId} onChange={(event) => setLocationTargetId(event.target.value)}>
                    <option value="">Choose competitor</option>
                    {data.competitors.map((competitor) => <option key={competitor.id} value={competitor.id}>{competitor.name}</option>)}
                  </select>
                </div>
                <div className="max-h-80 divide-y overflow-auto rounded-md border">
                  {discoveryResults.slice(0, 20).map((result, index) => (
                    <div key={`${text(result.place_id)}-${index}`} className="flex items-center justify-between gap-3 p-3 text-sm">
                      <div>
                        <p className="font-medium">{text(result.title)}</p>
                        <p className="text-xs text-muted-foreground">Rank {number(result.rank_group) ?? index + 1} · {text(result.address)}</p>
                      </div>
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" disabled={!locationTargetId || busy === "add-location"} onClick={() => addDiscoveredLocation(result)}>Add location</Button>
                        <Button size="sm" variant="ghost" onClick={() => addDiscovered(result)}>New competitor</Button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Map className="h-5 w-5" />Google Maps coverage planner</CardTitle>
          <CardDescription>See where adding a Google Business Profile location could improve your chances of ranking in the Google Maps top three.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Coverage planner task">
            <Button size="sm" variant={comparing ? "secondary" : "ghost"} aria-pressed={comparing} onClick={() => { setMapView("compare"); setMapMode("proposed"); }}>Compare office locations</Button>
            <Button size="sm" variant={comparing ? "ghost" : "secondary"} aria-pressed={!comparing} onClick={() => { setMapView("scan"); setMapMode("select"); }}>Scan Google rankings</Button>
          </div>
          {comparing ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3">
              <p className="w-full text-sm" role="status">
                {mapMode === "current" ? "Click the map to pin your current office." : proposed ? "Click another spot to move the proposed office, or estimate coverage." : "Click the map to pin a proposed office. Add your current office for a comparison."}
              </p>
              {mapMode === "current" ? (
                <Button size="sm" variant="outline" onClick={() => setMapMode("proposed")}>Cancel</Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busy === "simulate"} onClick={() => setMapMode("current")}>{current ? "Move current office" : "Add current office"}</Button>
              )}
              {current && <Button size="sm" variant="ghost" disabled={busy === "simulate"} onClick={() => {
                setSimulator((value) => ({ ...value, currentLatitude: "", currentLongitude: "" }));
                setSimulation(null);
                setMapMode("proposed");
              }}>Remove current office</Button>}
              <Button size="sm" className="sm:ml-auto" disabled={!proposed || hasInvalidCurrent || !availableGridPoints.length || busy === "simulate" || mapMode === "current"} onClick={simulate}>
                {busy === "simulate" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MapPin className="mr-2 h-4 w-4" />}
                Estimate coverage
              </Button>
            </div>
          ) : (
            <div className="space-y-3 rounded-md border bg-muted/20 p-3">
              <p className="text-sm">Click existing two-mile dots to choose where Google searches run. Maps scans provide ranking data for the office estimate.</p>
              <div className="flex flex-wrap items-end gap-2">
                <Button size="sm" variant="outline" disabled={scanLocked || !availableGridPoints.length} onClick={() => selectScanPoints(availableGridPoints)}>Select all points</Button>
                <Button size="sm" variant="ghost" disabled={scanLocked || !gridPoints.length} onClick={() => selectScanPoints([])}>Clear points</Button>
                <Button size="sm" variant={mapMode === "radius" ? "secondary" : "outline"} disabled={scanLocked || !availableGridPoints.length} onClick={() => setMapMode(mapMode === "radius" ? "select" : "radius")}>
                  {mapMode === "radius" ? "Back to selecting dots" : "Select within a radius"}
                </Button>
              </div>
              {mapMode === "radius" && <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1 text-xs font-medium">Radius in miles
                  <Input className="h-8 w-28" type="number" min={1} max={100} value={radiusMiles} onChange={(event) => setRadiusMiles(Math.min(100, Math.max(1, Number(event.target.value) || 1)))} />
                </label>
                <Button size="sm" variant="outline" disabled={!radiusPoints.length} onClick={() => selectScanPoints(radiusPoints)}>Select {radiusPoints.length} points</Button>
                <p className="pb-1 text-sm text-muted-foreground" role="status">{radiusCenter ? "Click the map again to move the center." : "Click the map to set the center of the circle."}</p>
              </div>}
            </div>
          )}
          {!availableGridPoints.length && <p className="text-sm text-muted-foreground">Add tracked SEO cities or service-area ZIPs to generate map points.</p>}
          {data.grid.capped && <p className="text-sm text-amber-700">The service-area grid is limited to 2,500 points.</p>}
          <CompetitorGridMap
            points={availableGridPoints}
            selectedPoints={gridPoints}
            competitorLocations={competitorLocations}
            currentLocation={comparing ? current : null}
            proposedLocation={comparing ? proposed : null}
            radiusCenter={!comparing && mapMode === "radius" ? radiusCenter : null}
            radiusMiles={radiusMiles}
            interactionMode={mapMode}
            onMapClick={handleMapClick}
            onPointClick={handleGridPointClick}
            coveragePoints={comparing ? simulation?.points : undefined}
            showGrid={!comparing || Boolean(simulation)}
          />
          {comparing ? (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground" aria-label="Map legend">
                <MapLegend color="bg-red-500">Competitor GBP</MapLegend>
                <MapLegend color="bg-amber-500">Current office</MapLegend>
                <MapLegend color="bg-emerald-700">Proposed office</MapLegend>
                {simulation && <>
                  <MapLegend color="bg-sky-500">Covered with current office</MapLegend>
                  <MapLegend color="bg-lime-500">Coverage added by proposed office</MapLegend>
                  <MapLegend color="bg-slate-400">Below coverage threshold</MapLegend>
                </>}
              </div>
              {simulation && <div className="space-y-3 rounded-md border p-4" aria-live="polite">
                <h3 className="font-semibold">Estimated top-three coverage added at {simulation.incrementalCovered} search points</h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  {current && <Metric label="Covered with current office" value={simulation.baselineCovered} />}
                  <Metric label={current ? "Covered with both offices" : "Covered with proposed office"} value={`${simulation.proposedCovered} of ${simulation.gridPoints}`} />
                  <Metric label="Estimated area added" value={`${simulation.incrementalSquareMiles.toLocaleString()} sq mi`} />
                </div>
                <p className="text-sm text-muted-foreground">
                  Coverage means an estimated top-three chance of at least {percent(simulation.threshold)}. {simulation.observations
                    ? `Based on ${simulation.observations.toLocaleString()} recorded competitor Maps results, with estimates for distances without observations.`
                    : "No competitor Maps results are available yet. This preview uses a distance-based model."}
                </p>
              </div>}
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">Enter exact office coordinates</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {([
                    ["latitude", "Proposed latitude"], ["longitude", "Proposed longitude"],
                    ["currentLatitude", "Current latitude (optional)"], ["currentLongitude", "Current longitude (optional)"],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="space-y-1">
                      {label}
                      <Input inputMode="decimal" disabled={busy === "simulate"} value={simulator[key]} onChange={(event) => {
                        setSimulator((value) => ({ ...value, [key]: event.target.value }));
                        setSimulation(null);
                      }} />
                    </label>
                  ))}
                </div>
                {((simulator.latitude || simulator.longitude) && !proposed || hasInvalidCurrent) && <p className="mt-2 text-sm text-destructive">Enter a valid latitude and longitude for each office.</p>}
              </details>
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">Ranking observations by distance</summary>
                <p className="my-2 text-muted-foreground">Share of recorded competitor Google Maps results that ranked in the top three, grouped by distance from the business.</p>
                <div className="space-y-2">
                  {data.curve.map((row) => <p key={row.label}>{row.label} · {percent(row.probability)} · {row.observations} results</p>)}
                </div>
              </details>
            </>
          ) : (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground" aria-label="Map legend">
                <MapLegend color="bg-blue-500">Selected scan point</MapLegend>
                <MapLegend color="bg-slate-400">Available scan point</MapLegend>
                <MapLegend color="bg-red-500">Competitor GBP</MapLegend>
              </div>
              <div className="space-y-3 rounded-md border p-4">
                <p className="text-sm font-medium" aria-live="polite">{gridPoints.length} points selected{scanOffset === null ? " · All batches run" : scanOffset > 0 ? ` · ${scanOffset} of ${gridPoints.length} attempted` : ""}</p>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="min-w-52 flex-1 space-y-1 text-sm">Search keyword
                    <Input disabled={scanLocked} value={keyword} onChange={(event) => { setKeyword(event.target.value); setScanOffset(0); }} />
                  </label>
                  <label className="space-y-1 text-sm">Search type
                    <select className={nativeSelectClassName} disabled={scanLocked} value={surface} onChange={(event) => {
                      setSurface(event.target.value === "ORGANIC" ? "ORGANIC" : "MAPS");
                      setScanOffset(0);
                    }}><option value="MAPS">Google Maps</option><option value="ORGANIC">Google Search</option></select>
                  </label>
                  {scanOffset === null ? <Button variant="outline" onClick={() => setScanOffset(0)}>Start another scan</Button> : (
                    <Button disabled={!data.configured || !keyword.trim() || nextScanCount <= 0 || scanLocked || mapMode === "radius"} onClick={scanBatch}>
                      {scanLocked && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      {scanLocked ? "Scanning…" : nextScanCount > 0 ? `Scan ${nextScanCount} points` : "Scan selected points"}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">Scans use paid DataForSEO searches in batches of up to 20 points.</p>
              </div>
              {data.recentRuns.length > 0 && <details className="text-sm">
                <summary className="cursor-pointer font-medium">Recent scan batches</summary>
                <Table><TableHeader><TableRow><TableHead>Keyword</TableHead><TableHead>Surface</TableHead><TableHead>Points</TableHead><TableHead>Status</TableHead><TableHead>Cost</TableHead><TableHead>Run</TableHead></TableRow></TableHeader><TableBody>{data.recentRuns.map((run) => <TableRow key={run.id}><TableCell>{run.keyword}</TableCell><TableCell>{run.surface}</TableCell><TableCell>{run.pointCount}</TableCell><TableCell><Badge variant="outline">{run.status}</Badge></TableCell><TableCell>${Number(run.costUsd || 0).toFixed(4)}</TableCell><TableCell>{format(new Date(run.createdAt), "MMM d, h:mm a")}</TableCell></TableRow>)}</TableBody></Table>
              </details>}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function MapLegend({ color, children }: { color: string; children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`h-2.5 w-2.5 rounded-full ${color}`} />{children}</span>;
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg border bg-muted/25 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></div>;
}

function OperatingHours({ workHours }: { workHours: unknown }) {
  const timetable = asObject(asObject(workHours).timetable);
  if (!Object.keys(timetable).length) return <span>—</span>;
  const time = (value: unknown) => {
    const { hour, minute } = asObject(value);
    return typeof hour === "number" ? `${hour.toString().padStart(2, "0")}:${String(minute ?? 0).padStart(2, "0")}` : "";
  };
  return <details>
    <summary className="cursor-pointer">View weekly hours</summary>
    <dl className="mt-2 grid grid-cols-[75px_1fr] gap-1">
      {["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].filter((day) => day in timetable).map((day) => (
        <div className="contents" key={day}>
          <dt className="capitalize text-muted-foreground">{day}</dt>
          <dd>{asArray(timetable[day]).map((slot) => {
            const { open, close } = asObject(slot);
            return [time(open), time(close)].filter(Boolean).join("–");
          }).filter(Boolean).join(", ") || (timetable[day] === null ? "Closed" : "—")}</dd>
        </div>
      ))}
    </dl>
  </details>;
}

function CompetitorReport({ competitor, busy, runAudit, removeCompetitor }: { competitor: Competitor; busy: string | null; runAudit: (competitor: Competitor) => void; removeCompetitor: (competitor: Competitor) => void }) {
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
  const analyzedPages = asArray(website.pageAnalysis).map(asObject);
  const websiteServices = asArray(website.websiteServices).map(asObject);
  const safeUrl = (value: unknown) => {
    const raw = typeof value === "string" ? value : "";
    return /^https?:\/\//i.test(raw) ? raw : null;
  };

  return <TooltipProvider delayDuration={200}><Card><CardHeader className="flex flex-row items-start justify-between gap-4"><div><div className="flex flex-wrap items-center gap-2"><CardTitle>{competitor.name}</CardTitle>{audit ? <Badge variant={audit.status === "COMPLETE" ? "success" : "outline"}>{audit.status}</Badge> : null}<Badge variant="outline">{competitor.profiles.length} GBP {competitor.profiles.length === 1 ? "location" : "locations"}</Badge></div><CardDescription className="mt-1">{profile?.address || competitor.domain || "Run an audit to resolve the GBP profile."}</CardDescription></div><div className="flex gap-2"><Button size="sm" disabled={busy === `audit-${competitor.id}`} onClick={() => runAudit(competitor)}>{busy === `audit-${competitor.id}` ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{audit ? "Refresh audit" : "Run audit"}</Button><Button size="icon" variant="ghost" onClick={() => removeCompetitor(competitor)} aria-label="Remove competitor"><Trash2 className="h-4 w-4" /></Button></div></CardHeader><CardContent className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><Metric label="Rating" value={snapshot?.rating ? `${snapshot.rating.toFixed(1)} ★` : "—"} /><Metric label="Reviews" value={compact(snapshot?.reviewCount)} /><Metric label="Photos" value={compact(snapshot?.totalPhotos)} /><button type="button" className="rounded-lg border bg-muted/25 p-3 text-left transition hover:border-primary hover:bg-muted/50" onClick={() => setShowBacklinks((value) => !value)}><p className="text-xs text-primary underline-offset-2 hover:underline">Backlinks · view sources</p><p className="mt-1 text-lg font-semibold">{compact(backlink?.backlinks)}</p></button><Metric label="Referring domains" value={compact(backlink?.referringDomains)} /></div>

    {showBacklinks ? <div className="rounded-lg border"><div className="border-b p-3"><h3 className="text-sm font-semibold">Top referring backlink sources</h3><p className="text-xs text-muted-foreground">One high-authority source page per referring domain, up to 50 from the latest audit.</p></div>{backlinkRows.length ? <div className="max-h-96 overflow-auto"><Table><TableHeader><TableRow><TableHead>Referring domain</TableHead><TableHead>Source page</TableHead><TableHead>Links to</TableHead><TableHead>Domain rank</TableHead></TableRow></TableHeader><TableBody>{backlinkRows.map((row, index) => { const source = safeUrl(row.url_from); const target = safeUrl(row.url_to); return <TableRow key={`${text(row.domain_from)}-${index}`}><TableCell className="font-medium">{text(row.domain_from)}</TableCell><TableCell>{source ? <a className="text-primary hover:underline" href={source} target="_blank" rel="noreferrer">{text(row.page_from_title, source)}</a> : text(row.page_from_title)}</TableCell><TableCell>{target ? <a className="text-primary hover:underline" href={target} target="_blank" rel="noreferrer">{target}</a> : "—"}</TableCell><TableCell>{number(row.domain_from_rank) ?? "—"}</TableCell></TableRow>; })}</TableBody></Table></div> : <p className="p-4 text-sm text-muted-foreground">Refresh this audit to load referring domains and source pages.</p>}</div> : null}

    <div>
      <h3 className="mb-2 text-sm font-semibold">Google Business Profile locations</h3>
      {competitor.profiles.length ? <div className="grid gap-3 lg:grid-cols-2">
        {competitor.profiles.map((location) => {
          const locationSnapshot = location.snapshots[0];
          return <div key={location.id} className="rounded-lg border p-4">
            <div className="flex items-start justify-between gap-3">
              <div><p className="font-medium">{location.title}</p><p className="text-xs text-muted-foreground">{location.address || "Address not loaded yet"}</p></div>
              {locationSnapshot?.rating != null && <Badge variant="outline">{locationSnapshot.rating.toFixed(1)} ★ · {compact(locationSnapshot.reviewCount)}</Badge>}
            </div>
            <dl className="mt-3 grid grid-cols-[100px_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Category</dt><dd>{location.primaryCategory || "—"}</dd>
              <dt className="text-muted-foreground">Place ID</dt><dd className="break-all">{location.placeId || "—"}</dd>
              <dt className="text-muted-foreground">Coordinates</dt><dd>{location.latitude == null || location.longitude == null ? "—" : `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`}</dd>
              <dt className="text-muted-foreground">Photos</dt><dd>{compact(locationSnapshot?.totalPhotos)}</dd>
              <dt className="text-muted-foreground">Hours</dt><dd><OperatingHours workHours={locationSnapshot?.workHours} /></dd>
              <dt className="text-muted-foreground">GBP services</dt><dd>{location.services.length ? location.services.map((service) => service.name).join(", ") : "No GBP services captured"}</dd>
            </dl>
          </div>;
        })}
      </div> : <p className="text-sm text-muted-foreground">Run an audit or assign a verified listing using Local competitor discovery.</p>}
    </div>

    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <h3 className="mb-2 text-sm font-semibold">Review velocity</h3>
        {review.status === "PENDING" ? (
          <p className="rounded-md border border-dashed p-4 text-sm">Reviews are processing. Results appear here automatically when DataForSEO finishes.</p>
        ) : review.status === "UNAVAILABLE" ? (
          <p className="text-sm text-muted-foreground">{text(review.providerMessage, "DataForSEO could not retrieve this review task.")}</p>
        ) : review.status === "COMPLETE" || review.status === "PARTIAL" ? (
          <>
            {review.status === "PARTIAL" && <p className="mb-2 text-sm text-muted-foreground">DataForSEO returned a partial review sample.</p>}
            <div className="grid grid-cols-2 gap-2">
              <Metric label="Last 30 days" value={compact(number(review.reviews30Days))} />
              <Metric label="Last 90 days" value={compact(number(review.reviews90Days))} />
              <Metric label="Last year" value={compact(number(review.reviews365Days))} />
              <Metric label="Response rate" value={percent(review.ownerResponseRate == null ? null : number(review.ownerResponseRate))} />
            </div>
          </>
        ) : <p className="text-sm text-muted-foreground">No review history has been requested for this audit.</p>}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Website structure</h3>
        {website.totalPages ? <>
          <p className="mb-2 text-sm text-muted-foreground">
            {compact(number(website.totalPages))} URLs found
            {website.inventorySource === "HOMEPAGE_LINKS" ? " via homepage links" : website.inventorySource === "HOMEPAGE_ONLY" ? " from the homepage" : " via sitemap"}
            {website.truncated ? " · partial inventory" : ""}
          </p>
          <div className="flex flex-wrap gap-2">{sections.slice(0, 12).map((section, index) => <Badge key={`${text(section.name)}-${index}`} variant="outline">{text(section.name)} · {compact(number(section.pages))}</Badge>)}</div>
          {topPages.length > 0 && <div className="mt-3 max-h-44 space-y-1 overflow-auto rounded-md border p-3">
            {topPages.slice(0, 30).flatMap((page) => safeUrl(page) ? [
              <a key={page} href={page} target="_blank" rel="noreferrer" className="flex items-center gap-1 truncate text-xs text-primary hover:underline"><ExternalLink className="h-3 w-3 shrink-0" />{page}</a>,
            ] : [])}
          </div>}
          {websiteServices.length > 0 && <div className="mt-3 text-sm">
            <h4 className="font-medium">Services found on the website</h4>
            <p className="text-muted-foreground">{[...new Set(websiteServices.map((service) => text(service.name)))].join(", ")}</p>
          </div>}
        </> : <p className="text-sm text-muted-foreground">No website inventory captured yet.</p>}
      </div>
    </div>
    {analyzedPages.length > 0 && <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">On-page SEO · {analyzedPages.length} sampled pages</summary>
      <div className="mt-2 max-h-72 overflow-auto">
        <Table><TableHeader><TableRow><TableHead>Page</TableHead><TableHead>Description</TableHead><TableHead>H1s</TableHead><TableHead>Words</TableHead><TableHead>Crawl result</TableHead></TableRow></TableHeader>
          <TableBody>{analyzedPages.map((page, index) => {
            const url = safeUrl(page.finalUrl ?? page.url);
            return <TableRow key={`${url}-${index}`}>
              <TableCell>{url ? <a href={url} target="_blank" rel="noreferrer" className="break-all text-primary hover:underline">{text(page.title, url)}</a> : text(page.title)}</TableCell>
              <TableCell>{text(page.metaDescription)}</TableCell>
              <TableCell>{compact(number(page.h1Count))}</TableCell>
              <TableCell>{compact(number(page.wordCount))}</TableCell>
              <TableCell>{page.error ? text(page.error) : page.hasNoindex ? "Noindex" : `HTTP ${text(String(page.statusCode ?? ""))}`}</TableCell>
            </TableRow>;
          })}</TableBody>
        </Table>
      </div>
    </details>}

    <div><h3 className="mb-2 text-sm font-semibold">Authority & audit</h3><dl className="grid grid-cols-[180px_1fr] gap-x-3 gap-y-2 text-sm"><dt className="flex items-center gap-1 text-muted-foreground">Domain Rank<Tooltip><TooltipTrigger asChild><button type="button" aria-label="Explain Domain Rank"><HelpCircle className="h-3.5 w-3.5" /></button></TooltipTrigger><TooltipContent className="max-w-xs">DataForSEO’s link-authority score on a 0–1,000 scale. Higher scores indicate a stronger backlink profile; it is not a Google ranking.</TooltipContent></Tooltip></dt><dd>{backlink?.rank ?? "—"}</dd><dt className="text-muted-foreground">Broken backlinks</dt><dd>{compact(backlink?.brokenBacklinks)}</dd><dt className="flex items-center gap-1 text-muted-foreground">Organic results<Tooltip><TooltipTrigger asChild><button type="button" aria-label="Explain Organic Results"><HelpCircle className="h-3.5 w-3.5" /></button></TooltipTrigger><TooltipContent className="max-w-xs">Search-result entries returned for the competitor’s latest branded organic search. Click the count to inspect ranks and pages.</TooltipContent></Tooltip></dt><dd><button type="button" className="text-primary hover:underline" onClick={() => setShowOrganic((value) => !value)}>{organicRows.length} · view results</button></dd><dt className="text-muted-foreground">Audit API cost</dt><dd>{audit?.costUsd == null ? "—" : `$${audit.costUsd.toFixed(4)}`}</dd><dt className="text-muted-foreground">Last audit</dt><dd>{audit ? format(new Date(audit.capturedAt), "MMM d, yyyy h:mm a") : "—"}</dd></dl>{audit?.errorMessage ? <p className="mt-3 text-xs text-amber-700">{audit.errorMessage}</p> : null}{competitor.websiteUrl ? <Button size="sm" variant="ghost" className="mt-2 px-0" asChild><a href={competitor.websiteUrl} target="_blank" rel="noreferrer"><Globe2 className="mr-2 h-4 w-4" />Open website</a></Button> : null}</div>

    {showOrganic && <div className="rounded-lg border">
      <div className="border-b p-3"><h3 className="text-sm font-semibold">Organic search results</h3><p className="text-xs text-muted-foreground">Latest branded Google organic results captured by the audit.</p></div>
      {organicRows.length ? <div className="max-h-96 overflow-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Rank</TableHead><TableHead>Result</TableHead><TableHead>Type</TableHead></TableRow></TableHeader>
          <TableBody>{organicRows.map((row, index) => {
            const url = safeUrl(row.url);
            return <TableRow key={`${text(row.title)}-${index}`}>
              <TableCell>{number(row.rank_group ?? row.rank_absolute) ?? index + 1}</TableCell>
              <TableCell>
                {url ? <a className="text-primary hover:underline" href={url} target="_blank" rel="noreferrer">{text(row.title, text(row.domain, url))}</a> : text(row.title, text(row.domain))}
                {typeof row.google_redirect_url === "string" && !url && <p className="text-xs text-muted-foreground">{row.destination_status === "UNAVAILABLE" ? "Destination unavailable" : "Destination unresolved"}</p>}
              </TableCell>
              <TableCell>{text(row.type)}</TableCell>
            </TableRow>;
          })}</TableBody>
        </Table>
      </div> : <p className="p-4 text-sm text-muted-foreground">No organic result details are available yet.</p>}
    </div>}
  </CardContent></Card></TooltipProvider>;
}
