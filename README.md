# ProTrack — Polar Bear

ระบบติดตามงานและความคืบหน้า ใช้ร่วมกันทั้งทีม
Cloudflare Pages + Pages Functions + Upstash Redis + Cloudflare R2 · ฟรีทั้งหมด · ไม่มี dependency ให้ติดตั้ง

```
protrack/
├── index.html              หน้าเว็บทั้งหมด
├── calendar.html           มุมมองปฏิทิน
├── functions/api/
│   ├── _lib.js             auth + ต่อ Upstash Redis
│   ├── login.js            POST เข้าสู่ระบบ / DELETE ออกจากระบบ
│   ├── data.js             GET อ่านบอร์ด / PUT บันทึกบอร์ด
│   └── files.js            เอกสารแนบ — POST อัปโหลด / GET เปิด / DELETE ลบ (เก็บใน R2)
├── .env.example
└── .gitignore
```

---

## 1. push ขึ้น GitHub

repo จะตั้งเป็น **private** ก็ได้ Cloudflare อ่านได้ปกติ

```bash
cd protrack
git init
git add -A
git commit -m "ProTrack — ระบบติดตามงาน Polar Bear"
git branch -M main
git remote add origin https://github.com/<ชื่อบัญชี>/protrack.git
git push -u origin main
```

## 2. สร้างฐานข้อมูล Upstash

1. สมัครที่ upstash.com (ฟรี ไม่ต้องผูกบัตร)
2. **Create Database → Redis** → region เลือก **Singapore** (ใกล้ไทยสุด)
3. เปิดแท็บ **REST API** คัดลอกสองค่านี้เก็บไว้:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

แพลนฟรีให้ 500,000 คำสั่ง/เดือน ทีมขนาดนี้ใช้ไม่ถึงเศษเสี้ยว

## 3. เชื่อม Cloudflare Pages

dash.cloudflare.com → **Workers & Pages → Create → Pages → Connect to Git** → เลือก repo `protrack`

ตั้งค่า build:

| ช่อง | ค่า |
|---|---|
| Framework preset | None |
| Build command | เว้นว่าง |
| Build output directory | `/` |

Cloudflare จะเจอโฟลเดอร์ `functions/` เองและสร้าง route `/api/login` กับ `/api/data` ให้อัตโนมัติ

## 4. ตั้ง Environment Variables

Settings → **Environment variables** → Production → เพิ่ม 5 ตัว

| ชื่อ | ค่า | ประเภท |
|---|---|---|
| `AUTH_USER` | `Admin` | Text |
| `AUTH_PASS` | `Admin` | Text |
| `SESSION_SECRET` | ผลจาก `openssl rand -hex 32` | **Secret** |
| `KV_REST_API_URL` | URL จาก Upstash | Text |
| `KV_REST_API_TOKEN` | Token จาก Upstash | **Secret** |

แล้วกด **Retry deployment** หนึ่งครั้งให้ค่าใหม่มีผล (env ที่เพิ่มทีหลังไม่เข้า build เดิม)

## 4.5 เอกสารแนบ — สร้าง R2 bucket แล้วผูกกับ Pages

ไฟล์ที่อัปโหลดในแต่ละงานเก็บใน **Cloudflare R2** (ฟรี 10 GB, ไม่คิดค่า egress)
ส่วนรายชื่อไฟล์ (ชื่อ ขนาด ใครอัป) เก็บในบอร์ดเดียวกับข้อมูลงานใน Redis

1. dash.cloudflare.com → **R2 Object Storage → Create bucket** → ชื่อ `protrack-files` → location เลือก **APAC**
   (ครั้งแรก Cloudflare จะให้ผูกบัตรเพื่อเปิดใช้ R2 แต่ไม่คิดเงินถ้าไม่เกินโควตาฟรี)
2. กลับมาที่ Pages project → **Settings → Bindings → Add → R2 bucket**

   | ช่อง | ค่า |
   |---|---|
   | Variable name | `FILES` |
   | R2 bucket | `protrack-files` |

3. กด **Retry deployment** หนึ่งครั้ง

ไม่ต้องตั้ง env เพิ่ม โค้ดใน `functions/api/files.js` เรียก `env.FILES` ตรง ๆ
ถ้าเห็น **"ยังไม่ได้ผูก R2 bucket (binding ชื่อ FILES)"** ตอนอัปโหลด แปลว่ายังไม่ได้ทำข้อ 2–3

