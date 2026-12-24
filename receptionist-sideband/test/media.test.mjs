import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";

test("one minute of Twilio packets fits while packet floods remain bounded", {timeout:15000}, async t=>{
  const server=spawn(process.execPath,["dist/index.js"],{
    env:{...process.env,PORT:"18739",CRM_BASE_URL:"http://127.0.0.1:1",OPENAI_API_KEY:"test"}
  });
  t.after(()=>server.kill());
  for await (const chunk of server.stdout) {
    if (!chunk.toString().includes("listening")) continue;
    const ws=new WebSocket("ws://127.0.0.1:18739/twilio/media");
    t.after(()=>ws.terminate());
    await once(ws,"open");
    // No start event or credentials. Exercise the actual packet limiter
    // within the five second handshake deadline, without external services.
    const frame=JSON.stringify({event:"media",media:{payload:""}});
    for(let i=0;i<3000;i++) ws.send(frame);
    ws.send(JSON.stringify({event:"mark"}));
    ws.ping();
    await once(ws,"pong");
    assert.equal(ws.readyState,WebSocket.OPEN);
    const closed=once(ws,"close");
    for(let i=0;i<3001;i++) ws.send(frame);
    const [code,reason]=await closed;
    assert.equal(code,1008);
    assert.equal(reason.toString(),"Message rate exceeded");
    return;
  }
  assert.fail("Voice bridge failed to start");
});
