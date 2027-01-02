# Radar audit verification

Release base `61171053` after integrating the technician checkout changes. Upgrade fixtures also start at `c69874e8`. Scope follows the forty findings from the local quality review. The isolated release tree omits unrelated work in the original checkout, including the separate manual feedback page. All data below came from disposable fixtures. Production customers, charges, messages, calls, credentials and marketing audiences were never used as test inputs.

## Final local run

- 706 Node tests passed with zero skips. Nine additional tests in the three isolated plan and field checkout scripts passed. The production build completed with 549 static pages. The compiler reported a HEIC dependency warning and lint warnings including existing hook and image advisories.
- All 641 routes matched the security manifest. The release build's actual database task completed twice on the earlier schema. The signed-in shell verified staff, portal and tenant boundaries. In both companies Chrome restored page two and a private search after Back, and keyboard toggles exposed long phone routing details at narrow widths.
- Company, Booking and Customer portal recovered from forced load failures. Giving linked to the intended contact. Admin pages for SEO and campaign creation rendered on a narrow screen. The technician list retained its customer restriction, field-level redaction and no-store response.
- Tests cover representative behavior and regression risks for the findings. Visual hierarchy and wording also received source review. No claim of live payment settlement, carrier delivery, device notification, production media throughput or a human design sign-off is implied.

## Financial and record correctness

| ID | Change | Evidence |
| --- | --- | --- |
| 01 | Round the combined discount once using decimal half-up arithmetic. Reuse rounded components to compute balances. | 20.25 less 10% gives 2.03 off and 18.22 due. Covered split percentages, half-cent line items, tax and zero floor. No historical rewrite. |
| 02 | All invoice list paths are read-only. Only a confirmed admin selection can create an unsent overdue plan draft. | Six simultaneous claims linked one draft. Rejected tenant, stale price, paid, linked and provider-managed periods. Injected link failure rolled back the draft. No payments or notifications. |
| 03 | Company counters reserve numbers and honor higher imported numbers. | Thirty unique reservations over nine sessions. Replayed SQL, tested gaps, deletion and rollback. Gaps from unused reservations are intentional. Previously deleted numbers absent from all surviving records cannot be reconstructed. |
| 04 | List expiry is derived. A conditional transition cancels pending follow-ups in the same transaction. A scheduled pass retries unfinished work. | Failed reminder update rolled back. Retried successfully and verified stale expiry lost to approval. |
| 05 | Estimate draft, number, option, selection, template lines, totals and request key commit together. | Injected failures at draft, option, selection, item and total writes. Five concurrent replays returned one complete 20.25 estimate. |
| 06 | Company changes send edited keys and expected values. A row lock protects conflict checks. | Two overlapping booking and sender changes persisted. Stale same-field and wrong-company saves failed. Old callers without expected values retain ordinary PATCH behavior. |
| 07 | Save parent and steps or flow nodes together. Require the acknowledged revision before launch from the wizard. | Both kinds of step insertion failed under injection without leaving a parent. Browser failure kept the draft and skipped activation. |
| 08 | Portal slot picker separates sign-in, disabled scheduling, empty, error, retry and additional availability. | Rendered 31 Denver starts with an Eastern visitor, checked expansion past 24. |
| 09 | Visits, leads, Giving, estimates and invoices use stable 50-row pages with counts. | All 201 and 501 tied leads and 552 open invoices were reachable. Refunds, full payments, search and company isolation covered. |
| 10 | Session, permission, offline and query failures have explicit messages and retry. Stale rows cannot be acted on. | Switched between error, successful empty and populated browser fixtures. Failed list query returns 500. |
| 11 | Reuse a staff- and company-scoped key on retry. Repair unfinished contact creation. | Failed contact insert, five retries and a second intentional lead with the same phone produced two leads and one contact. |
| 12 | Compute draft tomorrow and date-only enrollment defaults using the company calendar. | Denver evening cases on both DST boundaries start at 9 and finish at 11. Prior billing schedules remain intact. |

