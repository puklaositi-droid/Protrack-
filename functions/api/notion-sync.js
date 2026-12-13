/* POST /api/notion-sync — ส่งทุกงานไป Notion ใหม่ทั้งหมด
   ใช้ครั้งแรกหลังตั้งค่า หรือเมื่อแก้ข้อมูลใน Notion พังแล้วอยากให้ตรงกับ ProTrack */
import { currentUser, hasRedis, getBoard, json } from "./_lib.js";
import { hasNotion, syncToNotion } from "./_notion.js";

export async function onRequestPost({ request, env }){
  if(!(await currentUser(request, env))) return json({ error: "ยังไม่ได้เข้าสู่ระบบ" }, 401);
  if(!hasRedis(env))  return json({ error: "ยังไม่ได้ตั้งค่า Upstash Redis" }, 500);
  if(!hasNotion(env)) return json({ error: "ยังไม่ได้ตั้งค่า NOTION_TOKEN / NOTION_DATA_SOURCE_ID" }, 500);
  try{
    const doc = await getBoard(env);
    return json(await syncToNotion(env, null, doc.data));
  }catch(e){ return json({ error: e.message }, 500); }
}

export async function onRequest(){
  return json({ error: "ต้องใช้ POST" }, 405);
}
