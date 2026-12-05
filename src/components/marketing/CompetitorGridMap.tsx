"use client";

import { useEffect, useRef } from "react";

type Point = { latitude: number; longitude: number };

export function CompetitorGridMap({
  points,
  competitorLocations = [],
  proposedLocation,
}: {
  points: Point[];
  competitorLocations?: Array<Point & { name: string }>;
  proposedLocation?: Point | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);

  useEffect(() => {
    if (!containerRef.current || !points.length) return;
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
      const sampleEvery = Math.max(1, Math.ceil(points.length / 1200));
      points.forEach((point, index) => {
        if (index % sampleEvery !== 0) return;
        L.circleMarker([point.latitude, point.longitude], {
          radius: 2.5,
          color: "#2563eb",
          weight: 1,
          fillColor: "#60a5fa",
          fillOpacity: 0.45,
        }).addTo(map);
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
      if (proposedLocation) {
        L.circleMarker([proposedLocation.latitude, proposedLocation.longitude], {
          radius: 9,
          color: "#047857",
          weight: 3,
          fillColor: "#10b981",
          fillOpacity: 0.85,
        })
          .addTo(map)
          .bindTooltip("Proposed location");
      }
      const bounds = L.latLngBounds(points.map((point) => [point.latitude, point.longitude]));
      map.fitBounds(bounds.pad(0.08));
    });
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [points, competitorLocations, proposedLocation]);

  return <div ref={containerRef} className="h-[430px] w-full overflow-hidden rounded-lg border" />;
}
