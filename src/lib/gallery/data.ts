type Person = { id: string; name: string };
export type GalleryVisit = {
  id: string; title: string; date: string; city: string;
  customer: Person | null;
  jobType: string;
  storm: boolean;
  lineItems: string[];
  technicians: Person[];
  attachments: { id: string; fileName: string; mimeType: string }[];
};
export type Filters = {
  technician: string; customer: string; city: string; from: string; to: string;
  jobType: string; lineItem: string; checkedItems: string[];
};

function words(text: string) {
  return text.toLowerCase().replace(/\band\b/g, " ").match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function itemMatches(query: string, item: string) {
  const tokens = words(item);
  return words(query).every(term => tokens.some(token => token.startsWith(term)));
}

export function galleryFiles(visits: GalleryVisit[], filters: Filters) {
  const chosen = new Set(filters.checkedItems);
  return visits.filter(v =>
    (!filters.technician || v.technicians.some(t => t.id === filters.technician)) &&
    (!filters.customer || v.customer?.id === filters.customer) &&
    (!filters.city || v.city.toLowerCase() === filters.city) &&
    (!filters.jobType || v.jobType === filters.jobType) &&
    (chosen.size ? v.lineItems.some(item => chosen.has(item)) :
      !filters.lineItem.trim() || v.lineItems.some(item => itemMatches(filters.lineItem, item))) &&
    (!filters.from || v.date >= filters.from) && (!filters.to || v.date <= filters.to)
  ).flatMap(v => v.attachments.map(a => ({
    ...a, visit: v, blobUrl: "/api/gallery/" + encodeURIComponent(a.id),
  })));
}

export type GalleryFile = ReturnType<typeof galleryFiles>[number];

export function photoName(file: GalleryFile, sequence = 1) {
  if (!file.visit.storm || !file.mimeType.startsWith("image/") && !/\.(jpe?g|png|gif|webp|avif|heic)$/i.test(file.fileName)) return null;
  const city = file.visit.city.normalize("NFKC").replace(/[^\p{L}\p{N}-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  const ext = file.fileName.match(/\.(jpe?g|png|gif|webp|avif|heic|heif|bmp|tiff?)$/i)?.[1] ??
    file.mimeType.match(/^image\/([a-z0-9]+)$/i)?.[1] ?? "img";
  const suffix = sequence > 1 ? "_" + String(sequence).padStart(2, "0") : "";
  return `Storm_${file.visit.date}_${city || "UnknownCity"}${suffix}.${ext.toLowerCase()}`;
}

export function archiveNames(files: GalleryFile[]) {
  const counts = new Map<string, number>();
  return files.map((file,index) => {
    const base = photoName(file)?.toLowerCase();
    if (!base) return archiveName(file, index);
    const sequence = (counts.get(base) ?? 0) + 1;
    counts.set(base, sequence);
    return archiveName(file, index, photoName(file, sequence));
  });
}

function archiveName(file: GalleryFile, index: number, photo?: string | null) {
  const clean = (s: string) => s.normalize("NFKC").replace(/[^\p{L}\p{N} _.-]/gu, "_").replace(/[ .]+$/g, "");
  const name = clean(file.fileName) || "attachment";
  const short = name.length > 100 ? name.slice(0, 78) + "_" + name.slice(-20) : name;
  const folder = file.visit.date + " " + clean(file.visit.city).slice(0, 32).trim() + " " + clean(file.visit.title).slice(0, 44).trim();
  return folder.trim().replace(/[. ]+$/, "") + "/" + (photo ?? String(index + 1).padStart(5, "0") + "-" + short);
}