## Navigation and interface

| ID | Change | Evidence |
| --- | --- | --- |
| 13 | Lead refresh keeps page and filters. Recheck the last page if a row leaves the result. | Null-source and manual leads remain visible. Careers and Giving remain separate. |
| 14 | Cancel superseded requests, debounce search, retain status and page in the URL and search and position in history. | Search values stay out of copied links. Browser paging and Back checks. |
| 15 | Require explicit template or campaign type replacement after editing. | Browser cancellation preserved the typed name. |
| 16 | Company settings validate response shape, preserve pending edits and expose retry. Booking handles staff and calendar failures separately. | Booking empty, populated and unavailable fixtures plus server conflict tests. |
| 17 | Estimate plan picker distinguishes loading, error, retry and empty catalog. | Existing offers remain separate from request state. |
| 18 | New visit opens a local confirmation before creating a draft. | Escape issued no request. Explicit save issued one and allowed recovery on failure. |
| 19 | Invoice number opens details. Secondary actions use a labeled menu. Refunds retain their own review. | Mobile and desktop rows, partial payments and refund failure checks. |
| 20 | Suppress unavailable push setup. Remember dismissal per staff member and browser. | No blocking setup in the narrow preview. No device subscription or live push attempted. |
| 21 | Shorten booking destinations, status, winterization and staff choices. | Booking rendered at phone, tablet and desktop widths. |
| 22 | Move sender and certificate help behind advanced controls. | Reviewed upload requirements and retained certificate replacement warning. |
| 23 | Collapse secondary pipeline, phone routing and invoice detail at narrow widths. | Checked width breakpoints, compact rows and keyboard-accessible controls. |
| 24 | Giving links directly to the selected customer's scheduling form. | Checked linked and unlinked branches, notification default off and explicit save. |
| 25 | Place office exceptions and updates before payouts. | Inspected Home against Reporting. Detailed grids stay in Reporting. |
| 26 | Separate analytics definitions and diagnostics from the working view. | Retained phone-tap versus confirmed-call explanation. |

## Performance, access and maintenance

| ID | Change | Evidence |
| --- | --- | --- |
| 27 | Project list fields and fetch details separately. Remove expiry writes and duplicate detail reads from estimate lists. | Compared a 50-invoice page at 15,329 bytes with a 227,640-byte legacy response on a 12,002-row history. |
| 28 | Coalesce focus and refresh events. Slow periodic refreshes when hidden. Keep voice initialization and immediate badge signals. | Simulated five minutes per tab, including the initial request. 61 visible loads and 11 hidden, with one refresh on return. |
| 29 | Count plan usage by template in SQL. Request enrollment pages only when the customer opens Maintenance. | Verified source copies across tenants. The selected customer's history is still needed for visit and billing totals. |
| 30 | Validate list queries, lead data, settings, dates, plan options and estimate relationships on the server. | Rejected invalid statuses, pages, field types, assignee and cross-tenant property references before creation. |
| 31 | Add route behavior tests beside the inventory. Apply office campaign permissions on the server. | Scoped visits, invoice and admin-draft role matrices and PostgreSQL rate buckets. Nine simultaneous requests allowed four at the configured test limit. |
| 32 | Allowlist operation names and emit a repeated-failure signal at three occurrences per worker per minute. | Synthetic contact, message and credential text never reached the logger. No remote alert subscription is configured by this release. |
| 33 | Keep one campaign creation URL with sequence and one-time drafts. Preserve historical detail links. | New list-only drafts cannot broaden into all customers when a list is removed or emptied. No automatic send or migration of existing campaigns. |
| 34 | Extract independent editor responsibilities, including option snapshots, preview progress, customer fields and estimates, flow model, canvas controls and reusable list handling. | Option snapshot tests preserve untouched designs and invalidate only a changed image. Large page shells still own their workflow state. |
| 35 | Exercise the payment module with isolated dependencies. | One callback and a replay recorded one payment and notification sequence, no visit completion or visit event. Payment providers remain disconnected. |
| 36 | Rehearse additive changes on prior and clean schemas. | Reapplied all four additive patches twice, tested old reads, restored a snapshot and verified high-water numbering. Production data is outside the rehearsal. |
| 37 | Use compact headings and readable secondary labels. Increase calendar labels and choose an accessible dashboard foreground. | Button label contrast at least 4.5 across six palettes. Off-device width checks include 640 CSS pixels for a 1280px viewport at 200% equivalent width. |
| 38 | Share focus management and preserve confirmation for financial operations. | Keyboard traversal, Escape and focus return on estimate and refund dialogs. Offline refund kept the reason and blocked another submit. |
| 39 | Defer below-fold media. Use concurrent company, creation date and ID indexes for invoice and estimate lists. | Local SQL plan switched from sort to index scan. No changes to telephony startup or provider media URLs. |
| 40 | Remove the unused social metrics placeholder. | Checked no runtime references remain. No shared dependencies removed. |

