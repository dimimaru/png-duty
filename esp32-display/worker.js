// Standalone read-only snapshot Worker. Never modifies a duty roster.
const CRON = "0 1,9 * * *";
const IMAGE_KEY = "latest.jpg";
function slotAt(timestamp) {
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{
    timeZone:"Asia/Bangkok",year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",hourCycle:"h23"
  }).formatToParts(new Date(timestamp)).map(x=>[x.type,x.value]));
  if(!["08","16"].includes(p.hour)) throw new Error("Not a scheduled Thai handover");
  return {date:p.year+"-"+p.month+"-"+p.day,slot:p.hour==="08"?"am":"pm"};
}
async function capture(env, timestamp) {
  const {date,slot}=slotAt(timestamp);
  const url=new URL(env.PNG_DUTY_URL);
  if(url.protocol!=="https:") throw new Error("HTTPS required");
  url.searchParams.set("display","esp32");
  url.searchParams.set("date",date);
  url.searchParams.set("slot",slot);
  const res=await env.BROWSER.quickAction("screenshot",{
    url:url.href,
    viewport:{width:480,height:320,deviceScaleFactor:1},
    screenshotOptions:{type:"jpeg",quality:90,fullPage:false},
    gotoOptions:{waitUntil:"domcontentloaded",timeout:30000},
    waitForSelector:{selector:'html[data-esp32-ready="true"]',timeout:45000}
  });
  if(!res.ok)throw new Error("Browser screenshot failed: "+res.status);
  const bytes=await res.arrayBuffer();
  const head=new Uint8Array(bytes);
  if(head.length<1000||head[0]!==255||head[1]!==216)throw new Error("Invalid JPEG; previous snapshot retained");
  await env.SNAPSHOTS.put(IMAGE_KEY,bytes,{metadata:{date,slot,updatedAt:new Date().toISOString()}});
}
function authorized(request,env) {
  return typeof env.DISPLAY_TOKEN==="string"&&env.DISPLAY_TOKEN.length>=24&&
    request.headers.get("Authorization")==="Bearer "+env.DISPLAY_TOKEN;
}
export default {
  async scheduled(controller,env,ctx){
    if(controller.cron===CRON)ctx.waitUntil(capture(env,controller.scheduledTime));
  },
  async fetch(request,env){
    const path=new URL(request.url).pathname;
    if(path!=="/duty.jpg")return new Response("Not found",{status:404});
    if(!["GET","HEAD"].includes(request.method))return new Response("Method not allowed",{status:405});
    if(!authorized(request,env))return new Response("Unauthorized",{status:401});
    const {value,metadata}=await env.SNAPSHOTS.getWithMetadata(IMAGE_KEY,{type:"arrayBuffer"});
    if(!value)return new Response("No valid snapshot yet",{status:503,headers:{"Cache-Control":"no-store"}});
    const etag='"'+metadata.date+"-"+metadata.slot+"-"+metadata.updatedAt+'"';
    const headers={"Cache-Control":"private, no-cache","Content-Type":"image/jpeg","ETag":etag,
      "X-Duty-Date":metadata.date,"X-Duty-Slot":metadata.slot,"X-Updated-At":metadata.updatedAt};
    if(request.headers.get("If-None-Match")===etag)return new Response(null,{status:304,headers});
    return new Response(request.method==="HEAD"?null:value,{headers});
  }
};
