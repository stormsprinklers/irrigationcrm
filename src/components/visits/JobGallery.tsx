"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Images, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContentArea } from "@/components/layout/ContentArea";
import { AttachmentViewer, isPhoto } from "./VisitAttachmentsSection";
import { galleryFiles, itemMatches, photoName, type Filters, type GalleryFile, type GalleryVisit } from "@/lib/gallery/data";
import { exportGallery } from "@/lib/gallery/export";

const empty: Filters = { technician: "", city: "", customer: "", from: "", to: "", jobType: "", lineItem: "", checkedItems: [] };
const perPage = 48;
const control = "mt-1 h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm font-normal";

function Tile({ file }: { file: GalleryFile }) {
  const [failed, setFailed] = useState(false);
  if (failed || !isPhoto(file)) return (
    <span className="flex size-full flex-col items-center justify-center gap-2 p-4 text-muted-foreground">
      <FileText className="size-8" />
      <span className="w-full truncate text-xs">{file.fileName}</span>
    </span>
  );
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" src={file.blobUrl + "?thumbnail=1"} loading="lazy" decoding="async"
    onError={() => setFailed(true)} className="size-full object-cover transition-transform motion-safe:group-hover:scale-105" />;
}

function peopleOptions(people: {id: string; name: string}[]) {
  return Array.from(new Map(people.map(p => [p.id,p.name]))).sort((a,b) => a[1].localeCompare(b[1]));
}

