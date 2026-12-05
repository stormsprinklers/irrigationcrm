"use client";

import { useEffect, useRef } from "react";

export type CompetitorMapPoint = { id?: string; latitude: number; longitude: number };
export type CompetitorMapMode = "scan" | "current" | "proposed" | null;

export function CompetitorGridMap({
  points,
  competitorLocations = [],
  currentLocation,
  proposedLocation,
  interactionMode,
  onMapClick,
  onPointClick,
}: {
  points: CompetitorMapPoint[];
  competitorLocations?: Array<CompetitorMapPoint & { name: string }>;
  currentLocation?: CompetitorMapPoint | null;
  proposedLocation?: CompetitorMapPoint | null;
  interactionMode?: CompetitorMapMode;
  onMapClick?: (point: CompetitorMapPoint) => void;
  onPointClick?: (index: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    let disposed = false;
    void import("leaflet").then((module) => {
      if (disposed || !containerRef.current) return;
      const L = module.default;
      mapRef.current?.remove();
      const map = L.map(containerRef.current, { scrollWheelZoom: true });
      mapRef.current = map;
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);

      map.on("click", (event) => {
        onMapClick?.({ latitude: event.latlng.lat, longitude: event.latlng.lng });
      });
      points.forEach((point, index) => {
        const marker = L.circleMarker([point.latitude, point.longitude], {
          radius: interactionMode === "scan" ? 5 : 3.5,
          color: "#1d4ed8",
          weight: interactionMode === "scan" ? 2 : 1,
          fillColor: "#60a5fa",
          fillOpacity: 0.65,
        }).addTo(map);
        if (interactionMode === "scan") {
          marker.bindTooltip("Selected scan point — click to remove");
          marker.on("click", (event) => {
            L.DomEvent.stopPropagation(event);
            onPointClick?.(index);
          });
        }
      });
      for (const location of competitorLocations) {
        L.circleMarker([location.latitude, location.longitude], {
          radius: 8,
          color: "#b91c1c",
          weight: 2,
          fillColor: "#ef4444",
          fillOpacity: 0.8,
        })
          .addTo(map)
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
          .addTo(map)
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
          .addTo(map)
          .bindTooltip("Proposed office");
      }

      const locations = [
        ...points,
        ...competitorLocations,
        ...(currentLocation ? [currentLocation] : []),
        ...(proposedLocation ? [proposedLocation] : []),
      ];
      if (locations.length) {
        const bounds = L.latLngBounds(
          locations.map((point) => [point.latitude, point.longitude] as [number, number])
        );
        map.fitBounds(bounds.pad(0.08), { maxZoom: 13 });
      } else {
        map.setView([40.5, -111.9], 9);
      }
    });
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [
    points,
    competitorLocations,
    currentLocation,
    proposedLocation,
    interactionMode,
    onMapClick,
    onPointClick,
  ]);

  return (
    <div
      ref={containerRef}
      className={`h-[500px] w-full overflow-hidden rounded-lg border ${interactionMode ? "cursor-crosshair" : ""}`}
    />
  );
}
