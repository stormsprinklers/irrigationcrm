// Isolated test. No application database, Twilio, customer, or notification clients.
const assert=require("node:assert/strict"), fs=require("node:fs");
const {PGlite}=require("@electric-sql/pglite");
const {NextRequest}=require("next/server");
function stub(path,exports){
 const id=require.resolve("../src/lib/"+path);
 require.cache[id]={id,filename:id,loaded:true,exports};
}
async function run(){
 const db=new PGlite();
 await db.waitReady;
 try{
  const calls=[],notifications=[],customers=[],visits=[],events=[],fees=[];
  global.fetch=async()=>{calls.push("network");throw Error("disabled")};
  await db.exec(fs.readFileSync("prisma/patches/storm_web_booking.sql","utf8"));
  const query=async(strings,...args)=>{
    const q=strings.reduce((out,s,i)=>out+(i?"$"+i:"")+s,"");
    if(q.includes("pg_advisory"))return {rows:[]};
    return db.query(q,args);
  };
  const companyId="seed-company",line="+18012345678";
  let stopped=false,blocked=false,wrongCompany=false;
  const p={
    $executeRaw:async(...args)=>(await query(...args)).affectedRows,
    $queryRaw:async(...args)=>(await query(...args)).rows,
    $transaction:fn=>fn(p),company:{findUniqueOrThrow:async()=>({name:"Storm Sprinklers",twilioPhone:line})},
    visit:{findMany:async()=>[],findFirst:async()=>blocked?{}:null,create:async({data})=>{
      const visit={id:"visit-"+visits.length,...data};visits.push(visit);return visit}},
    customer:{findMany:async({where})=>customers.filter(c=>where.OR[0].phone.in.includes(c.phone)),
      create:async({data})=>{const c={id:"customer-"+customers.length,...data};customers.push(c);return c}},
    blockedContact:{findFirst:async()=>null},marketingSmsSuppression:{findFirst:async()=>stopped?{}:null},
    appointmentHold:{findFirst:async()=>null},timeOffRequest:{findFirst:async()=>null},
    customerProperty:{findFirst:async()=>null,create:async()=>({id:"property"})},
    user:{findFirstOrThrow:async()=>({id:"test"})},visitNote:{create:async()=>{}},
    visitLineItem:{create:async({data})=>fees.push(data)},marketingEvent:{create:async({data})=>events.push(data)}
  };
  stub("prisma.ts",{prisma:p});
  stub("integrations/auth.ts",{authenticateIntegration:async()=>({companyId:wrongCompany?"other":companyId}),isIntegrationContext:()=>true});
  stub("service-areas.ts",{resolveServiceAreaByZip:async(_,zip)=>({slug:{"84057":"utah-county","84101":"salt-lake-county","84041":"davis-county","84401":"weber-county"}[zip],id:zip})});
  const staff=[{id:"cmqoqzbt1004wecxixefn3wpm",name:"Hudsen"},{id:"cmqoqzbq6004secxidwvi8941",name:"Calvin"}];
  const slot={startAt:"2027-01-04T15:00:00.000Z",endAt:"2027-01-04T18:00:00.000Z"};
  stub("booking/staff-availability.ts",{getStaffOnlineBookingSlots:async()=>[slot],listBookableStaff:async()=>staff,loadOnlineBookingCompany:async()=>({name:"Storm Sprinklers",timezone:"America/Denver"})});
  stub("notifications/visit-events.ts",{onVisitTimeChanged:async e=>notifications.push(e)});
  stub("attribution/index.ts",{recordTouchEvent:async()=>{},parseAttributionFromMetadata:()=>({})});
  const {GET,POST}=require("../src/app/api/integrations/website/storm/route.ts");
  const {receiveBookingText}=require("../src/lib/booking/storm-text.ts");
  const {SMS}=require("../src/lib/booking/storm.ts");
  const post=async data=>POST(new NextRequest("https://test.invalid",{method:"POST",body:JSON.stringify(data)}));
  const offer=async zip=>GET(new NextRequest("https://test.invalid?zip="+zip));
  wrongCompany=true;assert.equal((await offer("84057")).status,403);wrongCompany=false;
  for(const zip of ["84057","84101","84041","84401"]){
    const o=await (await offer(zip)).json();
    assert.equal(o.employeeId,staff[["84057","84101"].includes(zip)?0:1].id);
    for(const category of ["repair","seasonal","installation"]){
      const b={...slot,zip,category,employeeId:o.employeeId,requestKey:"unique-website-"+zip+category,method:"website",sms:true,approved:true,at:new Date().toISOString(),evidence:"consent-"+zip+category,disclosure:SMS,
        phone:"8012345679",name:"Jane Example",email:"jane@example.invalid",city:"Sample",address:"100 Fake St",notes:"broken line"};
      for(const bad of [{sms:false},{sms:"true"},{approved:false},{disclosure:"wrong"}])assert.equal((await post({...b,...bad})).status,400);
      stopped=true;assert.equal((await post(b)).status,403);stopped=false;
      blocked=true;assert.equal((await post(b)).status,409);blocked=false;
      assert.equal((await post({...b,employeeId:"incorrect"})).status,409);
      assert.equal((await post(b)).status,200);assert.equal((await post(b)).status,200);
      assert.equal(visits.at(-1).assignedUserId,o.employeeId);
    }
  }
  assert.equal(visits.length,12);assert.equal(customers.length,1);
  assert(customers[0].marketingSmsOptOut);assert.equal(fees.length,4);assert.equal(fees[0].total,39.99);
  const requestKey="agent-receipt-00001";
  const body={...slot,category:"repair",zip:"84401",employeeId:staff[1].id,requestKey,method:"request-text",agent:"dot",
    phone:"8012345680",name:"John Example",email:"john@example.invalid",city:"Ogden",address:"200 Example Street",notes:"offline test"};
  const r=await post(body),result=await r.json();assert.equal(r.status,200,JSON.stringify(result));
  assert.equal(visits.length,12);
  const receive=(from,to)=>receiveBookingText(companyId,from,to,result.message,"simulated-SID");
  assert(await receive("8012345681",line));assert(await receive(body.phone,"8012345681"));
  assert.equal(visits.length,12);assert.equal(await receive(body.phone,line),"");
  assert(await receive(body.phone,line));assert.equal(visits.length,13);
  const audit=(await db.query("select * from storm_web_booking where request_key=$1",[requestKey])).rows[0];
  assert.equal(audit.consent_text,SMS);assert(!audit.pending);assert.equal(audit.evidence,"simulated-SID");
  assert.equal(events.at(-1).metadata.agentSource,"dot");assert.equal(events.at(-1).metadata.visitId,visits.at(-1).id);
  assert.equal(notifications.length,13);assert.deepEqual(calls,[]);
  console.log("PASS Radar simulated 12 routed visits, one inbound SMS, wrong sender/destination, suppression, conflicts, replay, fee, consent receipts and events. Zero network calls.");
 }finally{await db.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
