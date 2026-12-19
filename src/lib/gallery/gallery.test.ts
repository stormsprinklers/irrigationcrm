import test from "node:test";
import assert from "node:assert/strict";
import { BlobReader, ZipReader, TextWriter } from "@zip.js/zip.js";
import { galleryFiles, type GalleryVisit } from "./data";
import { exportGallery } from "./export";

const visit: GalleryVisit = {
  id:"v", title:"../Visit #24", city:"Orem", date:"2026-10-01",
  customer:{id:"c",name:"Customer"}, technicians:[{id:"a",name:"A"},{id:"b",name:"B"}],
  attachments:Array.from({length:52}, (_,i)=>({id:String(i),fileName:"../same.jpg",mimeType:"image/jpeg"})),
};
const filters = {city:"orem",customer:"c",technician:"b",from:visit.date,to:visit.date};
const matches = galleryFiles([visit,{...visit,city:"Provo"},{...visit,customer:null},
  {...visit,technicians:[]},{...visit,date:"2026-09-30"},{...visit,date:"2026-10-02"}],filters);

test("filters combine, include additional staff and both date boundaries",()=>{
  assert.equal(matches.length,52);
  assert.ok(matches.every(f=>f.visit===visit));
});

test("ZIP64 includes every page and keeps original bytes with repeated filenames", async t=>{
  const parts: Uint8Array[]=[];
  const output=new WritableStream({write(chunk){parts.push(chunk.slice())}});
  Object.defineProperty(globalThis,"window",{configurable:true,value:{
    showSaveFilePicker:async()=>({createWritable:async()=>output}),
  }});
  t.after(()=>Reflect.deleteProperty(globalThis,"window"));
  t.mock.method(globalThis,"fetch", async (url:string)=>new Response(url,{headers:{"X-Gallery-File":"1","X-Gallery-Bytes":String(url.length)}}));
  const n=await exportGallery(matches,0,new AbortController().signal,()=>{});
  assert.equal(n,52);
  const zip=new ZipReader(new BlobReader(new Blob(parts as BlobPart[])),{useWebWorkers:false});
  const entries=await zip.getEntries();
  assert.equal(entries.length,52);
  for(const [i,e] of entries.entries()){
    assert(!e.filename.split("/").includes(".."));
    assert(!e.directory);
    assert.equal(await e.getData(new TextWriter()),matches[i].blobUrl);
  }
  await zip.close();
});

test("denied originals abort the ZIP instead of including an error page",async t=>{
  let aborted=false;
  const output=new WritableStream({abort(){aborted=true}});
  Object.defineProperty(globalThis,"window",{configurable:true,value:{
    showSaveFilePicker:async()=>({createWritable:async()=>output}),
  }});
  t.after(()=>Reflect.deleteProperty(globalThis,"window"));
  t.mock.method(globalThis,"fetch",async()=>new Response("Forbidden",{status:403}));
  await assert.rejects(exportGallery(matches,0,new AbortController().signal,()=>{}),/Could not download/);
  assert(aborted);
});