## Deployment and checks

The automatic Vercel build validates the environment, runs `npm run db:deploy` and builds Next.js. The database task preserves the additive plan options patch from main, adds the request ledger and company counters, seeds only counters and creates the invoice and estimate indexes concurrently. It is for an existing Radar database at the release base or its immediate predecessor. The indexes run as individual commands outside the ledger transaction. For recovery, roll the app back and leave these additive objects in place. Never reset the counters or discard the request keys during a rollback.

The previous compatibility script and original SQL batch are preserved together as `db:legacy-backfill` for separately reviewed maintenance. They can change consent defaults, consolidate conversations, remove legacy blocked contacts and modify pending campaigns. They are excluded from automatic builds. Future schema changes should add their reviewed migration to the deployment task. A blank database still needs baseline provisioning.

The local verification used the TypeScript compiler, ESLint, Prisma validation, the security configuration and route checks, the entire Node test suite and a production Next.js build. Browser checks used isolated Chrome, dedicated local sessions and synthetic records. Offline fixtures exercised failed requests and keyboard interaction. A signed-in loopback run checked actual Next routing, scope and Back navigation. No live provider or customer traffic was required.

### Repeating the opt-in PostgreSQL test

Use an isolated checkout without production environment files. Install the locked dependencies and generate the Prisma client. Install the optional Node PostgreSQL driver in a scratch directory and include its node_modules in NODE_PATH. Use a disposable PostgreSQL 16 cluster listening only on 127.0.0.1, with a dedicated radarqa role allowed to create test databases. The test harness requires QA_LOCAL_ONLY=true and the local cluster URL in DATABASE_URL. Set DIRECT_URL to the same local cluster. Never use a forwarded, live or shared server.

1. Export the previous schema from `git show c69874e8:prisma/schema.prisma` to `tmp/main.prisma`.
2. Generate the fixture SQL with `npx prisma migrate diff --from-empty --to-schema-datamodel tmp/main.prisma --script --output tmp/main-ddl.sql`.
3. Run `node --import tsx tests/audit/postgres.cjs`. This creates a randomly named database, loads fictional companies and injects expected failures. It drops only the database it created. Injected exceptions will appear in the test output.
4. Run the normal tests and checks with the disposable configuration. Keep real payment, SMS, email, ad and calling credentials out of the test environment.

The local measurements are examples. Network performance and live traffic vary. The first build reported 103 kB shared JavaScript, 134 kB first load for visits, 145 kB each for estimates and leads, 189 kB for invoices and 247 kB for new campaigns. The chunk containing the voice device was 177,628 bytes before compression. It remains immediately available to answer calls. The measured invoice ordering query changed from a 3.235 ms sort to a 0.046 ms index scan, and the estimate query from a 10.994 ms sort to a 0.267 ms index scan.
