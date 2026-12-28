import test from "node:test";
import assert from "node:assert/strict";
import { mcpConfig, mcpIdentity, radarGrant } from "../mcp";
import { GET as discovery } from "@/app/.well-known/oauth-protected-resource/route";

test("offline access only requests renewal and never changes Radar permissions", () => {
  assert.equal(radarGrant("openid email offline_access"), null);
  assert.equal(radarGrant("radar.propose offline_access"), null);
  assert.deepEqual(radarGrant("offline_access radar.read"), { propose: false });
  assert.deepEqual(radarGrant("radar.read"), { propose: false });
  assert.deepEqual(radarGrant("radar.read radar.propose offline_access"), { propose: true });
  assert.deepEqual(radarGrant("radar.read radar.propose"), { propose: true });
});

test("MCP fails closed until configured and rejects cookies and invalid bearer tokens",async()=>{
  const old={...process.env};
  try {
    delete process.env.STORM_MCP_ENABLED;
    assert.equal(mcpConfig(),null);
    Object.assign(process.env,{
      STORM_MCP_ENABLED:"true",NEXT_PUBLIC_APP_URL:"https://radar.invalid",
      STORM_MCP_ISSUER:"https://issuer.invalid", STORM_MCP_SUBJECT:"owner",
      STORM_MCP_USER_ID:"staff",STORM_MCP_COMPANY_ID:"org",STORM_MCP_CLIENT_ID:"client"
    });
    delete process.env.STORM_MCP_JWKS;
    assert.equal(mcpConfig(),null);
    process.env.STORM_MCP_JWKS="https://issuer.invalid/jwks";
    const config=mcpConfig();
    assert.ok(config);
    assert.equal(config.resource,"https://radar.invalid/api/public/storm-mcp");
    const metadata = await (await discovery()).json();
    assert.equal(metadata.resource, config.resource);
    assert.deepEqual(metadata.scopes_supported, ["radar.read", "radar.propose", "offline_access"]);
    for (const headers of [{cookie:"session=test"},{authorization:"Bearer invalid"}]) {
      assert.equal(await mcpIdentity(new Request(config.resource,{headers}),config),null);
    }
    process.env.NEXT_PUBLIC_APP_URL="https://radar.invalid/path";
    assert.equal(mcpConfig(),null);
    process.env.NEXT_PUBLIC_APP_URL="http://radar.invalid";
    assert.equal(mcpConfig(),null);
  } finally {
    for(const key of Object.keys(process.env)) if(!(key in old)) delete process.env[key];
    Object.assign(process.env,old);
  }
});
