# Full Installation

Radar web and iOS open Sprinkler Designer from the services picker for an unsent draft option. Imports update that option only. They never send a proposal, take a payment, or change existing discounts. Radar's regular presentation and approval flow still applies.

## Deployment

1. Apply `prisma/patches/radar_installation.sql` to the same database as staff sessions. The CRM Vercel build includes the idempotent patch. Other deployment paths should run the same patch before enabling the feature.
2. Generate a dedicated random 32-byte or longer secret in a secret manager. Configure the same `INSTALL_BRIDGE_KEY` on the two servers only, separately for each environment. Never put it in the app bundle, a public environment variable, or an integration URL.
3. In Radar set `INSTALL_COMPANY_ID` to the Storm tenant ID (defaults to the existing Storm-only `STORM_MCP_COMPANY_ID`), `INSTALL_DESIGNER_ORIGIN` to `https://designer.stormsprinklers.com` and use the existing private `BLOB_READ_WRITE_TOKEN` and scanning configuration. On Designer set `RADAR_ORIGIN` to the exact HTTPS browser origin used by staff, without a trailing slash. Both servers need direct HTTPS access to each other. No redirects are followed. The iOS destination is pinned to the production Designer origin.
4. Optionally set `RADAR_PRICING_JSON` on Designer to a complete approved pricing profile matching `src/lib/pricing.ts`. It sets the initial price, cost, tiers and optional task timings for linked sessions. Without a profile the browser's own defaults apply. The ephemeral iOS web view starts fresh, so set both the hourly selling rate and labor cost before import. The pricing profile stays within Designer.
5. In Radar, an administrator opens **Settings → Integrations → Full Installation**, reviews the guide and uploads a general-use PDF certificate with its expiration date. The certificate must be current and approved for residential use. The guide approval is bound to the exact file. Replacement of either document requires review. The certificate blocks new handoffs on its expiration date in Utah. Existing customer estimates retain the attached copies.
6. Verify a synthetic estimate in staging before a production rollout. Build and sign the iOS app with Xcode and test both the services sheet and legacy estimate picker. A release of the website alone does not update iOS.

## Landscape pricing

In **Settings → Integrations → Full Installation**, administrators can save installed rates, job minimums and private unit costs independently of the insurance certificate. Each service combines its measured areas before applying a single minimum. A zero area creates no charge. Changes are checked on import and never reprice existing jobs. If a price or cost changed, save the design and reopen the draft in Radar to review the new amounts.

| Service | Price/sq ft | Minimum | Materials/sq ft | Labor/sq ft | Equipment, fuel and disposal/sq ft |
| --- | ---: | ---: | ---: | ---: | ---: |
| Grading and site preparation, 2–3 in | $2.25 | $1,000 | $0 | $0.255 | $1.029 |
| Topsoil, 2–3 in | $1.50 | $2,000 | $0.288 | $0.21 | $0.25 |
| Sod | $1.25 | $2,000 | $0.473 | $0.10 | $0 |

The private step budget uses measured square footage at the saved costs. Planned man-hours equal budgeted labor divided by the saved Designer cost per man-hour. Only the installed service price appears on the customer line. The crew sees the area and hours. At closeout, confirm or correct material and equipment quantities. Manager comparisons use those quantities at the saved rates and measured labor time.

## Staff workflow

Choose the option first, then **Full Installation**. Where coordinates are available the map opens on the service location. Otherwise locate the displayed address. Use the normal design tools. In **Estimate**, review the service prices from **Landscaping Materials**. Grading, topsoil and sod are automatic. Enter totals for any additional gravel and mulch work in the Radar section. Leave other entries blank. Confirm the service location and choose **Add to Radar**. Return to Radar to review the draft. Re-importing replaces Designer installation lines on that option, including earlier manual edits to those generated lines.

The installed connection, device, and controller prices include their own marked-up equipment, fittings and task time. System pricing includes the remainder of the design and any fractional-cent balance. Optional landscape totals are added once. The CRM creates dedicated inactive manual-price service records with INST- SKUs so existing service-book rates remain unchanged. A separate private budget stores cost, quantities and expected task times. Customer services and downloads have no access to these values. Review the installed total before sending.

## Crew and closeout

An approved Full Installation option opens a separate installation visit, including for same-day work. Keep the initial estimate visit intact. The budget records the original visit and importing employee at handoff. The estimate row uses that employee's completed working segments on the initial visit, falling back to paired start or resume and pause or finish events. Missing time stays unknown. It does not block field reporting.

1. Start the installation visit. One crew lead enters the number of people actively working on the first task, including the lead if applicable, and starts the step.
2. Apply size changes when workers join or leave. Prior intervals keep the original count. Pause during breaks and overnight. Pausing the visit also pauses the current step. Resume both explicitly. The first person to start or resume controls the running step. A manager can pause for a lead handoff.
3. Complete each step, then start the next. A connection is required to save changes. Timers run on server timestamps while the screen is locked. Check the status after reconnecting. Concurrent updates are serialized and checked against the last viewed revision.
4. Review actual materials at Finish. Adjust the suggested takeoff, remove unused items and add extras from the catalog. Gravel and mulch each need a separate installed price, labor estimate and materials allowance. An allowance is a single lump sum. Replace it with actual stock items where possible.
5. Managers see expected and measured man-hours and cost per step on the visit. Corrections on the web require a reason and preserve timer history. Labor uses the saved cost per man-hour for both columns. Recorded visit payroll is a separate comparison and depends on the completeness of Radar's time and pay records. Parts use confirmed quantities at the recorded unit cost. These costs do not reconcile supplier payments. An unpriced item leaves the final cost unavailable.

The checklist belongs to the installation visit. Use Pause and Resume on the same visit across multiple working days. Separate visits for the same estimate do not share a timer. Existing projects without the approved imported option keep Radar's ordinary visit flow.

## Privacy and scope

Authenticated staff receive a 60-second single-use launch ticket in a POST body. A server exchange rotates it into a separate two-hour session tied to the original Radar login, tenant, service location, estimate and option. The server checks for draft changes, current field assignment and live staff access again on import. Linked editing disables browser recovery. Unsaved work can be lost on refresh, timeout or closing the view. A new web launch supersedes the current browser binding. Save intentional local files only on managed devices.

Keep request bodies, cookies and authorization, x-install-token and x-install-tab headers out of proxy and analytics logs. Radar sends only display context over the authenticated connection. The map uses Designer's existing Mapbox integration for location imagery and any manually entered searches. The design PDF omits customer name and address and can still identify a site visually. Its private copy and the other two PDFs are available through the existing authorized estimate page. The customer receives portal downloads, not separate outbound emails. Normal staff attachments are excluded.

## Verification and maintenance

- Run `node --import tsx scripts/test-installation.cjs` in CRM for a synthetic handoff, replay and re-import test with no live writes. Optionally pass a real test design PDF as the first argument. Run the installation contract tests and security route inventory check too.
- In Designer run `npm test`. Compare the installation-services.json catalogs when updating either project. Copy the corresponding service photos to both public asset directories. The gravel and mulch source mapping is in CRM under src/lib/installation/products.json.
- The guide source is scripts/radar-guide.cjs in the Designer checkout. Run it from Designer with the CRM checkout alongside it, review the one-page result, then approve the new version.
- In staging check one draft with multiple options and unrelated work. Confirm only the active option changes, there are no internal prices in portal attachments, the selected gravel or mulch matches the image, and an unauthorized customer cannot retrieve documents. Try an expired COI, a stale tab and a reassigned visit. Check iOS return and refresh after importing.
