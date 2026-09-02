/* ProTrack — auth + Upstash Redis (Cloudflare Pages Functions)
   ไม่มี dependency ใช้ Web Crypto กับ fetch ที่ runtime มีให้อยู่แล้ว */

export const COOKIE = "pt_session";
const MAX_AGE = 60 * 60 * 24 * 30;          // 30 วัน
const BOARD_KEY = "protrack:board";

/* ---------- base64url ---------- */
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64u(bytes){
  let s = "";
  for(const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function unb64u(str){
  const s = str.replace(/-/g,"+").replace(/_/g,"/") + "=".repeat((4 - str.length % 4) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ---------- HMAC ---------- */
async function key(secret){
  return crypto.subtle.importKey("raw", enc.encode(secret),
    { name:"HMAC", hash:"SHA-256" }, false, ["sign","verify"]);
}
async function sign(secret, msg){
  const sig = await crypto.subtle.sign("HMAC", await key(secret), enc.encode(msg));
  return b64u(new Uint8Array(sig));
}
/* เทียบแบบเวลาคงที่ กัน timing attack */
function safeEqual(a, b){
  if(a.length !== b.length) return false;
  let diff = 0;
  for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ---------- session token ---------- */
export async function makeToken(env, user){
  const payload = b64u(enc.encode(JSON.stringify({
    u: user, exp: Math.floor(Date.now()/1000) + MAX_AGE
  })));
  return payload + "." + await sign(env.SESSION_SECRET, payload);
}

export async function readToken(env, token){
  if(!token || !env.SESSION_SECRET) return null;
  const dot = token.lastIndexOf(".");
  if(dot < 1) return null;
  const payload = token.slice(0, dot), sig = token.slice(dot+1);
  if(!safeEqual(sig, await sign(env.SESSION_SECRET, payload))) return null;
  try{
    const j = JSON.parse(dec.decode(unb64u(payload)));
    if(!j.exp || j.exp < Math.floor(Date.now()/1000)) return null;
    return j;
  }catch(e){ return null; }
}

/* ---------- cookie ---------- */
export function readCookie(request, name){
  const raw = request.headers.get("Cookie") || "";
  for(const part of raw.split(";")){
    const i = part.indexOf("=");
    if(i < 0) continue;
    if(part.slice(0,i).trim() === name) return decodeURIComponent(part.slice(i+1).trim());
  }
  return null;
}
export function setCookie(value, maxAge){
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export const cookieForToken = t => setCookie(t, MAX_AGE);
export const cookieCleared  = () => setCookie("", 0);

/* ---------- ใครล็อกอินอยู่ ---------- */
export async function currentUser(request, env){
  const s = await readToken(env, readCookie(request, COOKIE));
  return s ? s.u : null;
}

/* ---------- ตรวจรหัสผ่าน ---------- */
export function checkLogin(env, user, pass){
  const u = (env.AUTH_USER || "").trim();
  const p = env.AUTH_PASS || "";
  if(!u || !p) return null;
  if(String(user||"").trim().toLowerCase() !== u.toLowerCase()) return null;
  if(!safeEqual(String(pass||""), p)) return null;
  return u;
}

/* ---------- Upstash Redis (REST) ----------
   รับได้ทั้งชื่อ KV_REST_API_* (ตามคู่มือ) และ UPSTASH_REDIS_REST_* */
function redisConf(env){
  const url   = env.KV_REST_API_URL   || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return (url && token) ? { url: url.replace(/\/+$/,""), token } : null;
}
export const hasRedis = env => !!redisConf(env);

async function redis(env, command){
  const c = redisConf(env);
  if(!c) throw new Error("ยังไม่ได้ตั้งค่า Upstash Redis");
  const r = await fetch(c.url, {
    method: "POST",
    headers: { "Authorization": "Bearer " + c.token, "Content-Type": "application/json" },
    body: JSON.stringify(command)
  });
  if(!r.ok) throw new Error("Redis " + r.status + ": " + (await r.text()).slice(0,200));
  const j = await r.json();
  if(j.error) throw new Error("Redis: " + j.error);
  return j.result;
}

const EMPTY = { rev: 0, data: [], savedBy: null, savedAt: null };

export async function getBoard(env){
  const raw = await redis(env, ["GET", BOARD_KEY]);
  if(!raw) return EMPTY;
  try{
    const doc = JSON.parse(raw);
    return {
      rev: doc.rev || 0,
      data: Array.isArray(doc.data) ? doc.data : [],
      savedBy: doc.savedBy || null,
      savedAt: doc.savedAt || null
    };
  }catch(e){ return EMPTY; }
}

export async function putBoard(env, doc){
  await redis(env, ["SET", BOARD_KEY, JSON.stringify(doc)]);
  return doc;
}

/* ---------- ตอบกลับ ---------- */
export function json(body, status, headers){
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }, headers || {})
  });
}
