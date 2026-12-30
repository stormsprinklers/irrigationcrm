import {test} from "node:test";
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {packageSchema,isDesignSheet,canImport} from "./contract";
import catalog from "./installation-services.json";

test("installation contract accepts only balanced known services and no staff or customer data",()=>{
  const packet={zones:5,total:300,services:[{code:"system",cents:200},{code:"eight",cents:100}]};
  assert.ok(packageSchema.safeParse(packet).success);
  for(const patch of [{total:99},{address:"private"},{customerId:"1"},{unitCost:2},{optionId:"2"},
    {services:[{code:"system",cents:300,margin:10}]},{services:[{code:"toString",cents:300}]},
    ...["system","unknown","sixteen"].map(code=>({services:[...packet.services,{code,cents:1}],total:301}))]){
    assert.ok(!packageSchema.safeParse({...packet,...patch}).success);
  }
  for(const [,,file] of Object.values(catalog)) assert.ok(existsSync("public/installation/"+file+".avif"));
  assert.match(catalog.filter[1],/50-mesh/);
});
test("sent, signed, approved, and declined drafts stay locked",()=>{
  const draft={status:"DRAFT",sentAt:null,approvedAt:null,signedAt:null,signatureBlobUrl:null};
  const opt={declinedAt:null};
  assert.ok(canImport(draft,opt));
  for(const key of Object.keys(draft)) assert.ok(!canImport({...draft,[key]:"x"},opt));
  assert.ok(!canImport(draft,{declinedAt:new Date()}));
});
test("reject extra sheets or active content",()=>{
  const doc=(s:string)=>Buffer.from("%PDF-1.4\n/Type /Pages\n/Type /Page\n"+s+"\n%%EOF");
  assert.ok(isDesignSheet(doc("/OpenAction [3 0 R /FitH null]")));
  assert.ok(!isDesignSheet(doc("/OpenAction 4 0 R")));
  for(const s of ["/Type /Page","/JS","/EmbeddedFile","/Launch"]) assert.ok(!isDesignSheet(doc(s)));
});