- จำกัดไฟล์ละ 25 MB · อัปโหลดได้ทีละหลายไฟล์ · ลากไฟล์มาวางได้
- ไฟล์เปิดได้เฉพาะคนที่ล็อกอินแล้วเท่านั้น (ผ่าน `/api/files?key=...` ไม่ได้เปิด bucket เป็นสาธารณะ)
- ลบไฟล์ = ลบออกจาก R2 จริง กู้คืนไม่ได้

## 5. Map domain — protrack.polarbearing.net

Pages project → **Custom domains → Set up a domain** → ใส่ `protrack.polarbearing.net`

- ถ้า `polarbearing.net` อยู่บน Cloudflare อยู่แล้ว → กดยืนยัน จบเลย DNS ตั้งให้อัตโนมัติ
- ถ้าอยู่ที่อื่น → ไปตั้ง CNAME ที่ผู้ให้บริการโดเมน:

  | Type  | Name       | Value                      |
  |-------|------------|----------------------------|
  | CNAME | `protrack` | `<ชื่อโปรเจกต์>.pages.dev` |

HTTPS ออกให้อัตโนมัติ รอ 5–15 นาที

## 6. ตรวจว่าใช้ได้

เปิด `https://protrack.polarbearing.net` ควรเจอหน้า login (ไม่ใช่หน้าบอร์ดเลย)
เข้าด้วย `Admin` / `Admin` → แก้ % สักงาน → เปิดจากอีกเครื่อง ต้องเห็นค่าที่แก้

ถ้าเจอ **"ยังไม่ได้ตั้งค่า Upstash Redis"** แปลว่า env ยังไม่เข้า — กด Retry deployment อีกครั้ง

---

## แก้ปัญหาที่เจอบ่อย

| อาการ | สาเหตุ |
|---|---|
| เปิดมาเจอบอร์ดเลยไม่ต้อง login | Functions ไม่ถูก deploy — เช็คว่า Build output directory เป็น `/` ไม่ใช่ `dist` |
| login ผ่านแต่ข้อมูลไม่บันทึก | `KV_REST_API_*` ผิดหรือยังไม่ retry deployment |
| ล็อกอินแล้วเด้งออกทันที | ยังไม่ได้ตั้ง `SESSION_SECRET` |
| อัปโหลดไฟล์ไม่ได้ "ยังไม่ได้ผูก R2 bucket" | ยังไม่ได้เพิ่ม R2 binding ชื่อ `FILES` หรือยังไม่ retry deployment |

---

## ความปลอดภัย — อ่านก่อนใช้จริง

**Admin / Admin แทบไม่ได้ป้องกันอะไร** ใครเดาก็เข้าได้ครั้งแรก ใช้ชั่วคราวได้
แต่ก่อนใส่ข้อมูลที่แพ้ไม่ได้ ควรทำอย่างน้อยข้อหนึ่ง:

- เปลี่ยน `AUTH_PASS` เป็นรหัสยาว ๆ — แก้ env แล้ว redeploy พอ ไม่ต้องแตะโค้ด
- หรือเปิด **Cloudflare Access** (Zero Trust ฟรีถึง 50 คน) กันอีกชั้นหน้าเว็บทั้งหมด

ระยะถัดไปที่จะทำ login แยกคน: โครงสร้าง session รองรับหลาย user อยู่แล้ว
แก้แค่ `checkLogin()` ใน `functions/api/_lib.js` ให้อ่านรายชื่อผู้ใช้จาก Redis แทน env ตัวเดียว
ส่วนที่เหลือ (token, cookie, การบันทึกว่าใครแก้) ใช้ได้เลยไม่ต้องรื้อ

**เอาออกจากไฟล์แล้ว:** IP และรหัสผ่านของระบบ AI Automation (`72.61.215.216:3000`)
ที่เคยอยู่ในรายการงานข้อ 7 — ไม่ควรอยู่บนเว็บสาธารณะ เก็บใน password manager แทน

---

## การทำงานร่วมกัน

