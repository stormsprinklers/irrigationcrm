// Run from the CRM root with node --import tsx scripts/test-installation.cjs.
// Exercise both Radar handlers with synthetic records. No network or database.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require("node:crypto");
const {test}=require('node:test');
const auth={companyId:"demo",role:"TECH",id:"u",sessionId:"s"};
const estimate={id:"e",status:"DRAFT",companyId:"demo",customer:{companyId:"demo",name:"Example"},
  customerId:"c",visitId:"v",visit:{companyId:"demo",address:"Synthetic Street",customerId:"c"}};
const file=fs.readFileSync("assets/installation/15-questions.pdf");
const hash=createHash("sha256").update(file).digest("hex");
const attachments=[],lines=[{id:"manual",total:10}],book=[];
let grant,expired=false,allowed=true,total,savedRules,privateBudget;
function stub(name,exports){
  const id=require.resolve(name);
  require.cache[id]={loaded:true,id,filename:id,exports};
}
const db={
  crewMember:{findMany:async()=>[]},crew:{findMany:async()=>[]},
  user:{findFirst:async()=>auth},mobileSession:{findFirst:async()=>expired?null:auth},
  estimateOption:{findFirst:async()=>({id:"a",estimate}),findUniqueOrThrow:async()=>({lineItems:lines,discounts:[{type:"FIXED",amount:4}]}),update:async()=>{}},
  estimate:{findUniqueOrThrow:async()=>({selectedOptionId:"a"}),update:async args=>{total=args.data.total;}},
  visit:{findFirst:async()=>allowed?estimate.visit:null},
  estimateAttachment:{findFirst:async()=>attachments.find(a=>a.id.startsWith("install_plan_")),
    findMany:async()=>[...attachments],upsert:async({create})=>{
      const i=attachments.findIndex(a=>a.id===create.id);
      attachments[i<0?attachments.length:i]={...create,createdAt:new Date()};
    }},
  priceBookCategory:{upsert:async()=>({id:"cat"})},priceBookItem:{upsert:async({create})=>book.push(create)},
  estimateLineItem:{deleteMany:async({where})=>{
    assert.equal(where.optionId,"a");assert.equal(where.estimateId,"e");
    for(let i=lines.length-1;i>=0;--i) if(lines[i].id.startsWith(where.id.startsWith))lines.splice(i,1);
  },aggregate:async()=>({_max:{sortOrder:1}}),create:async({data})=>lines.push(data)},
  $transaction:async fn=>Array.isArray(fn)?Promise.all(fn):fn(db),
  $queryRaw:async(parts,...params)=>{
    const sql=parts.join("?");
    if(sql.includes("FROM radar_installation_pricing")){
      assert.equal(params[0],"demo");
      return savedRules?[{site_rules:savedRules}]:[];
    }
    if(sql.includes("radar_installation_insurance"))return [{guide_hash:hash,current:true,blob_url:"private"}];
    if(sql.includes("SELECT * FROM radar_installation"))return grant?.digest===params[0]&&grant.phase===params[1]?[grant]:[];
    return [];
  },
  $executeRaw:async(parts,...args)=>{
    const sql=parts.join("?");
    if(sql.includes("INSERT INTO radar_installation_pricing")){
      assert.equal(args[0],"demo");savedRules=JSON.parse(args[1]);return 1;
    }
    if(sql.includes("INSERT INTO radar_installation_budget")){
      privateBudget=JSON.parse(args[3]);return 1;
    }
    if(sql.includes("INSERT INTO radar_installation")){
      const [digest,company_id,user_id,session_id,estimate_id,option_id,target_hash]=args;
      grant={phase:"launch",digest,company_id,user_id,session_id,estimate_id,option_id,target_hash};
    }else if(sql.includes("SET digest=")){
      if(grant.phase!=="launch")return 0;
      grant.digest=args[0];grant.phase="editing";
    }else if(sql.includes("phase='complete'")){
      if(grant.phase!=="editing")return 0;
      grant.phase="complete";
    }
    return 1;
  }
};
stub("../src/lib/prisma.ts",{prisma:db});
stub("../src/lib/api-auth.ts",{requireSessionUser:async()=>auth});
stub("../src/lib/blob/storage.ts",{uploadPrivateBlob:async url=>({url})});
stub("@vercel/blob",{get:async()=>({statusCode:200,stream:new Response(file).body}),del:async()=>{}});
Object.assign(process.env,{INSTALL_BRIDGE_KEY:"test".repeat(10),INSTALL_COMPANY_ID:"demo",INSTALL_DESIGNER_ORIGIN:"https://designer.example",BLOB_READ_WRITE_TOKEN:"stub"});
const launch=require("../src/app/api/estimates/installation/route.ts").POST;
const bridge=require("../src/app/api/integrations/sprinkler/route.ts").POST;
const request=()=>launch(new Request("https://crm.example",{method:"POST",body:JSON.stringify({estimateId:"e",optionId:"a"})}));
const call=(action,token,body,secret=process.env.INSTALL_BRIDGE_KEY)=>bridge(new Request("https://crm.example",{method:"POST",body,
  headers:{authorization:"Bearer "+secret,"x-install-token":token,"x-install-action":action}}));
