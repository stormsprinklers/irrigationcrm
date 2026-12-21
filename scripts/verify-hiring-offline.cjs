// Run with node --import tsx scripts/verify-hiring-offline.cjs from the CRM root.
// Synthetic records only. Stub all providers and storage before importing any route.
const assert=require('node:assert/strict'),sharp=require('sharp'),{NextRequest}=require('next/server');
const mock=(path,exports)=>{const id=require.resolve(path);require.cache[id]={id,filename:id,loaded:true,exports}};
global.fetch=async()=>{throw Error("NETWORK BLOCKED")};
process.env.HIRING_ENCRYPTION_SECRET=require('crypto').randomBytes(32).toString('hex');
let user={id:'manager',role:'MANAGER',companyId:'c'},app,doc,employee,alert,claimed={},messages=[],events=[],now=new Date(),book;
const db={$transaction:async fn=>fn(db),jobApplicant:{findFirst:async()=>app,create:async({data})=>app={...data,id:'a',createdAt:now,updatedAt:now},update:async({data})=>Object.assign(app,data)},
hiringRoleAssignment:{findFirst:async()=>user.id==='manager',findUnique:async()=>({hiringManagerUserId:'manager',hiringManager:{id:'manager',companyId:'c',status:'ACTIVE'}})},
user:{findFirst:async()=>employee,create:async({data})=>employee={...data,id:'new'}},blockedContact:{findFirst:async()=>null},customer:{findFirst:async()=>null},
hiringManagerAvailability:{findUnique:async()=>({leadTimeHours:2})},
hiringScreenBooking:{findMany:async({where})=>book&&where.startAt?.lte>=book.startAt?[book]:[]},
$queryRaw:async([q])=>q.includes('hiring_documents')?[{encrypted_photo:doc}]:q.includes('preferences')?[{sms_enabled:true}]:[{applicant_consent:true,...claimed}],
$executeRaw:async([q],a,b)=>{if(q.includes('INSERT INTO hiring_documents'))doc=b;if(q.includes('WHERE applicant_id'))doc=null;if(q.includes('UPDATE hiring_reminders')){const k=q.includes('manager_claimed')?'manager_claimed':'applicant_claimed';if(claimed[k])return 0;claimed[k]=now}return 1}};
mock('@/lib/prisma',{prisma:db});mock('@/lib/api-auth',{requireSessionUser:async()=>user,notFoundResponse:()=>new Response(null,{status:404}),forbiddenResponse:()=>new Response(null,{status:403})});
mock('@/lib/security/trusted-request',{authorizeCronRequest:()=>null});
mock('@/lib/inbox/twilio',{sendSms:async v=>messages.push(v)});
mock('@/lib/voice/company-phone',{getCompanyCallerId:async()=>'+18015550100'});
mock('@/lib/notifications/in-app',{notifyStaffInApp:async v=>alert=v});
mock('@/lib/inbox/email-branding',{sendCompanyEmail:async()=>{throw Error('unexpected email')}});
mock('@/lib/hiring/score',{scoreApplicantAnswers:async()=>({total:3}),scoreBreakdownFromMetadata:()=>null});
mock('@/lib/integrations/auth',{authenticateIntegration:async()=>({companyId:'c'}),isIntegrationContext:()=>true});
mock('@/lib/integrations/audit',{logIntegrationAudit:async v=>events.push(v)});
(async()=>{
const input={name:'Mock Applicant',email:'mock@example.invalid',phone:'8015550101',jobSlug:'irrigation-install-crew-member',externalId:'e',hardWorkMeaning:'a',personalGoals:'b',inconvenientServiceExample:'c',integrityMeaning:'d',screening:{english:'no',driver:'yes',drug:'yes',background:'yes'},metadata:{attribution:{source:'mock'}},licenseJpeg:(await sharp({create:{width:500,height:400,channels:3,background:'green'}}).jpeg().toBuffer()).toString('base64')};
const submit=x=>require('../src/app/api/integrations/website/careers/screened/route.ts').POST(new NextRequest('https://example.invalid/api/integrations/website/careers/screened',{method:'POST',body:JSON.stringify(x)}));
assert.equal((await submit({...input,jobSlug:'residential-irrigation-repair-technician-(slc)'})).status,400);
assert.equal((await submit({...input,licenseJpeg:'invalid'})).status,400);
const res=await submit(input);assert.equal(res.status,201,JSON.stringify(await res.json()));assert.equal(app.stage,'MAYBE');assert.deepEqual(alert.userIds,['manager']);assert.ok(doc&&!doc.startsWith('/9j/'));assert.equal(app.metadata.attribution.source,'mock');assert.ok(!JSON.stringify([app,events]).includes(input.licenseJpeg));assert.equal((await submit(input)).status,200);
const ctx={params:Promise.resolve({id:'a'})};
const get=()=>require('../src/app/api/hiring/applicants/[id]/license/route.ts').GET(null,ctx);
user.id='other';assert.equal((await get()).status,404);user.id='manager';assert.equal((await sharp(Buffer.from(await (await get()).arrayBuffer())).metadata()).width,500);
console.log('PASS screening, encrypted document, access, attribution, human review, manager notification, duplicate');
const onboard=()=>require('../src/app/api/hiring/applicants/[id]/employee/route.ts').POST({json:async()=>({role:'INSTALLER'})},ctx);
assert.equal((await onboard()).status,200);assert.equal(employee.role,'INSTALLER');assert.equal(employee.phone,input.phone);assert.equal(doc,null);
console.log('PASS employee creation and document removal');
book={companyId:'c',id:'b',company:{timezone:'America/Denver'},manager:{phone:'8015550102'},applicant:app,startAt:new Date(Date.now()+660000)};
const cron=require('../src/app/api/cron/hiring/route.ts').GET;await cron();assert.equal(messages.length,0);book.startAt=new Date(Date.now()+590000);await cron();await cron();assert.equal(messages.length,2);assert.equal(new Set(messages.map(m=>m.to)).size,2);
console.log('PASS reminder timing and duplicate prevention for both recipients');
const {seal}=require('@/lib/hiring/private');
db.$queryRaw=async()=>[{encrypted_token:seal('fake','calendar:manager')}];
let posted=false;
global.fetch=async(url,options)=>{
 if(url.includes('oauth2'))return Response.json({access_token:'fake'});
 if(url.endsWith('/freeBusy'))return Response.json({calendars:{primary:{busy:[{start:'2027-01-04T16:00:00Z',end:'2027-01-04T16:40:00Z'}]}}});
 if(url.endsWith('/primary/events')){posted=true;assert.equal(JSON.parse(options.body).visibility,'private');return Response.json({})}
 throw Error('Unexpected request')
};
const {getHiringManagerSlots}=require('@/lib/hiring/availability');
const slots=await getHiringManagerSlots({companyId:'c',managerUserId:'manager',timeZone:'America/Denver',from:new Date('2027-01-04T08:00:00Z'),days:1});
assert(!slots.some(s=>s.startAt==='2027-01-04T16:00:00.000Z'));assert(slots.some(s=>s.startAt==='2027-01-04T16:40:00.000Z'));
await require('@/lib/hiring/calendar').addInterview('manager',now,now);assert(posted);
console.log('PASS mocked Google busy time exclusion and private event');
})().catch(e=>{console.log(e.stack.slice(0,540));process.exitCode=1})