export function JobGallery({ visits }: { visits: GalleryVisit[] }) {
  const [filters, setFilters] = useState(empty);
  const [showItems, setShowItems] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [preview, setPreview] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [notice, setNotice] = useState("");
  const cancel = useRef<AbortController | null>(null);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => () => cancel.current?.abort(), []);

  const { technicians, customers, cities, jobTypes, labels } = useMemo(() => ({
    labels: Array.from(new Set(visits.flatMap(v => v.lineItems))).sort((a,b)=>a.localeCompare(b)),
    jobTypes: Array.from(new Set(visits.map(v => v.jobType))).sort(),
    technicians: peopleOptions(visits.flatMap(v => v.technicians)),
    customers: peopleOptions(visits.flatMap(v => v.customer ? [v.customer] : [])),
    cities: Array.from(new Map(visits.filter(v => v.city).map(v => [v.city.toLowerCase(), v.city])))
      .sort((a,b) => a[0].localeCompare(b[0])),
  }), [visits]);
  const files = useMemo(() => galleryFiles(visits, filters), [visits, filters]);
  const results = useMemo(() => labels.filter(label => itemMatches(filters.lineItem, label)), [labels, filters.lineItem]);
  const visible = files.slice(page * perPage, (page + 1) * perPage);
  const index = files.findIndex(f => f.id === preview);
  const busy = progress !== null;
  const count = selected.size || files.length;
  const pageSelected = visible.every(file => selected.has(file.id));

  function changeSelection(ids: Set<string>) {
    setSelected(ids);
    setOffset(0);
    setNotice("");
  }
  function changeFilters(patch: Partial<Filters>) {
    setFilters({ ...filters, ...patch });
    setPage(0);
    changeSelection(new Set());
  }
  function toggleItem(label: string) {
    const checked = filters.checkedItems;
    changeFilters({checkedItems: checked.includes(label) ? checked.filter(x=>x!==label) : [...checked,label]});
  }
  function toggle(group: GalleryFile[], checked: boolean) {
    const ids = new Set(selected);
    for (const f of group) {
      if (checked) ids.add(f.id);
      else ids.delete(f.id);
    }
    changeSelection(ids);
  }
  function paginate(n: number) {
    setPage(n);
    top.current?.scrollIntoView({ block: "start" });
  }
  async function download() {
    const controller = new AbortController();
    cancel.current = controller;
    setProgress(offset);
    setNotice("");
    try {
      const next = await exportGallery(selected.size ? files.filter(f => selected.has(f.id)) : files,
        offset, controller.signal, setProgress);
      const remaining = count - next;
      setOffset(remaining ? next : 0);
      setNotice(remaining
        ? "ZIP part ready. Download the next part for the remaining " + remaining + " files. Keep your filters and selection unchanged."
        : "ZIP export ready · " + count.toLocaleString() + " files");
    } catch (error) {
      const stopped = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      controller.abort();
      setNotice(stopped ? "Export canceled." : error instanceof Error ? error.message : "Export failed. Please retry.");
    } finally {
      setProgress(null);
      cancel.current = null;
    }
  }
  return (
    <ContentArea>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Images className="size-6" /> Gallery</h1>
          <p className="mt-1 text-sm text-muted-foreground">Job attachments by visit date, newest first.</p>
        </div>
        <Button type="button" disabled={busy || !count} onClick={download}>
          <Download /> {offset ? "Download next ZIP" : selected.size ? "Export selected" : "Export all matches"} ({(count-offset).toLocaleString()}){!offset && " · ZIP"}
        </Button>
      </div>
      {busy && <div role="status" className="mb-4 flex items-center gap-3 rounded-lg border bg-card p-3 text-sm">
        <span>{progress} of {count} · Keep this page open</span>
        <progress className="min-w-0 flex-1" value={progress} max={count} />
        <Button size="sm" variant="outline" onClick={() => cancel.current?.abort()}>Cancel</Button>
      </div>}
      {notice && <p role="status" className="mb-4 text-sm">{notice}</p>}
      <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3 rounded-xl border bg-card p-4 text-xs font-medium sm:grid-cols-3 xl:grid-cols-5">
        <div className="col-span-2 min-w-0 xl:col-span-3">
          <label>Search line items
            <input type="search" className={control} value={filters.lineItem}
              onFocus={()=>setShowItems(true)} onClick={()=>setShowItems(true)}
              onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();setShowItems(false);}}}
              placeholder="e.g. stop and waste" onChange={e=>{setShowItems(true);changeFilters({lineItem:e.target.value});}} />
          </label>
          {showItems && <div className="mt-2 rounded-md border bg-background">
            <div className="flex items-center justify-between gap-2 border-b px-3 py-1">
              <span>{filters.checkedItems.length ? "Showing visits with any checked item" : "Check one or more items to narrow results"}</span>
              <Button size="sm" variant="outline" onClick={()=>{
                if(filters.checkedItems.length) setFilters({...filters,lineItem:""});
                setShowItems(false);
              }}>Done</Button>
            </div>
            <div className="max-h-48 overflow-y-auto p-1">
              {!results.length && <p className="p-2">No matching line items.</p>}
              {results.map(label=><label key={label} className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-muted">
                <input type="checkbox" className="size-4 shrink-0" checked={filters.checkedItems.includes(label)} onChange={()=>toggleItem(label)} />
                <span className="break-words">{label}</span>
              </label>)}
            </div>
          </div>}
        </div>
        <label className="min-w-0">Job type
          <select className={control} value={filters.jobType} onChange={e=>changeFilters({jobType:e.target.value})}>
            <option value="">All job types</option>
            {jobTypes.map(type=><option key={type}>{type}</option>)}
          </select>
        </label>
        <label className="min-w-0">City
          <select className={control} value={filters.city} onChange={e=>changeFilters({city:e.target.value})}>
            <option value="">All cities</option>
            {cities.map(([id,name])=><option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="min-w-0">Technician
          <select className={control} value={filters.technician} onChange={e=>changeFilters({technician:e.target.value})}>
            <option value="">All technicians</option>
            {technicians.map(([id,name])=><option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="min-w-0">Customer
          <select className={control} value={filters.customer} onChange={e=>changeFilters({customer:e.target.value})}>
            <option value="">All customers</option>
            {customers.map(([id,name])=><option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="min-w-0">From
          <input type="date" className={control} value={filters.from} max={filters.to} onChange={e=>changeFilters({from:e.target.value})} />
        </label>
        <label className="min-w-0">Through
          <input type="date" className={control} value={filters.to} min={filters.from} onChange={e=>changeFilters({to:e.target.value})} />
        </label>
        <Button className="self-end" variant="ghost" onClick={()=>{setShowItems(false);changeFilters(empty);}}><RotateCcw /> Reset</Button>
        {filters.checkedItems.length>0 && <div className="col-span-full flex flex-wrap gap-2">
          {filters.checkedItems.map(label=><button type="button" className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-2 text-left"
            key={label} onClick={()=>toggleItem(label)} aria-label={"Remove filter "+label}>{label}<X className="size-3 shrink-0" /></button>)}
          <button type="button" className="underline" onClick={()=>changeFilters({checkedItems:[],lineItem:""})}>Clear items</button>
        </div>}
      </fieldset>
      <div ref={top} className="my-4 flex flex-wrap items-center gap-3 text-sm">
        <strong>{files.length.toLocaleString()} attachments</strong>
        {files.length > 0 && <label className="flex items-center gap-2">
          <input type="checkbox" checked={pageSelected} disabled={busy} onChange={e=>toggle(visible,e.target.checked)} /> Select page
        </label>}
        {selected.size > 0 && <button disabled={busy} className="underline" onClick={()=>changeSelection(new Set())}>Clear selection ({selected.size})</button>}
        {files.length > perPage && <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Previous page" disabled={!page} onClick={()=>paginate(page-1)}><ChevronLeft /></Button>
          {page+1} / {Math.ceil(files.length/perPage)}
          <Button variant="outline" size="icon" aria-label="Next page" disabled={(page+1)*perPage>=files.length} onClick={()=>paginate(page+1)}><ChevronRight /></Button>
        </div>}
      </div>
      {!files.length && <p className="py-16 text-center text-sm text-muted-foreground">
        {filters.to && filters.from > filters.to ? "Choose an end date on or after the start date." :
          visits.length ? "No attachments match these filters." : "No visit attachments yet."}
      </p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        {visible.map(file => {
          const v = file.visit;
          return (
            <article key={file.id} className={"relative min-w-0 overflow-hidden rounded-xl border bg-card " + (selected.has(file.id) ? "ring-2 ring-primary" : "")}>
              <button type="button" className="group block aspect-square w-full overflow-hidden bg-muted focus-visible:outline-offset-[-4px]"
                aria-label={"Preview " + file.fileName} title={file.fileName} onClick={()=>setPreview(file.id)}>
                <Tile file={file} />
              </button>
              <label className="absolute left-1 top-1 grid size-10 cursor-pointer place-items-center">
                <input type="checkbox" className="size-5 cursor-pointer rounded shadow" disabled={busy}
                  checked={selected.has(file.id)} aria-label={"Select " + file.fileName} onChange={e=>toggle([file],e.target.checked)} />
              </label>
              <div className="space-y-1 p-3 text-xs text-muted-foreground">
                <Link prefetch={false} className="block truncate text-sm font-medium text-foreground hover:underline"
                  href={"/visits/" + encodeURIComponent(v.id)} title={v.title}>{v.customer?.name || v.title}</Link>
                <p className="truncate">{v.city || "No city"} · {v.date}</p>
                <p className="truncate">{v.technicians.map(t=>t.name).join(", ") || "Unassigned"}</p>
              </div>
            </article>
          );
        })}
      </div>
      {index >= 0 && <AttachmentViewer file={files[index]} files={files} index={index} onSelect={setPreview} onClose={()=>setPreview(null)}
        downloadName={photoName(files[index]) ?? undefined} />}
    </ContentArea>
  );
}
