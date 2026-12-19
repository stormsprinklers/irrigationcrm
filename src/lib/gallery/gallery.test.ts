import test from "node:test";
import assert from "node:assert/strict";
import { BlobReader, ZipReader, TextWriter } from "@zip.js/zip.js";
import { archiveNames, galleryFiles, photoName, type GalleryVisit } from "./data";
import { exportGallery } from "./export";

const visit: GalleryVisit = {
  id:"v", title:"../Visit #24", city:"Orem", date:"2026-10-01",
  jobType:"Service",storm:true,lineItems:["Stop & Waste Valve Repair 1","Leak Fix 1"],
  customer:{id:"c",name:"Customer"}, technicians:[{id:"a",name:"A"},{id:"b",name:"B"}],
  attachments:Array.from({length:52}, (_,i)=>({id:String(i),fileName:"../same.jpg",mimeType:"image/jpeg"})),
};
const filters = {city:"orem",customer:"c",technician:"b",from:visit.date,to:visit.date,jobType:"",lineItem:"",checkedItems:[] as string[]};
const matches = galleryFiles([visit,{...visit,city:"Provo"},{...visit,customer:null},
  {...visit,technicians:[]},{...visit,date:"2026-09-30"},{...visit,date:"2026-10-02"}],filters);

test("filters combine, include additional staff and both date boundaries",()=>{
  assert.equal(matches.length,52);
  assert.ok(matches.every(f=>f.visit===visit));
});

test("search matches punctuation, exact checkboxes combine with job type and city",()=>{
  const other = {...visit, jobType:"Installation",lineItems:["Stop and Waste Valve Repair 2"]};
  const rows = [visit,other,{...visit,city:"Provo"}];
  assert.equal(galleryFiles(rows,{...filters,lineItem:"stop-and-waste"}).length,104);
  assert.equal(galleryFiles(rows,{...filters,lineItem:"stop and waste replacement"}).length,0);
  const checkedItems = [...visit.lineItems,...other.lineItems];
  assert.equal(galleryFiles(rows,{...filters,checkedItems,lineItem:"unrelated"}).length,104);
  assert.equal(galleryFiles(rows,{...filters,checkedItems,jobType:"Service"}).length,52);
  assert.equal(galleryFiles(rows,{...filters,checkedItems:[other.lineItems[0]]})[0].visit,other);
});
test("photo names use the visit date and city and leave documents alone",()=>{
  assert.equal(photoName(matches[0]),"Storm_2026-10-01_Orem.jpg");
  assert.equal(photoName({...matches[0],visit:{...visit,city:"Salt Lake City"}}),"Storm_2026-10-01_Salt_Lake_City.jpg");
  assert.equal(photoName({...matches[0],mimeType:"application/pdf",fileName:"doc.pdf"}),null);
  assert.equal(photoName({...matches[0],visit:{...visit,storm:false}}),null);
  assert.equal(new Set(archiveNames(matches)).size,52);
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
  assert(entries[0].filename.endsWith("/Storm_2026-10-01_Orem.jpg"));
  assert(entries[1].filename.endsWith("/Storm_2026-10-01_Orem_02.jpg"));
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