test("draft handoff, revocation, replay prevention, option replacement and document attachment",async()=>{
  allowed=false;
  assert.equal((await request()).status,403);
  allowed=true;
  for(let n=1;n<=2;n++){
    const res=await request();assert.equal(res.status,200);
    const link=await res.json();
    assert.equal(link.url,"https://designer.example/api/radar/open");
    assert.deepEqual(Object.keys(link).sort(),["ticket","url"]);
    assert.equal((await call("exchange",link.ticket,undefined,"wrong")).status,403);
    const {token}=await (await call("exchange",link.ticket)).json();assert.ok(token);
    assert.equal((await call("exchange",link.ticket)).status,403);
    expired=true;assert.equal((await call("context",token)).status,403);expired=false;
    assert.equal((await (await call("context",token)).json()).address,"Synthetic Street");
    const form=new FormData();
    form.set("internal",JSON.stringify({tasks:[{id:"estimate",seconds:3600},{id:"walkthrough",seconds:7200}],parts:[{name:"test",unit:"count",unitCost:5,quantity:2}],rateCents:3000}));
    form.set("payload",JSON.stringify({zones:6,total:10000*n,services:[{code:"system",cents:10000*n}]}));
    form.set("plan",new Blob([process.argv[2]?fs.readFileSync(process.argv[2]):file],{type:"application/pdf"}),"design.pdf");
    estimate.status="SENT";assert.equal((await call("import",token,form)).status,403);estimate.status="DRAFT";
    estimate.visit.address="Changed";assert.equal((await call("import",token,form)).status,403);estimate.visit.address="Synthetic Street";
    assert.equal((await call("import",token,form)).status,200);
    assert.equal((await call("import",token,form)).status,403);
    assert.equal(attachments.length,3);assert.equal(lines.length,2);
    assert.equal(lines[1].name,"6 Zone Irrigation System");assert.equal(book[0].sku,"INST-SYSTEM");
    assert.equal(total,100*n+6);
  }
});

test("administrator changes installation rates without replacing insurance, stale or unbudgeted services cannot import",async()=>{
  const {GET,POST}=require("../src/app/api/settings/installation/route.ts");
  const {defaultSiteRules,priceSite,siteSeconds}=require("../src/lib/installation/sitePricing.ts");
  const rules={...defaultSiteRules,sod:{...defaultSiteRules.sod,price:1.6,minimum:2400}};
  const url="https://crm.example/api/settings/installation";
  const save=body=>POST(new Request(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}));
  assert.equal((await save(rules)).status,403);
  auth.role="ADMIN";
  try {
    assert.equal((await save({...rules,soil:{...rules.soil,minimum:-1}})).status,422);
    assert.equal((await save(rules)).status,200);
    assert.deepEqual((await (await GET(new Request(url))).json()).siteRules,rules);
  } finally {auth.role="TECH";}
  const link=await (await request()).json();
  const {token}=await (await call("exchange",link.ticket)).json();
  assert.deepEqual((await (await call("context",token)).json()).siteRules,rules);
  const form=new FormData();
  form.set("plan",new Blob([file],{type:"application/pdf"}),"design.pdf");
  const rows=priceSite(["grade","soil","sod"].map(id=>({id,sqft:1000})),rules);
  const tasks=[{id:"estimate",seconds:3600},{id:"walkthrough",seconds:7200}];
  const budget={tasks,parts:[{name:"pipe",unit:"ft",unitCost:1,quantity:100}],rateCents:3000};
  const services=[{code:"system",cents:200000},...rows.map(({id,cents})=>({code:id,cents}))];
  const setPrices=()=>form.set("payload",JSON.stringify({zones:3,services,total:services.reduce((a,b)=>a+b.cents,0)}));
  setPrices();
  form.set("internal",JSON.stringify(budget));
  assert.equal((await call("import",token,form)).status,412);
  tasks.push(...rows.map(({id,site})=>({id,site,seconds:siteSeconds(site,3000)})));
  form.set("internal",JSON.stringify(budget));
  services.at(-1).cents=200000;setPrices();
  assert.equal((await call("import",token,form)).status,412);
  services.at(-1).cents=240000;setPrices();
  assert.equal((await call("import",token,form)).status,200);
  assert.equal(privateBudget.tasks.find(t=>t.id==="grade").site.equipment,1.029);
  assert.equal(privateBudget.tasks.find(t=>t.id==="soil").seconds,25200);
  assert.deepEqual(lines.slice(1).map(l=>l.total),[2000,2250,2000,2400]);
  assert.doesNotMatch(JSON.stringify(lines),/unitCost|materials|labor|equipmentCents|hours|1\.029|0\.288|0\.473|margin/i);
});

