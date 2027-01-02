// Opt-in loopback QA. Creates its own empty database. See docs/Radar-audit-verification.md.
const assert = require('node:assert/strict'), fs = require('fs'), crypto = require('crypto');
const { Client } = require('pg');
async function run() {
    const url = new URL(process.env.DATABASE_URL);
    assert.equal(url.hostname, "127.0.0.1");
    assert.equal(url.username, "radarqa");
    assert.equal(process.env.QA_LOCAL_ONLY, "true");
    const db = "trial_" + crypto.randomBytes(5).toString("hex");
    const main = new Client({ connectionString: url.href });
    await main.connect();
    await main.query('CREATE DATABASE ' + db);
    url.pathname = '/' + db;
    const sql = new Client({ connectionString: url.href });
    await sql.connect();
    const log = console.log;
    let connections = [];
    try {
        const query = (query, values) => sql.query(query, values);
        const patch = fs.readFileSync('prisma/review/ledger.sql', 'utf8');
        await query(fs.readFileSync('tmp/main-ddl.sql', 'utf8'));
        for (let i = 0; i < 2; i++)
            await query(fs.readFileSync('prisma/patches/plan_options.sql', 'utf8'));
        await query(patch);
        await query(patch);
        process.env.DATABASE_URL = url.href + '?connection_limit=9';
        process.env.DIRECT_URL = url.href;
        global.fetch = async () => { throw Error('Outbound traffic blocked'); };
        const { prisma } = require('@/lib/prisma');
        connections.push(prisma);
        const dbTypes = require('@prisma/client');
        const { nextInvoiceNumber } = require('@/lib/visits/queries');
        const { listInvoices } = require('@/lib/invoices/queries');
        const { ensureLatePlanBillingInvoices, pendingPlanDrafts } = require('@/lib/maintenance-plans/late-invoices');
        const { expireSentEstimate, expireDueEstimates } = require('@/lib/estimates/expiry');
        const estimateQueries = require('@/lib/estimates/queries');
        const { createOnce } = require('@/lib/create-request');
        const { isolatedModule } = require('@/lib/__tests__/review-sandbox');
        for (const companyId of ['east', 'west']) {
            await prisma.company.create({ data: { id: companyId, name: companyId } });
            const customerId = 'c' + companyId, propertyId = 'p' + companyId, templateId = 't' + companyId;
            await prisma.customer.create({ data: { id: customerId, companyId, name: 'Example' } });
            await prisma.customerProperty.create({ data: { id: propertyId, customerId, companyId, name: 'Sample' } });
            await prisma.maintenancePlanTemplate.create({ data: { id: templateId, companyId, name: 'Example', basePrice: 30 } });
            await prisma.maintenancePlanEnrollment.create({ data: { id: 'm' + companyId, customerId, propertyId, templateId, companyId, status: 'ACTIVE' } });
        }
        const date = new Date('2026-01-02T00:00:00Z');
        const period = { enrollmentId: 'meast', dueDate: date, amount: 30, periodStart: date, periodEnd: new Date('2026-02-02T00:00:00Z') };
        for (const [id, fields] of Object.entries({ due: {}, paid: { paidAt: date }, stripe: { stripeInvoiceId: 'skipped' }, free: { amount: 0 }, cancel: { status: 'CANCELLED' }, provider: { stripePaymentIntentId: 'skip' }, future: { dueDate: new Date('2099-01-01') } })) {
            await prisma.maintenancePlanBillingPeriod.create({ data: { ...period, id, ...fields } });
        }
        assert.deepEqual((await pendingPlanDrafts('east')).map(r => r.id), ['due']);
        await listInvoices('east', { customerId: 'ceast', search: 'Example', page: 1 });
        await listInvoices('east', { status: 'open', page: 1 });
        assert.equal(await prisma.invoice.count(), 0);
        const input = { id: 'due', customerId: 'ceast', dueDate: date.toISOString(), cents: 3000 };
        assert.equal((await ensureLatePlanBillingInvoices('west', input)).created, 0);
        assert.equal((await ensureLatePlanBillingInvoices('east', { ...input, cents: 1 })).created, 0);
        const claims = await Promise.all(Array.from({ length: 6 }, () => ensureLatePlanBillingInvoices('east', input)));
        assert.equal(claims.reduce((n, r) => n + r.created, 0), 1);
        const invoice = await prisma.invoice.findFirstOrThrow();
        assert.equal(invoice.status, 'DRAFT');
        assert.equal(invoice.sentAt, null);
        assert.equal((await prisma.maintenancePlanBillingPeriod.findUnique({ where: { id: 'due' } })).invoiceId, invoice.id);
        assert.equal(await prisma.payment.count(), 0);
        assert.equal(await prisma.notificationJob.count(), 0);
        log('PASS read-only invoice search, six simultaneous period claims, stale amount, tenant and provider exclusions, no side effects');
        const numbered = await Promise.all(Array.from({ length: 30 }, () => prisma.$transaction(async (tx) => {
            const pid = await tx.$queryRawUnsafe('SELECT pg_backend_pid() AS pid');
            return [pid[0].pid, await nextInvoiceNumber('east', tx)];
        }, { maxWait: 15000 })));
        assert.equal(new Set(numbered.map(n => n[1])).size, 30);
        const processes = new Set(numbered.map(n => n[0])).size;
        assert.ok(processes > 1);
        assert.equal(await nextInvoiceNumber('west'), 'INV-00001');
        await query(patch);
        assert.equal(await nextInvoiceNumber('east'), 'INV-00032');
        log('PASS concurrent company numbering with ' + processes + ' PostgreSQL backend sessions and migration replay');
        const actor = { companyId: 'east', id: 'staff', role: 'ADMIN' };
        const estimatePost = isolatedModule('src/app/api/estimates/route.ts', {
            'next/server': { NextResponse: Response }, '@prisma/client': dbTypes, '@/lib/api-auth': { requireSessionUser: async () => actor, badRequestResponse: error => Response.json({ error }, { status: 400 }) },
            '@/lib/prisma': { prisma }, '@/lib/estimates/queries': estimateQueries, '@/lib/create-request': { createOnce }, '@/lib/list-page': require('@/lib/list-page'),
            '@/lib/request-error': { validFields: require('@/lib/request-error').validFields, requestError: e => { throw e; } },
            '@/lib/estimates/numbering': require('@/lib/estimates/numbering'), '@/lib/security/public-capability': require('@/lib/security/public-capability'),
            '@/lib/price-book/extras': { getTemplateLineItemsForEstimate: async () => [{ name: 'Line', quantity: 1, unitPrice: 20.25, unit: 'each' }] },
            '@/lib/visits/totals': require('@/lib/visits/totals')
        }).POST;
        const post = (key, body = { customerId: 'ceast', propertyId: 'peast' }) => estimatePost(new Request('http://invalid.test', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(body) }));
        assert.equal((await post('other-tenant-check', { customerId: 'ceast', propertyId: 'pwest' })).status, 400);
        const nextEstimate = async () => (await prisma.company.findUnique({ where: { id: 'east' } })).estimateNextNumber;
        const baseline = await nextEstimate();
        await query("CREATE FUNCTION fail_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END; $$");
        await prisma.estimateTemplate.create({ data: { id: 'template', name: 'test', companyId: 'east' } });
        for (const [table, event] of [['Estimate', 'INSERT'], ['EstimateOption', 'INSERT'], ['Estimate', 'UPDATE'], ['EstimateLineItem', 'INSERT'], ['EstimateOption', 'UPDATE']]) {
            await query('CREATE TRIGGER test_failure BEFORE ' + event + ' ON "' + table + '" FOR EACH ROW EXECUTE FUNCTION fail_write()');
            await assert.rejects(post('rollback-test-key1', { customerId: 'ceast', templateId: 'template' }), /synthetic failure/);
            await query('DROP TRIGGER test_failure ON "' + table + '"');
            assert.equal(await prisma.estimate.count(), 0);
            assert.equal(await prisma.estimateOption.count(), 0);
            assert.equal(await nextEstimate(), baseline);
        }
        const repeat = await Promise.all(Array.from({ length: 5 }, async () => await (await post('retryable-draft-01', { customerId: 'ceast', templateId: 'template' })).json()));
        const id = repeat[0].id;
        assert.ok(id);
        assert.equal(Number(repeat[0].total), 20.25);
        assert.equal(new Set(repeat.map(x => x.id)).size, 1);
        assert.equal(await prisma.estimateOption.count(), 1);
        assert.equal(await nextEstimate(), baseline + 1);
        log('PASS actual estimate POST tenant guard, rollback of number, option and selection, five overlapping retries');
        await prisma.estimate.update({ where: { id }, data: { status: 'SENT', expiresAt: date } });
        const job = await prisma.notificationJob.create({ data: { companyId: 'east', event: 'ESTIMATE_FOLLOW_UP', estimateId: id, runAt: date } });
        await query('CREATE TRIGGER test_failure BEFORE UPDATE ON "NotificationJob" FOR EACH ROW EXECUTE FUNCTION fail_write()');
        await assert.rejects(expireSentEstimate(id, date), /synthetic failure/);
        await query('DROP TRIGGER test_failure ON "NotificationJob"');
        assert.equal((await prisma.estimate.findUnique({ where: { id } })).status, 'SENT');
        await expireDueEstimates(new Date());
        assert.equal((await prisma.estimate.findUnique({ where: { id } })).status, 'EXPIRED');
        assert.ok((await prisma.notificationJob.findUnique({ where: { id: job.id } })).processedAt);
        await prisma.estimate.update({ where: { id }, data: { status: 'APPROVED' } });
        assert.equal(await expireSentEstimate(id, date), false);
        log('PASS estimate expiry rollback, retry, closed reminder and stale approval protection');
        const shared = { '@/lib/prisma': { prisma }, 'next/server': { NextResponse: Response }, '@prisma/client': dbTypes, '@/lib/api-auth': { requireSessionUser: async () => actor, badRequestResponse: error => Response.json({ error }, { status: 400 }), forbiddenResponse: () => new Response(null, { status: 403 }) } };
        const imports = (...names) => Object.fromEntries(names.map(n => ['@/lib/' + n, require('@/lib/' + n)]));
        const req = (body, key) => new Request('http://test.invalid', { method: 'POST', headers: key ? { 'Idempotency-Key': key } : {}, body: JSON.stringify(body) });
        const leadQueries = isolatedModule('src/lib/leads/queries.ts', { ...shared, ...imports('list-page', 'inbox/customer-lookup', 'inbox/phone', 'leads/categories', 'leads/address-from-notes', 'leads/form-details'), '@/lib/attribution': { copyLeadFirstTouchToCustomer: async () => { } }, '@/lib/customers/pipeline': { addCustomerToPipelineFromLead: async () => { } } });
        const { POST: lead } = isolatedModule('src/app/api/leads/route.ts', { ...shared, ...imports('list-page', 'request-error', 'create-request'), '@/lib/leads/queries': leadQueries });
        const leadBody = { name: 'Synthetic', phone: '2025550101' };
        for (const bad of [null, {}, { name: [] }, { name: '   ' }, { ...leadBody, status: 'bad' }, { ...leadBody, assignedUserId: 'other' }])
            assert.equal((await lead(req(bad))).status, 400);
        const first = 'new-lead-test-0001';
        await query('CREATE TRIGGER test_failure BEFORE INSERT ON "Customer" FOR EACH ROW EXECUTE FUNCTION fail_write()');
        assert.equal((await lead(req(leadBody, first))).status, 500);
        await query('DROP TRIGGER test_failure ON "Customer"');
        const responses = await Promise.all(Array.from({ length: 5 }, () => lead(req(leadBody, first))));
        for (const r of responses)
            assert.equal(r.status, 201);
        assert.equal(await prisma.lead.count(), 1);
        assert.equal(await prisma.customer.count(), 3);
        assert.equal((await lead(req({ ...leadBody, name: 'altered' }, first))).status, 409);
        assert.equal((await lead(req(leadBody, 'new-lead-test-0002'))).status, 201);
        assert.equal(await prisma.lead.count(), 2);
        assert.equal(await prisma.customer.count(), 3);
        log('PASS invalid lead input, contact rollback and repair, 5 competing submissions, one contact for two independent leads');
        const { PATCH: settings } = isolatedModule('src/app/api/settings/company/route.ts', { ...shared, ...imports('request-error', 'brand-palette', 'company/features', 'company/customer-url', 'company/types', 'booking/slot-minutes'), '@/lib/app-url': { getAppBaseUrl: () => '' }, '@/lib/maintenance-plans/feature': { countActiveMaintenanceEnrollments: async () => 0 } });
        const readOrg = async () => await prisma.company.findUniqueOrThrow({ where: { id: 'east' } });
        const org = await readOrg();
        const branding = { emailSenderName: 'Synthetic', _expected: { emailSenderName: org.emailSenderName }, _company: 'east' };
        const booking = { onlineBookingEnabled: !org.onlineBookingEnabled, _expected: { onlineBookingEnabled: org.onlineBookingEnabled }, _company: 'east' };
        for (const role of ['TECH', 'CSR', 'PORTAL']) {
            actor.role = role;
            assert.equal((await settings(req(booking))).status, 403);
        }
        actor.role = 'MANAGER';
        const patched = await Promise.all([booking, branding].map(b => settings(req(b))));
        assert.deepEqual(patched.map(p => p.status), [200, 200]);
        const updated = await readOrg();
        assert.equal(updated.emailSenderName, branding.emailSenderName);
        assert.equal(updated.onlineBookingEnabled, booking.onlineBookingEnabled);
        actor.role = 'ADMIN';
        assert.equal((await settings(req(branding))).status, 409);
        assert.equal((await settings(req({ ...booking, _company: 'west' }))).status, 409);
        log('PASS overlapping Booking and sender updates, conflict protection, five access roles');
        const { POST: campaign } = isolatedModule('src/app/api/marketing/campaigns/route.ts', { ...shared, ...imports('marketing/access', 'marketing/campaign-revision', 'marketing/sms-budget', 'marketing/sender'), '@/lib/marketing/audience': {}, '@/lib/marketing/stats': {} });
        const draft = { type: 'DRIP', name: 'Draft', bodyText: 'test', channel: 'EMAIL' };
        for (const [table, revision] of [['CampaignStep', { steps: [{ bodyText: 'Sample' }] }], ['CampaignFlowNode', { nodes: [{ id: 'tmp-one', type: 'TRIGGER', config: {} }] }]]) {
            const count = await prisma.campaign.count();
            await query('CREATE TRIGGER test_failure BEFORE INSERT ON "' + table + '" FOR EACH ROW EXECUTE FUNCTION fail_write()');
            assert.equal((await campaign(req({ ...draft, revision }))).status, 500);
            assert.equal(await prisma.campaign.count(), count);
            await query('DROP TRIGGER test_failure ON "' + table + '"');
            const saved = await campaign(req({ ...draft, revision }));
            assert.equal(saved.status, 201);
            assert.equal((await saved.json()).revisionSaved, true);
        }
        const { buildCampaignRecipients } = require('@/lib/marketing/send');
        const list = await prisma.contactList.create({ data: { name: 'Sample', companyId: 'east' } });
        const blast = { ...draft, type: 'BLAST', listOnly: true, listId: list.id };
        assert.equal((await campaign(req({ ...blast, listId: 'wrong' }))).status, 400);
        const safe = await (await campaign(req(blast))).json();
        assert.equal(safe.status, 'DRAFT');
        await assert.rejects(buildCampaignRecipients(safe.id), /empty or unavailable/);
        await prisma.contactList.delete({ where: { id: list.id } });
        await assert.rejects(buildCampaignRecipients(safe.id), /empty or unavailable/);
        assert.equal(await prisma.campaignRecipient.count(), 0);
        log('PASS campaign step and flow rollback, draft creation, empty and deleted audience refused. No recipients.');
        await prisma.maintenancePlanBillingPeriod.create({ data: { ...period, id: 'faildraft' } });
        await query('CREATE TRIGGER test_failure BEFORE UPDATE ON "MaintenancePlanBillingPeriod" FOR EACH ROW WHEN (NEW."invoiceId" IS NOT NULL) EXECUTE FUNCTION fail_write()');
        await assert.rejects(ensureLatePlanBillingInvoices('east', { ...input, id: 'faildraft' }), /synthetic failure/);
        await query('DROP TRIGGER test_failure ON "MaintenancePlanBillingPeriod"');
        assert.equal(await prisma.invoice.count(), 1);
        assert.equal((await prisma.maintenancePlanBillingPeriod.findUnique({ where: { id: 'faildraft' } })).invoiceId, null);
        log('PASS interruption after invoice insert leaves no orphan');
        await prisma.invoice.create({ data: { companyId: 'east', customerId: 'ceast', invoiceNumber: 'INV-10241' } });
        assert.equal(await nextInvoiceNumber('east'), 'INV-10242');
        await query('INSERT INTO "Invoice" (id,"companyId","customerId","invoiceNumber","publicToken","updatedAt",total,status) SELECT \'inv\'||g,\'east\',\'ceast\',\'local\'||g,\'token\'||g,now(),10,\'SENT\' FROM generate_series(1,12000) AS g');
        await query('ANALYZE "Invoice"');
        const explain = async () => {
            const result = await query('EXPLAIN (ANALYZE, FORMAT JSON) SELECT id, "invoiceNumber",total FROM "Invoice" WHERE "companyId"=\'east\' ORDER BY "createdAt" DESC,id DESC LIMIT 50');
            const plan = result.rows[0]['QUERY PLAN'][0];
            return [plan.Plan.Plans[0]['Node Type'], plan['Execution Time']];
        };
        const before = await explain();
        for (let i = 0; i < 2; i++)
            await query(fs.readFileSync('prisma/review/invoice_list.sql', 'utf8'));
        const after = await explain();
        const sample = await listInvoices('east', { page: 1 });
        assert.equal(sample.rows.length, 50);
        assert.equal(sample.total, 12002);
        const start = Date.now();
        const old = await listInvoices('east', {});
        log('PASS 12002 invoices before/after index, ms ' + JSON.stringify([before, after]) + ' list bytes legacy vs 50 ' + JSON.stringify([JSON.stringify(old).length, JSON.stringify(sample).length]) + ' legacy wall ' + (Date.now() - start) + 'ms');
        for (const n of [201, 501]) {
            await prisma.lead.createMany({ data: Array.from({ length: n }, (_, i) => ({ name: 'qa' + n, companyId: 'east', createdAt: date })) });
            const seen = new Set();
            for (let page = 1; page <= Math.ceil(n / 50); page++) {
                const r = await leadQueries.listLeads('east', { page, search: 'qa' + n });
                assert.equal(r.total, n);
                for (const item of r.rows)
                    seen.add(item.id);
            }
            assert.equal(seen.size, n);
            log('PASS ' + n + ' leads with identical timestamps across all pages');
        }
        await prisma.lead.createMany({ data: [{ source: 'Careers' }, { externalId: 'careers:abc' }, { source: 'share-the-cheer-nomination' }, { source: 'Website' }, {}].map(r => ({ ...r, name: 'coverage', companyId: 'east' })) });
        assert.equal((await leadQueries.listLeads('east', { page: 1, search: 'coverage' })).total, 2);
        assert.equal((await leadQueries.listLeads('east', { page: 1, category: 'GIVING', search: 'coverage' })).total, 1);
        const auth = isolatedModule('src/lib/security/rate-limit.ts', { ...shared, 'node:crypto': crypto, '@/lib/auth-secret': { getAuthSecret: () => crypto.createHash('sha256').update(db).digest('hex') } });
        const buckets = await Promise.all(Array.from({ length: 9 }, () => auth.consumeSecurityRateLimit('test', 'account', 4, { windowMs: 60000, blockMs: 60000 })));
        assert.equal(buckets.filter(r => r.allowed).length, 4);
        assert.ok(buckets.filter(r => !r.allowed).every(r => r.retryAfterSeconds > 0));
        assert.equal((await auth.consumeSecurityRateLimit('test', 'other', 4, { windowMs: 60000, blockMs: 60000 })).allowed, true);
        log('PASS nullable lead sources, careers exclusion, Giving segregation, concurrent PostgreSQL throttling');
        const listRoles = isolatedModule('src/app/api/invoices/route.ts', { ...shared, ...imports('list-page', 'request-error', 'invoices/permissions', 'invoices/queries') });
        for (const companyId of ['east', 'west']) {
            actor.companyId = companyId;
            for (const role of ['ADMIN', 'MANAGER', 'CSR', 'TECH', 'MARKETER', 'PORTAL']) {
                actor.role = role;
                const res = await listRoles.GET({ nextUrl: new URL('http://invalid/?page=1&companyId=other') });
                if (!['ADMIN', 'CSR', 'MANAGER'].includes(role)) {
                    assert.equal(res.status, 403);
                    continue;
                }
                assert.equal(res.status, 200);
                const items = await res.json();
                assert.equal(items.total, companyId === 'west' ? 0 : 12002);
                assert.ok(items.invoices.every(r => r.lineItems === undefined && r.payments === undefined));
            }
        }
        log("PASS invoice response filtering in both companies and six role fixtures");
        actor.role = "ADMIN";
        actor.companyId = "east";
        const enrollments = await require('@/lib/maintenance-plans/queries').listEnrollments('east', { page: 1, customerId: 'ceast' });
        assert.equal(enrollments.total, 1);
        assert.equal(enrollments.rows.length, 1);
        const { GET: planPage } = isolatedModule('src/app/api/maintenance-plans/enrollments/route.ts', {
            ...shared, ...imports('list-page','datetime/zoned','request-error','maintenance-plans/queries','maintenance-plans/permissions'),
            'node:crypto': crypto, '@/lib/app-url': {}, '@/lib/customers/stripe': {}, '@/lib/maintenance-plans/options': {},
            '@/lib/maintenance-plans/feature': { requireCompanyMaintenancePlans: async () => {} },
            '@/lib/maintenance-plans/technician': {
                technicianPlanAccess: async (staff, client) => staff.companyId === 'east' && client === 'ceast' ? 123456789 : null,
                technicianEnrollment: require('@/lib/maintenance-plans/technician').technicianEnrollment
            }
        });
        actor.role = 'TECH';
        const requestPlans = client => planPage({ nextUrl: new URL('http://test.invalid/?page=1&customerId=' + client) });
        assert.equal((await requestPlans('cwest')).status, 403);
        const scoped = await requestPlans('ceast');
        assert.equal(scoped.status, 200);
        assert.match(scoped.headers.get('Cache-Control'), /no-store/);
        const fieldPage = await scoped.json();
        assert.equal(fieldPage.total, 1);
        assert.equal(fieldPage.expiresAt, 123456789);
        assert.equal(fieldPage.enrollments[0].customer.id, 'ceast');
        for (const key of ['agreementSigner', 'billingPeriods', 'fieldCheckout', 'paymentAmount']) {
            assert.equal(Object.hasOwn(fieldPage.enrollments[0], key), false);
        }
        actor.role = 'ADMIN';
        log('PASS technician enrollment paging preserves assignment gate, field redaction and no-store');
        const priorDraft = await prisma.campaign.findFirstOrThrow({ where: { type: 'DRIP' } });
        const { POST: activate } = isolatedModule('src/app/api/marketing/campaigns/[id]/activate/route.ts', { ...shared, ...imports('marketing/access'), '@/lib/marketing/send': { activateDripCampaign: async () => assert.fail('activation forbidden') }, '@/lib/communications/outbound-guard': {} });
        const stale = new Request('http://test.invalid', { method: 'POST', headers: { 'X-Campaign-Revision': 'stale' } });
        assert.equal((await activate(stale, { params: Promise.resolve({ id: priorDraft.id }) })).status, 409);
        actor.role = 'CSR';
        assert.equal((await campaign(req(draft))).status, 403);
        const queryPlan = async () => {
            const plan = await query(`EXPLAIN (ANALYZE, FORMAT JSON)
                SELECT id, "estimateNumber", total FROM "Estimate" WHERE "companyId"='east'
                ORDER BY "createdAt" DESC, id DESC LIMIT 50`);
            const first = plan.rows[0]['QUERY PLAN'][0];
            return [first.Plan.Plans[0]['Node Type'], first['Execution Time']];
        };
        await query(`INSERT INTO "Estimate" (id, "companyId", "customerId", "publicToken", "updatedAt")
            SELECT 'trial'||g, 'east', 'ceast', 'token'||g, now() FROM generate_series(1,12000) AS g`);
        await query('ANALYZE "Estimate"');
        const beforeEstimate = await queryPlan();
        for (let i = 0; i < 2; i++)
            await query(fs.readFileSync('prisma/review/estimate_list.sql', 'utf8'));
        const afterEstimate = await queryPlan();
        const page = await estimateQueries.listEstimates('east', { page: 1 });
        assert.equal(page.total, 12001);
        assert.equal(page.rows.length, 50);
        log("PASS 12001 estimates, page and plan, ms", beforeEstimate, afterEstimate);
        log("PASS customer plan paging, stale activation refused, CSR campaign creation denied");
    }
    finally {
        for (const c of connections)
            await c.$disconnect();
        await sql.end();
        await main.query('DROP DATABASE ' + db + ' WITH (FORCE)');
        await main.end();
    }
}
run().catch(e => { console.error(e.stack?.slice(-1100)); process.exitCode = 1; });