- ข้อมูลทั้งบอร์ดเก็บเป็นคีย์เดียวใน Redis (`protrack:board`) พร้อมเลข `rev`
- บันทึกอัตโนมัติหลังหยุดแก้ 0.7 วินาที
- ดึงข้อมูลใหม่ทุก 20 วินาที และทุกครั้งที่กลับมาที่แท็บ
- สองคนแก้ชนกัน คนที่บันทึกทีหลังเห็นแถบแดงพร้อมปุ่มโหลดข้อมูลล่าสุด ไม่มีการเขียนทับเงียบ ๆ
- ทุกบันทึกความก้าวหน้าติดชื่อคนเขียนไว้ด้วย

เปิด `index.html` ตรง ๆ โดยไม่ผ่าน Cloudflare จะเข้าโหมดทดลอง เก็บข้อมูลในเบราว์เซอร์เครื่องเดียว

## รายละเอียดและลิงก์

- บรรทัดรายละเอียดและสถานะติดตาม ถ้ามี URL จะกลายเป็นลิงก์กดได้อัตโนมัติ (เปิดแท็บใหม่) และย่อ URL ยาว ๆ ให้สั้นลง
- ตอนเพิ่มรายละเอียด มีช่อง "ลิงก์ (ถ้ามี)" — ใส่แล้วข้อความจะเป็นชื่อลิงก์ เช่น "ลิสต์ของที่ต้องซื้อ" แทน URL เต็ม
- เก็บในรูปแบบ `[ข้อความ](https://...)` พิมพ์แบบนี้ในช่องข้อความตรง ๆ ก็ได้

## ค้นหา

- ช่องค้นหาที่หน้าแรก กรองทันทีตามชื่อโครงการ ผู้รับผิดชอบ รายละเอียด สถานะติดตาม และชื่อไฟล์แนบ
- กด `/` เพื่อกระโดดไปช่องค้นหา · `Esc` ล้างคำค้น · เลขลำดับงานยังคงเป็นเลขเดิมตอนกรอง

## Google Calendar

- ปุ่มในแต่ละงาน — เปิดหน้าสร้าง event ที่กรอกชื่องาน วันครบกำหนด ผู้รับผิดชอบ % ไว้ให้แล้ว
- ปุ่ม **ดาวน์โหลดปฏิทิน (.ics)** — รวมทุกงานที่มี deadline เตือนล่วงหน้า 3 วัน
  นำเข้าที่ Google Calendar → Settings → Import & export → Import

## Sync ไป Notion

ProTrack เป็นข้อมูลหลัก ทุกครั้งที่บันทึกบอร์ด งานที่เปลี่ยนจะถูกส่งไปฐานข้อมูล **Tasks** ใน Notion (Project Master Plan) เบื้องหลังเองทันที ทางเดียว ProTrack → Notion

1. https://www.notion.so/profile/integrations → **New integration** (Internal) → คัดลอก *Internal Integration Secret*
2. เปิดหน้า **Project Master Plan** ใน Notion → `•••` → **Connections** → เพิ่ม integration ที่สร้าง
3. Cloudflare Pages → Settings → Environment variables → Production เพิ่ม
   | ชื่อ | ค่า | ประเภท |
   |---|---|---|
   | `NOTION_TOKEN` | secret จากข้อ 1 | **Secret** |
   | `NOTION_DATA_SOURCE_ID` | `6d2b9477-1743-4903-82a0-c1cacca952eb` | Text |
4. **Retry deployment** แล้วสั่ง sync ครั้งแรกทั้งบอร์ด: เปิด DevTools Console บนหน้า ProTrack (ล็อกอินแล้ว) พิมพ์
   `fetch("/api/notion-sync",{method:"POST"}).then(r=>r.json()).then(console.log)`

ฟิลด์ที่ sync: Task Name, Progress %, Status (0% = To Do, 1–99% = In Progress, 100% = Done), Due Date, Owners, Notes (รายละเอียด + log 3 รายการล่าสุด), URL, ProTrack ID
- Phase / Priority / Assignee กรอกใน Notion ได้ sync ไม่เขียนทับ
- ตั้ง Status เป็น **Blocked** หรือ **Backlog** ใน Notion จะคงไว้ จนงานถึง 100%
- แก้ชื่อ/% /วันที่ใน Notion จะถูกเขียนทับในการบันทึกครั้งถัดไปของงานนั้น ให้แก้ที่ ProTrack
- ลบงานใน ProTrack → แถวใน Notion ย้ายไปถังขยะ (กู้คืนได้)
