/* /api/files — เอกสารแนบของแต่ละงาน เก็บใน Cloudflare R2
   POST   /api/files          multipart: task=<id>, file=<ไฟล์>   → อัปโหลด + บันทึก metadata ลงบอร์ด
   GET    /api/files?key=...  (&dl=1 เพื่อดาวน์โหลด)              → เปิด/ดาวน์โหลดไฟล์
   DELETE /api/files?key=...                                       → ลบไฟล์ + ลบออกจากบอร์ด

   ต้องผูก R2 bucket กับ Pages ชื่อ binding "FILES" (Settings → Bindings → R2 bucket) */
import { currentUser, hasRedis, getBoard, putBoard, json } from "./_lib.js";

const MAX_BYTES = 25 * 1024 * 1024;   // 25 MB ต่อไฟล์
const KEY_RE = /^tasks\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+(\.[A-Za-z0-9]{1,12})?$/;

async function guard(request, env){
  if(!env.SESSION_SECRET) return json({ error: "ยังไม่ได้ตั้งค่า SESSION_SECRET" }, 500);
  if(!hasRedis(env))      return json({ error: "ยังไม่ได้ตั้งค่า Upstash Redis" }, 500);
  if(!env.FILES)          return json({ error: "ยังไม่ได้ผูก R2 bucket (binding ชื่อ FILES)" }, 500);
  const user = await currentUser(request, env);
  if(!user) return json({ error: "ยังไม่ได้เข้าสู่ระบบ" }, 401);
  return user;
}

const rid = () => Date.now().toString(36) + "-" + crypto.randomUUID().replace(/-/g,"").slice(0,8);
function extOf(name){
  const m = /\.([A-Za-z0-9]{1,12})$/.exec(name || "");
  return m ? "." + m[1].toLowerCase() : "";
}
/* ชื่อไฟล์ใน header ต้องเป็น ASCII — ส่งชื่อจริง (ไทยได้) ผ่าน filename* ตาม RFC 5987 */
function disposition(kind, name){
  const ascii = (name || "file").replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name || "file")}`;
}

/* แก้บอร์ดแบบ atomic ฝั่งเซิร์ฟเวอร์ — ไม่ต้องให้หน้าเว็บส่งทั้งบอร์ดกลับมา */
async function patchBoard(env, user, taskId, fn){
  const cur = await getBoard(env);
  const t = cur.data.find(x => x.id === taskId);
  if(!t) return null;
  t.files = Array.isArray(t.files) ? t.files : [];
  fn(t);
  const doc = { rev: cur.rev + 1, data: cur.data, savedBy: user, savedAt: new Date().toISOString() };
  await putBoard(env, doc);
  return { rev: doc.rev, savedBy: doc.savedBy, savedAt: doc.savedAt, files: t.files };
}

export async function onRequestPost({ request, env }){
  const user = await guard(request, env);
  if(user instanceof Response) return user;

  let form;
  try{ form = await request.formData(); }
  catch(e){ return json({ error: "ต้องส่งเป็น multipart/form-data" }, 400); }

  const taskId = String(form.get("task") || "").trim();
  const file = form.get("file");
  if(!/^[A-Za-z0-9_-]+$/.test(taskId)) return json({ error: "task id ไม่ถูกต้อง" }, 400);
  if(!(file instanceof File) || !file.size) return json({ error: "ไม่พบไฟล์" }, 400);
  if(file.size > MAX_BYTES) return json({ error: "ไฟล์ใหญ่เกิน 25 MB" }, 413);

  const key = `tasks/${taskId}/${rid()}${extOf(file.name)}`;
  const type = file.type || "application/octet-stream";
  try{
    /* อ่านเป็น buffer ก่อน — R2 ต้องรู้ขนาดล่วงหน้า (ไฟล์ ≤25 MB อยู่ในหน่วยความจำได้) */
    await env.FILES.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: type, contentDisposition: disposition("inline", file.name) },
      customMetadata: { name: file.name, task: taskId, by: user }
    });
    const entry = { key, name: file.name, size: file.size, type,
                    at: new Date().toISOString(), by: user };
    const res = await patchBoard(env, user, taskId, t => { t.files.push(entry); });
    if(!res){ await env.FILES.delete(key); return json({ error: "ไม่พบงานนี้ในบอร์ด" }, 404); }
    return json(Object.assign({ file: entry }, res));
  }catch(e){ return json({ error: e.message }, 500); }
}

export async function onRequestGet({ request, env }){
  const user = await guard(request, env);
  if(user instanceof Response) return user;
  const url = new URL(request.url);
  const key = url.searchParams.get("key") || "";
  if(!KEY_RE.test(key)) return json({ error: "key ไม่ถูกต้อง" }, 400);
  try{
    const obj = await env.FILES.get(key);
    if(!obj) return json({ error: "ไม่พบไฟล์" }, 404);
    const name = (obj.customMetadata && obj.customMetadata.name) || key.split("/").pop();
    const h = new Headers();
    obj.writeHttpMetadata(h);
    h.set("etag", obj.httpEtag);
    h.set("Cache-Control", "private, max-age=3600");
    h.set("Content-Disposition", disposition(url.searchParams.get("dl") ? "attachment" : "inline", name));
    if(!h.get("Content-Type")) h.set("Content-Type", "application/octet-stream");
    h.set("X-Content-Type-Options", "nosniff");
    return new Response(obj.body, { headers: h });
  }catch(e){ return json({ error: e.message }, 500); }
}

export async function onRequestDelete({ request, env }){
  const user = await guard(request, env);
  if(user instanceof Response) return user;
  const key = new URL(request.url).searchParams.get("key") || "";
  if(!KEY_RE.test(key)) return json({ error: "key ไม่ถูกต้อง" }, 400);
  const taskId = key.split("/")[1];
  try{
    await env.FILES.delete(key);
    const res = await patchBoard(env, user, taskId, t => { t.files = t.files.filter(f => f.key !== key); });
    return json(Object.assign({ ok: true }, res || {}));
  }catch(e){ return json({ error: e.message }, 500); }
}

export async function onRequest(){
  return json({ error: "ต้องใช้ POST, GET หรือ DELETE" }, 405);
}
