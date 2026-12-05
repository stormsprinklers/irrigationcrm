"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type CompetitorMapPoint = { id?: string; latitude: number; longitude: number };
export type CompetitorMapMode = "select" | "radius" | "current" | "proposed" | null;

const pointKey = (point: CompetitorMapPoint) =>
  `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)}`;
type LeafletDrawingApi = Pick<
  typeof import("leaflet"),
  "circle" | "circleMarker" | "latLngBounds" | "DomEvent"
>;

export function CompetitorGridMap({
  points,
  selectedPoints,
  competitorLocations = [],
  currentLocation,
  proposedLocation,
  radiusCenter,
  radiusMiles,
  interactionMode,
  onMapClick,
  onPointClick,
}: {
  points: CompetitorMapPoint[];
  selectedPoints: CompetitorMapPoint[];
  competitorLocations?: Array<CompetitorMapPoint & { name: string }>;
  currentLocation?: CompetitorMapPoint | null;
  proposedLocation?: CompetitorMapPoint | null;
  radiusCenter?: CompetitorMapPoint | null;
  radiusMiles?: number;
  interactionMode?: CompetitorMapMode;
  onMapClick?: (point: CompetitorMapPoint) => void;
  onPointClick?: (index: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const leafletRef = useRef<LeafletDrawingApi | null>(null);
  const gridLayerRef = useRef<import("leaflet").LayerGroup | null>(null);
  const locationLayerRef = useRef<import("leaflet").LayerGroup | null>(null);
  const radiusLayerRef = useRef<import("leaflet").LayerGroup | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const selectedKeys = useMemo(() => new Set(selectedPoints.map(pointKey)), [selectedPoints]);

  useEffect(() => {
    if (!containerRef.current) return;
    let disposed = false;
    void import("leaflet").then((module) => {
      if (disposed || !containerRef.current) return;
      const L = module.default;
      leafletRef.current = L;
      const map = L.map(containerRef.current, { scrollWheelZoom: true }).setView(
        [40.39, -111.85],
        9
      );
      mapRef.current = map;
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);
      gridLayerRef.current = L.layerGroup().addTo(map);
      locationLayerRef.current = L.layerGroup().addTo(map);
      radiusLayerRef.current = L.layerGroup().addTo(map);
      setMapReady(true);
    });
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
      gridLayerRef.current = null;
      locationLayerRef.current = null;
      radiusLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    map.off("click");
    if (!["radius", "current", "proposed"].includes(interactionMode ?? "")) return;
    map.on("click", (event) => {
      onMapClick?.({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    });
    return () => {
      map.off("click");
    };
  }, [interactionMode, mapReady, onMapClick]);

  useEffect(() => {
    const L = leafletRef.current;
    const layer = gridLayerRef.current;
    if (!mapReady || !L || !layer) return;
    layer.clearLayers();
    points.forEach((point, index) => {
      const selected = selectedKeys.has(pointKey(point));
      const marker = L.circleMarker([point.latitude, point.longitude], {
        radius: selected ? 6 : 4.5,
        color: selected ? "#1d4ed8" : "#64748b",
        weight: selected ? 2.5 : 1.5,
        fillColor: selected ? "#60a5fa" : "#f8fafc",
        fillOpacity: selected ? 0.9 : 0.75,
      }).addTo(layer);
      marker.bindTooltip(
        interactionMode === "select"
          ? `${selected ? "Selected" : "Available"} two-mile point — click to ${selected ? "remove" : "select"}`
          : selected
            ? "Selected two-mile scan point"
            : "Available two-mile scan point"
      );
      if (interactionMode === "select") {
        marker.on("click", (event: import("leaflet").LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(event);
          onPointClick?.(index);
        });
      }
    });
  }, [interactionMode, mapReady, onPointClick, points, selectedKeys]);

  useEffect(() => {
    const L = leafletRef.current;
    const layer = locationLayerRef.current;
    if (!mapReady || !L || !layer) return;
    layer.clearLayers();
    for (const location of competitorLocations) {
      L.circleMarker([location.latitude, location.longitude], {
        radius: 8,
        color: "#b91c1c",
        weight: 2,
        fillColor: "#ef4444",
        fillOpacity: 0.8,
      })
        .addTo(layer)
        .bindTooltip(location.name);
    }
    if (currentLocation) {
      L.circleMarker([currentLocation.latitude, currentLocation.longitude], {
        radius: 9,
        color: "#b45309",
        weight: 3,
        fillColor: "#f59e0b",
        fillOpacity: 0.9,
      })
        .addTo(layer)
        .bindTooltip("Current office");
    }
    if (proposedLocation) {
      L.circleMarker([proposedLocation.latitude, proposedLocation.longitude], {
        radius: 9,
        color: "#047857",
        weight: 3,
        fillColor: "#10b981",
        fillOpacity: 0.9,
      })
        .addTo(layer)
        .bindTooltip("Proposed office");
    }
  }, [competitorLocations, currentLocation, mapReady, proposedLocation]);

  useEffect(() => {
    const L = leafletRef.current;
    const layer = radiusLayerRef.current;
    if (!mapReady || !L || !layer) return;
    layer.clearLayers();
    if (!radiusCenter || !radiusMiles || radiusMiles <= 0) return;
    L.circle([radiusCenter.latitude, radiusCenter.longitude], {
      radius: radiusMiles * 1609.344,
      color: "#7c3aed",
      weight: 2,
      fillColor: "#a78bfa",
      fillOpacity: 0.12,
    })
      .addTo(layer)
      .bindTooltip(`${radiusMiles} mile selection radius`);
    L.circleMarker([radiusCenter.latitude, radiusCenter.longitude], {
      radius: 5,
      color: "#6d28d9",
      weight: 2,
      fillColor: "#8b5cf6",
      fillOpacity: 1,
    })
      .addTo(layer)
      .bindTooltip("Radius center");
  }, [mapReady, radiusCenter, radiusMiles]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!mapReady || !L || !map) return;
    if (!points.length) {
      map.setView([40.39, -111.85], 9);
      return;
    }
    const bounds = L.latLngBounds(
      points.map((point) => [point.latitude, point.longitude] as [number, number])
    );
    map.fitBounds(bounds.pad(0.08), { maxZoom: 12 });
  }, [mapReady, points]);

  return (
    <div
      ref={containerRef}
      className={`h-[500px] w-full overflow-hidden rounded-lg border ${
        interactionMode && interactionMode !== "select" ? "cursor-crosshair" : ""
      }`}
    />
  );
}
