# Storm AI operations

## Rollout

The existing Vercel predeploy script creates StormAiReview and StormAiMemory. Regenerate Prisma Client before building. Test against an isolated database and communication sandbox before enabling real customer traffic. No background worker is required. Approved cancellations can trigger Radar cancellation notices.

Use **Storm AI → Reviews & memory** in the Radar browser or the returned review link. Only the initiating user in the same company and effective role can confirm. Use the regular web login, with role preview off. Each proposal expires after 15 minutes. A rejection, failure or interrupted attempt consumes the proposal. For an uncertain result, inspect Radar or the provider before making another request. A delivery acceptance is not proof of delivery. A repeated proposal is a new action. Compare against recent records before approving it.

- Financial records and payroll are read-only for every role and MCP. The proposal registry and dispatcher have no money movement, payment recording, invoice, estimate, contract, price, expense, receipt, pay rate or timecard actions. Old pending financial requests cannot be approved. Staff use the regular Radar screens for these changes.
- Admins, managers and CSRs can request customer changes, scheduling, visit notes, email, SMS, dialer links and office tasks.
- Only administrators can propose staff creation, profile and non-admin role changes, archiving, weekly availability, unpaid TIME_OFF decisions, setup email resends before a password exists, crews and areas. Existing staff login contacts, admins, affiliates, self and system accounts are protected. New hires require manual payroll configuration. Check onboarding and permissions in Employees.
- Admins can request 2–20 changes of one kind. Each item expires independently, is logged and rechecked on confirmation, and can succeed or fail separately. Keep the browser open. Inspect Staff activity before retrying.
- Admin reports support batch lookups. A limited result indicates a 2,001-row candidate window. Narrow the query and use offsets. Duplicate and scheduling flags require human review. Travel distances are straight lines. No background monitoring.
- Technicians and installers can propose notes on accessible visits. Other roles have no Storm AI access.
- Route suggestions use 2–12 mapped visits, fix the first stop and minimize straight-line distance. Check travel time and customer windows before requesting individual moves.
- Each outbound recipient has a review record. Calls open the device dialer. Storm AI does not conduct calls or run ongoing outreach.
- Personal memory is a manually edited preference block of up to 2,000 characters per employee, company and role. It goes to the AI provider with chat and voice instructions. Clear and save to delete. Chat context uses the latest 100 user/assistant messages, four recent image turns and up to 12 tool rounds. The browser can display 250 messages and 100 recent conversations. These are context and display limits. Review records, audit logs, chat messages and private images remain stored beyond those limits. Include them in company retention and offboarding procedures.

## Auth0 setup for the owner

1. In a dedicated Auth0 tenant create an API called Radar MCP with identifier `https://crm.stormsprinklers.com/api/public/storm-mcp`, RS256 signing and a 3,600 second access token lifetime. Add permissions `radar.read` and `radar.propose`. Enable Resource Parameter Compatibility Profile under tenant Settings → Advanced.
2. Create a dedicated regular web application for ChatGPT with authorization code and PKCE S256. Use the exact redirect URI shown by ChatGPT. Limit the connection to the intended owner, turn off public registration and require MFA. Map the Auth0 user ID to the single Radar administrator and company below. Use the provider discovery document to copy issuer and jwks_uri exactly.
3. In Radar production environment settings configure the values below with the enabled flag off until verified. Use the client secret only in ChatGPT's OAuth configuration if required. Never paste it into chat.
4. Once the endpoint is enabled use ChatGPT workspace Settings → Apps → Create and select OAuth with the dedicated client. Scan tools privately and test before sharing. Reports include employee and customer information.

### Automatic renewal

On the Radar MCP API in Auth0, enable Allow Offline Access. On the dedicated ChatGPT application, enable the Refresh Token grant and rotating refresh tokens with finite idle and maximum lifetimes. Retain MFA, PKCE, the one-hour access token limit and the existing client and owner restrictions. Do not add offline_access as a custom API permission.

