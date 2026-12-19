import { archiveNames, type GalleryFile } from "./data";

type PickerWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
};

async function readOriginal(file: GalleryFile, signal: AbortSignal) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(file.blobUrl, { signal });
      if (response.ok && response.headers.get("X-Gallery-File") === "1") {
        const data = await response.blob();
        if (data.size && data.size === Number(response.headers.get("X-Gallery-Bytes"))) return data;
      }
      if ([401, 403, 404].includes(response.status)) break;
    } catch {
      signal.throwIfAborted();
    }
    await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
  }
  throw new Error("Could not download " + file.fileName + ". Check your connection and sign-in, then retry.");
}

// Desktop browsers can write a single ZIP64 archive directly to disk. On other
// browsers, bound memory and let the user initiate each additional part.
export async function exportGallery(files: GalleryFile[], start: number, signal: AbortSignal,
  progress: (completed: number) => void) {
  const name = "Radar-gallery-" + String(start + 1).padStart(5, "0") + ".zip";
  const handle = await (window as PickerWindow).showSaveFilePicker?.({ suggestedName: name });
  const names = archiveNames(files);
  const { ZipWriter, BlobWriter, BlobReader } = await import("@zip.js/zip.js");
  signal.throwIfAborted();
  const disk = await handle?.createWritable();
  const zip = new ZipWriter<Blob>(disk ?? new BlobWriter("application/zip"), {
    level: 0, useWebWorkers: false, zip64: !!disk, preventClose: !!disk,
  });
  let next = start;
  let size = 0;
  try {
    while (next < files.length && (disk || size < 96 * 1024 * 1024)) {
      const batch = files.slice(next, next + (disk ? 3 : 1));
      const blobs = await Promise.all(batch.map(file => readOriginal(file, signal)));
      for (const blob of blobs) {
        signal.throwIfAborted();
        await zip.add(names[next], new BlobReader(blob), { signal });
        size += blob.size;
        progress(++next);
      }
    }
    const data = await zip.close();
    signal.throwIfAborted();
    if (disk) {
      await disk.close();
    } else {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(data);
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
    return next;
  } catch (error) {
    await disk?.abort().catch(() => {});
    throw error;
  }
}
