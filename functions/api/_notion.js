/* ProTrack → Notion (ทางเดียว)
   ProTrack เป็นข้อมูลหลัก ส่วน Notion เป็นบอร์ดภาพรวม
   - หาแถวใน Notion ด้วยฟิลด์ "ProTrack ID"
   - เขียนเฉพาะฟิลด์ที่มาจาก ProTrack: Task Name, Progress %, Status, Due Date, Owners, Notes, URL
   - Phase / Priority / Assignee กรอกใน Notion ได้อิสระ sync ไม่แตะ
   - Status ที่ตั้งใน Notion เป็น Blocked หรือ Backlog จะคงไว้ จนกว่างานจะถึง 100%
   - งานที่ลบใน ProTrack → ย้ายแถวใน Notion ไปถังขยะ (กู้คืนได้)
   ต้องตั้ง env: NOTION_TOKEN (Secret), NOTION_DATA_SOURCE_ID
   ไม่ตั้ง = ปิด sync เงียบๆ บอร์ดทำงานตามปกติ */

const API = "https://api.notion.com/v1";
const VERSION = "2025-09-03";
const KEEP_STATUS = ["Blocked", "Backlog"];

export const hasNotion = env => !!(env.NOTION_TOKEN && env.NOTION_DATA_SOURCE_ID);

async function notion(env, method, path, body){
  for(let attempt = 0; attempt < 3; attempt++){
    const r = await fetch(API + path, {
      method,
      headers: {
        "Authorization": "Bearer " + env.NOTION_TOKEN,
        "Notion-Version": VERSION,
        "Content-Type": "application/json"
      },
      body: body ? JSON.stringify(body) : undefined
    });
    if(r.status === 429){                       // rate limit ~3 req/s
      const wait = Number(r.headers.get("Retry-After")) || 1;
      await new Promise(res => setTimeout(res, wait * 1000));
      continue;
    }
    if(!r.ok) throw new Error("Notion " + r.status + ": " + (await r.text()).slice(0, 300));
    return r.json();
  }
  throw new Error("Notion: rate limited");
}

const text = s => [{ type: "text", text: { content: String(s || "").slice(0, 2000) } }];

function statusFor(pct){
  if(pct >= 100) return "Done";
  if(pct > 0)    return "In Progress";
  return "To Do";
}

function notesText(t){
  const lines = (t.notes || []).map(n => "• " + (Array.isArray(n) ? n[0] : n));
  const log = (t.log || []).slice(-3).map(l => "[" + (l.date || "") + "] " + (l.text || "") + (l.by ? " — " + l.by : ""));
  if(log.length) lines.push("", "ติดตามล่าสุด:", ...log);
  if((t.files || []).length) lines.push("", "ไฟล์แนบใน ProTrack: " + t.files.length + " ไฟล์");
  return lines.join("\n");
}

function props(env, t, currentStatus){
  const pct = Math.max(0, Math.min(100, Number(t.pct) || 0));
  let status = statusFor(pct);
  if(pct < 100 && KEEP_STATUS.includes(currentStatus)) status = currentStatus;
  const owners = [...new Set((t.owners || []).map(o => String(o.n || "").trim()).filter(Boolean))]
    .map(name => ({ name: name.replace(/,/g, " ") }));
  const base = (env.PUBLIC_URL || "https://protrack.polarbearing.net").replace(/\/+$/, "");
  return {
    "Task Name":   { title: text(t.title) },
    "ProTrack ID": { rich_text: text(t.id) },
    "Progress %":  { number: pct / 100 },
    "Status":      { select: { name: status } },
    "Due Date":    { date: t.deadline ? { start: t.deadline } : null },
    "Owners":      { multi_select: owners },
    "Notes":       { rich_text: text(notesText(t)) },
    "URL":         { url: base + "/#" + encodeURIComponent(t.id) }
  };
}

/* แถวทั้งหมดที่มี ProTrack ID → Map(id → {pageId, status}) */
async function existingRows(env){
  const map = new Map();
  let cursor;
  do{
    const res = await notion(env, "POST", "/data_sources/" + env.NOTION_DATA_SOURCE_ID + "/query", {
      filter: { property: "ProTrack ID", rich_text: { is_not_empty: true } },
      start_cursor: cursor, page_size: 100
    });
    for(const p of res.results){
      const id = (p.properties["ProTrack ID"]?.rich_text || []).map(x => x.plain_text).join("");
      if(id) map.set(id, { pageId: p.id, status: p.properties["Status"]?.select?.name || null });
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  }while(cursor);
  return map;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* oldData = null → sync ทุกงาน (ใช้ครั้งแรกหรือกู้ข้อมูล) */
export async function syncToNotion(env, oldData, newData){
  if(!hasNotion(env)) return { skipped: true };
  const before = new Map((oldData || []).map(t => [t.id, t]));
  const after  = new Map((newData || []).map(t => [t.id, t]));

  const changed = [...after.values()].filter(t => t.id && (!oldData || !same(before.get(t.id), t)));
  const removed = [...before.keys()].filter(id => !after.has(id));
  if(!changed.length && !removed.length) return { created: 0, updated: 0, trashed: 0 };

  const rows = await existingRows(env);
  const out = { created: 0, updated: 0, trashed: 0, errors: [] };

  for(const t of changed){
    try{
      const row = rows.get(t.id);
      if(row){
        await notion(env, "PATCH", "/pages/" + row.pageId, { properties: props(env, t, row.status) });
        out.updated++;
      }else{
        await notion(env, "POST", "/pages", {
          parent: { type: "data_source_id", data_source_id: env.NOTION_DATA_SOURCE_ID },
          properties: props(env, t, null)
        });
        out.created++;
      }
    }catch(e){ out.errors.push(t.id + ": " + e.message); }
  }
  for(const id of removed){
    const row = rows.get(id);
    if(!row) continue;
    try{
      await notion(env, "PATCH", "/pages/" + row.pageId, { in_trash: true });
      out.trashed++;
    }catch(e){ out.errors.push(id + ": " + e.message); }
  }
  if(out.errors.length) console.error("Notion sync errors", out.errors);
  return out;
}
