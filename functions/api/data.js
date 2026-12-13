/* GET /api/data — อ่านบอร์ด
   PUT /api/data — บันทึกบอร์ด (ตรวจ rev กันเขียนทับ) */
import { currentUser, hasRedis, getBoard, putBoard, json } from "./_lib.js";
import { syncToNotion } from "./_notion.js";

async function guard(request, env){
  if(!env.SESSION_SECRET) return json({ error: "ยังไม่ได้ตั้งค่า SESSION_SECRET" }, 500);
  if(!hasRedis(env))      return json({ error: "ยังไม่ได้ตั้งค่า Upstash Redis" }, 500);
  const user = await currentUser(request, env);
  if(!user) return json({ error: "ยังไม่ได้เข้าสู่ระบบ" }, 401);
  return user;
}

export async function onRequestGet({ request, env }){
  const user = await guard(request, env);
  if(user instanceof Response) return user;
  try{
    const doc = await getBoard(env);
    return json(doc);
  }catch(e){ return json({ error: e.message }, 500); }
}

export async function onRequestPut({ request, env, waitUntil }){
  const user = await guard(request, env);
  if(user instanceof Response) return user;

  let body;
  try{ body = await request.json(); }
  catch(e){ return json({ error: "ข้อมูลไม่ถูกต้อง" }, 400); }
  if(!Array.isArray(body.data)) return json({ error: "data ต้องเป็น array" }, 400);

  try{
    const cur = await getBoard(env);
    const sent = Number(body.rev) || 0;

    /* คนอื่นบันทึกไปก่อนแล้ว — ไม่เขียนทับ ให้หน้าเว็บโหลดของใหม่ */
    if(cur.rev !== sent)
      return json({ error: "ข้อมูลชนกัน", rev: cur.rev, savedBy: cur.savedBy, savedAt: cur.savedAt }, 409);

    const doc = {
      rev: cur.rev + 1,
      data: body.data,
      savedBy: user,
      savedAt: new Date().toISOString()
    };
    await putBoard(env, doc);

    /* ส่งงานที่เปลี่ยนไป Notion เบื้องหลัง ไม่ให้หน้าเว็บต้องรอ */
    waitUntil(syncToNotion(env, cur.data, doc.data).catch(e => console.error("Notion sync", e)));

    return json({ rev: doc.rev, savedBy: doc.savedBy, savedAt: doc.savedAt });
  }catch(e){ return json({ error: e.message }, 500); }
}

export async function onRequest(){
  return json({ error: "ต้องใช้ GET หรือ PUT" }, 405);
}