Radar advertises `offline_access` in both discovery and its authentication challenge. Only Auth0 and ChatGPT handle the refresh token. An existing connection may need fresh OAuth consent. Verify a read succeeds without interaction after the original access token expires. If renewal fails, check Auth0's exchange logs before changing the integration. Refreshing the tool list alone does not renew consent.

## Optional ChatGPT connection

The stateless HTTPS MCP endpoint is disabled by default. It uses a dedicated external OAuth authorization server. It accepts one mapped active Radar administrator only. Never give ChatGPT a Radar password, session cookie, mobile token or database credential.

1. Deploy Radar over HTTPS. Set NEXT_PUBLIC_APP_URL to the canonical origin without a path. The resource identifier and ChatGPT server URL are `https://<radar-host>/api/public/storm-mcp`.
2. Configure an OAuth provider with discovery, authorization code + PKCE S256, MFA and a dedicated ChatGPT client. Register the provider's client with ChatGPT using [OpenAI's authentication guide](https://developers.openai.com/apps-sdk/build/auth/). Use the current redirect URI from ChatGPT. Restrict the grant to the intended owner. Configure resource targeting so the JWT audience matches the full MCP resource URL. Issue RS256 or ES256 access tokens valid for at most one hour with iss, aud, sub, exp, iat, client_id or azp, and a space-separated scope claim. Use radar.read for lookups and add radar.propose for requests. Neither grants approval.
3. Set these server environment variables in the deployment. Keep them out of source control.

| Variable | Value |
| --- | --- |
| STORM_MCP_ISSUER | Exact HTTPS issuer from discovery |
| STORM_MCP_JWKS | Provider's trusted HTTPS jwks_uri |
| STORM_MCP_CLIENT_ID | Dedicated ChatGPT client identifier |
| STORM_MCP_SUBJECT | Stable owner sub at that issuer |
| STORM_MCP_USER_ID | Matching active Radar admin ID |
| STORM_MCP_COMPANY_ID | Matching Radar company ID |
| STORM_MCP_ENABLED | true only after the above are configured |

4. Verify `/.well-known/oauth-protected-resource` advertises the exact resource and issuer. An unauthenticated POST must return 401 with a Bearer challenge. Configure the remote app in ChatGPT with OAuth, sign in and check the consent screen. With radar.read only, verify tools/list excludes all proposals. With both scopes, try a sandbox visit note and reject it in Radar. Verify that the visit did not change. Then approve a fresh sandbox note and confirm it appears only once. No MCP tool can approve a review.
5. Disconnect by disabling STORM_MCP_ENABLED, redeploying and revoking the provider grant. Reject any pending proposals in Radar. Review tool names and outcomes under StormAiAuditLog with model storm-mcp, and review decisions under StormAiReview. The endpoint limits authenticated tool calls to approximately 30 per minute per owner. Apply request-size and abuse limits at the public edge as well.

ChatGPT receives the results of requested lookups. Review organizational data-sharing settings before connecting. The MCP tool list excludes internal chat history and personal memory.

## Google tools for the Radar owner

Refresh the MCP tool list after deployment. Existing scopes and company selection apply.

- `get_google_reviews` reads synced reviews and technician shares without triggering sync or staff notifications. An empty assignment means no recorded credit.
- `get_gbp_analytics` reads profile performance. Use a returned metric key for daily data.
- `get_seo_analytics` reads the connected Search Console property's dashboard, queries, pages, daily data and sitemaps.
- `get_google_posts` reads the company time zone and queue, recent Google posts or company media IDs.
- `propose_google_post` needs radar.propose and separate confirmation in Radar. Select publish_now or schedule. Scheduling requires the returned zone and a future local time such as 2028-07-01T09:30. Use only approved images. Check the queue or Google before retrying any uncertain result.

Scheduled posts depend on the ScheduledGooglePost table and the authenticated Google posts cron. Immediate publication uses the existing local-posts handler.
