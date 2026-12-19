type Person = { id: string; name: string };
export type GalleryVisit = {
  id: string; title: string; date: string; city: string;
  customer: Person | null;
  technicians: Person[];
  attachments: { id: string; fileName: string; mimeType: string }[];
};
export type Filters = {
  technician: string; customer: string; city: string; from: string; to: string;
};

export function galleryFiles(visits: GalleryVisit[], filters: Filters) {
  return visits.filter(v =>
    (!filters.technician || v.technicians.some(t => t.id === filters.technician)) &&
    (!filters.customer || v.customer?.id === filters.customer) &&
    (!filters.city || v.city.toLowerCase() === filters.city) &&
    (!filters.from || v.date >= filters.from) && (!filters.to || v.date <= filters.to)
  ).flatMap(v => v.attachments.map(a => ({
    ...a, visit: v, blobUrl: "/api/gallery/" + encodeURIComponent(a.id),
  })));
}

export type GalleryFile = ReturnType<typeof galleryFiles>[number];

export function archiveName(file: GalleryFile, index: number) {
  const clean = (s: string) => s.normalize("NFKC").replace(/[^\p{L}\p{N} _.-]/gu, "_").replace(/[ .]+$/g, "");
  const name = clean(file.fileName) || "attachment";
  const short = name.length > 100 ? name.slice(0, 78) + "_" + name.slice(-20) : name;
  const folder = file.visit.date + " " + clean(file.visit.city).slice(0, 32).trim() + " " + clean(file.visit.title).slice(0, 44).trim();
  return folder.trim().replace(/[. ]+$/, "") + "/" + String(index + 1).padStart(5, "0") + "-" + short;
}
