import { assertEquals } from "jsr:@std/assert@1.0.14";
import { buildPushMessage, isAllowedPushEndpoint } from "./push-utils.ts";
Deno.test("accepts HTTPS push service endpoints and rejects arbitrary hosts",()=>{
  assertEquals(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/x"),true);
  assertEquals(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"),true);
  assertEquals(isAllowedPushEndpoint("https://web.push.apple.com/x"),true);
  assertEquals(isAllowedPushEndpoint("http://fcm.googleapis.com/x"),false);
  assertEquals(isAllowedPushEndpoint("https://127.0.0.1/admin"),false);
  assertEquals(isAllowedPushEndpoint("https://attacker.example/push"),false);
});
Deno.test("formats event messages and deep links",()=>{
  const m=buildPushMessage({id:"row-1",kind:"event",payload:{event:{id:"e1",type:"goal",player:"Rossi",team:"home",min:"34"},match:{home:"ASD Sant'Albino Terme"},path:"index.html?view=live&pushTab=cron"}},"https://example.github.io/santa/");
  assertEquals(m.title,"GOOOL! Rete!");
  assertEquals(m.body,"34′ · Rossi · ASD Sant'Albino Terme");
  assertEquals(m.url,"https://example.github.io/santa/index.html?view=live&pushTab=cron");
  assertEquals(m.tag,"santalive-row-1");
});
Deno.test("formats the MVP announcement as a match event",()=>{
  const m=buildPushMessage({id:"m",kind:"event",payload:{event:{type:"mvp",player:"Rossi",team:"home",votes:8},match:{home:"ASD Sant'Albino Terme"}}},"https://example.com/");
  assertEquals(m.title,"Migliore in campo");
  assertEquals(m.body,"Rossi · 8 voti · ASD Sant'Albino Terme");
});
Deno.test("separates convocati and formations announcements",()=>{
  assertEquals(buildPushMessage({id:"c",kind:"convocati",payload:{path:"index.html#convocati"}},"https://example.com/").title,"Convocati pubblicati");
  assertEquals(buildPushMessage({id:"f",kind:"formazioni",payload:{path:"index.html#formazioni"}},"https://example.com/").title,"Formazioni ufficiali");
});
