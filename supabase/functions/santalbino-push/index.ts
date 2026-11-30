import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import webpush from "npm:web-push@3.6.7";
import { buildPushMessage, isAllowedPushEndpoint } from "./push-utils.ts";

const PUBLIC_BASE_URL="https://asdsantalbinocalcio1986-lang.github.io/santalbino-live/";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type,x-santalive-dispatch-secret","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
function equalSecret(a:string,b:string){if(!a||!b||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
async function hash(value:string){const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("")}
function admin(){const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(!url||!key)throw new Error("Database push not configured");return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})}
function validSub(sub:Record<string,unknown>){const keys=sub.keys&&typeof sub.keys==="object"?sub.keys as Record<string,unknown>:{};return isAllowedPushEndpoint(sub.endpoint)&&typeof keys.p256dh==="string"&&keys.p256dh.length>=40&&keys.p256dh.length<=200&&typeof keys.auth==="string"&&keys.auth.length>=16&&keys.auth.length<=100}

async function subscribe(body:Record<string,unknown>){
  const sub=body.subscription&&typeof body.subscription==="object"?body.subscription as Record<string,unknown>:{};
  const token=typeof body.ownerToken==="string"?body.ownerToken:"";
  if(!validSub(sub)||token.length<50||token.length>200)return json({error:"Sottoscrizione non valida."},400);
  const keys=sub.keys as Record<string,string>,db=admin();
  const {error}=await db.from("santalbino_push_subscriptions").upsert({
    endpoint:String(sub.endpoint),p256dh:keys.p256dh,auth:keys.auth,owner_token_hash:await hash(token),
    user_agent:String(body.userAgent||"").slice(0,200),updated_at:new Date().toISOString()
  },{onConflict:"endpoint"});
  if(error){console.error("Push subscription save:",error.code||"database_error");return json({error:"Non è stato possibile salvare l'iscrizione."},500)}
  return json({ok:true});
}
async function unsubscribe(body:Record<string,unknown>){
  const endpoint=body.endpoint,token=typeof body.ownerToken==="string"?body.ownerToken:"";
  if(!isAllowedPushEndpoint(endpoint)||token.length<50||token.length>200)return json({error:"Richiesta di disattivazione non valida."},400);
  const {error}=await admin().from("santalbino_push_subscriptions").delete().eq("endpoint",endpoint).eq("owner_token_hash",await hash(token));
  if(error){console.error("Push subscription removal:",error.code||"database_error");return json({error:"Non è stato possibile disattivare l'iscrizione."},500)}
  return json({ok:true});
}
function configureVapid(){
  const pub=Deno.env.get("PUSH_VAPID_PUBLIC_KEY")||"",priv=Deno.env.get("PUSH_VAPID_PRIVATE_KEY")||"";
  if(!pub||!priv)return false;
  webpush.setVapidDetails(Deno.env.get("PUSH_VAPID_SUBJECT")||PUBLIC_BASE_URL,pub,priv);
  return true;
}
async function dispatch(limit:number){
  if(!configureVapid())return json({error:"Chiavi VAPID non configurate."},503);
  const db=admin(),now=new Date().toISOString(),stale=new Date(Date.now()-120000).toISOString();
  await db.from("santalbino_push_outbox").update({status:"pending",updated_at:now}).eq("status","sending").lt("updated_at",stale);
  const {data:rows,error}=await db.from("santalbino_push_outbox").select("id,kind,payload,attempt_count").eq("status","pending").order("created_at").limit(Math.max(1,Math.min(50,limit)));
  if(error)throw new Error("Unable to read push queue");
  const {data:subs,error:subError}=await db.from("santalbino_push_subscriptions").select("endpoint,p256dh,auth");
  if(subError)throw new Error("Unable to read push subscriptions");
  let sent=0,failed=0;
  for(const row of rows||[]){
    const {data:claim,error:claimError}=await db.from("santalbino_push_outbox").update({
      status:"sending",attempt_count:Number(row.attempt_count||0)+1,updated_at:new Date().toISOString()
    }).eq("id",row.id).eq("status","pending").select("id,kind,payload,attempt_count").maybeSingle();
    if(claimError||!claim)continue;
    const message=buildPushMessage(claim,PUBLIC_BASE_URL);let failures=0;
    for(const sub of subs||[]){
      try{
        await webpush.sendNotification({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth}},JSON.stringify(message),{TTL:300,urgency:"high"});
      }catch(error){
        const status=Number((error as {statusCode?:number})?.statusCode||0);
        if(status===404||status===410)await db.from("santalbino_push_subscriptions").delete().eq("endpoint",sub.endpoint);
        else failures++;
      }
    }
    if(failures){
      const terminal=Number(claim.attempt_count||1)>=5;
      await db.from("santalbino_push_outbox").update({status:terminal?"failed":"pending",last_error:"Uno o più invii push non riusciti.",updated_at:new Date().toISOString()}).eq("id",claim.id);
      failed++;
    }else{
      await db.from("santalbino_push_outbox").update({status:"sent",last_error:"",sent_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",claim.id);
      sent++;
    }
  }
  return json({ok:true,sent,failed,subscriptions:(subs||[]).length});
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(req.method!=="POST")return json({error:"Metodo non consentito."},405);
  let body:Record<string,unknown>;
  try{const parsed=await req.json();if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return json({error:"Richiesta non valida."},400);body=parsed as Record<string,unknown>}
  catch{return json({error:"JSON non valido."},400)}
  const action=String(body.action||"");
  const origin=req.headers.get("origin")||"";
  if(["subscribe","unsubscribe","public-key"].includes(action) && origin!=="https://asdsantalbinocalcio1986-lang.github.io") return json({error:"Origine non autorizzata."},403);
  try{
    switch(action){
      case "public-key":{
        const publicKey=Deno.env.get("PUSH_VAPID_PUBLIC_KEY")||"";
        return publicKey?json({publicKey}):json({error:"Servizio notifiche non ancora configurato."},503);
      }
      case "subscribe":return await subscribe(body);
      case "unsubscribe":return await unsubscribe(body);
      case "dispatch_pending":{
        const expected=Deno.env.get("PUSH_DISPATCH_SECRET")||"",received=req.headers.get("x-santalive-dispatch-secret")||"";
        if(!equalSecret(expected,received))return json({error:"Non autorizzato."},401);
        return await dispatch(Number(body.limit||30));
      }
      default:return json({error:"Azione non riconosciuta."},400);
    }
  }catch(error){console.error("SANTA Live push:",error instanceof Error?error.message:"unknown_error");return json({error:"Operazione notifiche non riuscita."},500)}
});
