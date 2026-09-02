/* POST /api/login  — เข้าสู่ระบบ
   DELETE /api/login — ออกจากระบบ */
import { checkLogin, makeToken, cookieForToken, cookieCleared, json } from "./_lib.js";

export async function onRequestPost({ request, env }){
  if(!env.SESSION_SECRET)
    return json({ error: "ยังไม่ได้ตั้งค่า SESSION_SECRET" }, 500);
  if(!env.AUTH_USER || !env.AUTH_PASS)
    return json({ error: "ยังไม่ได้ตั้งค่า AUTH_USER / AUTH_PASS" }, 500);

  let body;
  try{ body = await request.json(); }
  catch(e){ return json({ error: "ข้อมูลไม่ถูกต้อง" }, 400); }

  const user = checkLogin(env, body.user, body.pass);
  if(!user) return json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, 401);

  const token = await makeToken(env, user);
  return json({ user }, 200, { "Set-Cookie": cookieForToken(token) });
}

export async function onRequestDelete(){
  return json({ ok: true }, 200, { "Set-Cookie": cookieCleared() });
}

export async function onRequest(){
  return json({ error: "ต้องใช้ POST หรือ DELETE" }, 405);
}