test("a signed web launch follows its login through revocation and rejects other accounts",async()=>{
  const {encode}=require("next-auth/jwt");
  const {launchSession}=require("../src/lib/installation/session.ts");
  const {revokeInstallationLeases}=require("../src/lib/installation/revocation.ts");
  process.env.AUTH_SECRET=require("node:crypto").randomBytes(32).toString("hex");
  const salt="__Secure-authjs.session-token";
  const token=await encode({salt,secret:process.env.AUTH_SECRET,token:{id:"u",role:"TECH",companyId:"demo",installationLogin:"login-1"}});
  const req=new Request("https://crm.example/api/estimates/installation",{headers:{cookie:salt+"="+token}});
  const user={...auth,sessionId:undefined};
  db.mobileSession.create=async({data})=>{assert.equal(data.userId,user.id);assert.equal(data.companyId,user.companyId);return data;};
  const id=await launchSession(req,user);
  assert.ok(id.startsWith("install:login-1:"));
  await assert.rejects(launchSession(req,{...user,companyId:"other"}));
  await assert.rejects(launchSession(new Request(req.url),user));
  let prefix;
  db.mobileSession.updateMany=async({where,data})=>{prefix=where.id.startsWith;assert.ok(data.revokedAt instanceof Date);};
  await revokeInstallationLeases("login-1");
  assert.ok(id.startsWith(prefix));
  assert.ok(!"install:login-10:test".startsWith(prefix));
});
test("installation mobile access survives a refresh and ends on logout",async()=>{
  const {issueMobileSession,rotateMobileSession,revokeMobileSession}=require("../src/lib/mobile-auth/session.ts");
  const {verifyMobileAccessToken}=require("../src/lib/mobile-auth/tokens.ts");
  process.env.MOBILE_JWT_SECRET=require("node:crypto").randomBytes(32).toString("hex");
  let row;
  db.mobileSession.create=async({data})=>row={...data,id:"phone-1",user:{...auth,status:"ACTIVE"}};
  db.mobileSession.findFirst=async({where})=>!row.revokedAt&&where.refreshTokenHash===row.refreshTokenHash?row:null;
  db.mobileSession.updateMany=async({where,data})=>{
    if(row.revokedAt||where.refreshTokenHash!==row.refreshTokenHash)return {count:0};
    Object.assign(row,data);return {count:1};
  };
  const original=await issueMobileSession({userId:"u",role:"TECH",companyId:"demo"});
  assert.equal((await verifyMobileAccessToken(original.accessToken)).sid,"phone-1");
  const refreshed=await rotateMobileSession(original.refreshToken);
  assert.equal((await verifyMobileAccessToken(refreshed.accessToken)).sid,"phone-1");
  assert.ok((await rotateMobileSession(original.refreshToken)).error);
  await revokeMobileSession(refreshed.refreshToken);
  assert.ok(row.revokedAt);
  assert.ok((await rotateMobileSession(refreshed.refreshToken)).error);
});
