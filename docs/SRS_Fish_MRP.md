# SRS — ระบบ MRP ปลา (Fish Order Automation)

| รายการ | รายละเอียด |
|---|---|
| ลูกค้า/เจ้าของงาน | NSL Food Service (NSL Foods PCL) |
| ผู้จัดทำ | Golf (Data Analyst) |
| ผู้พัฒนา | Claude Code |
| เวอร์ชัน | 1.0 (Draft สำหรับเริ่ม dev) — 28 พฤศจิกายน 2569 |
| เอกสารอ้างอิง | `MRP_Fish_Data_Flow.pdf` (DFD: Context, Level 1, Lifecycle, โมดูล 1–7) |

---

## 0. วิธีใช้เอกสารนี้กับ Claude Code

- อ่านหัวข้อ 1–4 ก่อน แล้วทำตามแผนหัวข้อ 9 ทีละ Phase ห้ามข้าม Phase
- รหัส **D1–D7** และเลขโมดูล **1.0–7.0** ตรงกับ DFD ทุกที่ ใช้ชื่อสถานะ/enum ตามเอกสารนี้เท่านั้น
- รายการที่ติด **[ยืนยัน A-xx]** คือสมมติฐานที่ยังไม่ได้รับคำตอบจากผู้ใช้ ให้ทำตามค่า default ในภาคผนวก C และทำให้ปรับได้ผ่าน config/`app_settings` ห้ามเดาเพิ่ม
- เมื่อเอกสารขัดกันเอง หรือพบช่องว่างที่ต้องตัดสินใจเชิงธุรกิจ ให้หยุดและถามผู้ใช้ ไม่ตัดสินใจเอง
- Comment ในโค้ดและ migration เขียนเป็นภาษาอังกฤษ ข้อความที่ผู้ใช้เห็นบน UI เป็นภาษาไทย

---

## 1. บทนำ

### 1.1 วัตถุประสงค์
สร้างระบบ MRP ปลาแบบอัตโนมัติ ครอบคลุมตั้งแต่การบันทึกปลาที่ประมูลมา → การจอง (Allocate สิทธิ และฝ่ายขายยืนยันรับสิทธิ) → การนำปลาไปผลิต → การขนส่ง พร้อม Dashboard สำหรับผู้บริหาร เพื่อลดการทำงานด้วยมือและลดความผิดพลาดของข้อมูลต้นทุนและสต๊อกปลา

### 1.2 ขอบเขต
**อยู่ในขอบเขต (v1)**
- บันทึกปลาประมูลและต้นทุนแยกตาม Lot, Pool ปลากลาง (สต๊อกปลา)
- กำหนดราคาขายและอนุมัติ (ฝ่ายจัดซื้อ → HO Sales หรือผู้บริหาร)
- ความต้องการปลา, Allocate สิทธิการจอง, ฝ่ายขายยืนยันรับสิทธิ
- ใบสั่งขาย (SO), ใบสั่งผลิต, การเบิกปลา, บันทึกผลผลิตจริง
- การวางแผนจัดส่ง (Routing), ใบจัดส่ง, ติดตามสถานะ (Tracking), ยืนยันส่งมอบ
- Executive Dashboard (อ่านอย่างเดียว), Audit log, การแจ้งเตือนในระบบ

**ไม่อยู่ในขอบเขต (v1)** [ยืนยัน A-07, A-09, A-10]
- ระบบบัญชี/GL, ใบกำกับภาษี, VAT, การเชื่อมต่อ ERP ภายนอก
- GPS tracking แบบ real-time (Tracking คือการอัปเดตสถานะด้วยมือ)
- หลายคลัง/หลายสาขา (มี Pool เดียว)
- Mobile native app (เว็บ responsive เท่านั้น)

### 1.3 ศัพท์
| คำ | ความหมาย |
|---|---|
| Lot | ปลาที่ประมูลได้หนึ่งรายการ/หนึ่งชุด ใช้ติดตามต้นทุน |
| Pool | สต๊อกปลากลาง (D2) ที่รวมปลาจากทุก Lot ที่รับเข้าแล้ว |
| Allocate | การจัดสรรปลาจาก Lot ให้พนักงานขายหนึ่งคน (ให้สิทธิการจอง) |
| สิทธิการจอง (Allocation) | สิทธิที่ได้รับ Allocate ซึ่งพนักงานขายต้องยืนยันรับ |
| Held | ปริมาณที่ถูกกันไว้โดย Allocation ที่ยัง ALLOCATED หรือ CONFIRMED และยังเบิกไม่ครบ |
| Available | ปริมาณคงเหลือที่ยัง Allocate ได้ = On hand − Held |

### 1.4 Role (ตรงกับ DFD)
`purchase` ฝ่ายจัดซื้อ · `ho_sales` HO Sales (อนุมัติราคา) · `sales` ฝ่ายขาย · `production` ฝ่ายผลิต · `logistics` ฝ่ายขนส่ง · `executive` ผู้บริหาร (ดู Dashboard และกำหนด/อนุมัติราคาขายได้) · `admin` ผู้ดูแลระบบ

---

## 2. ภาพรวมและข้อจำกัดทางเทคนิค

| หัวข้อ | ข้อกำหนด |
|---|---|
| Frontend | React + TypeScript + Tailwind CSS (Vite), ใช้ `@supabase/supabase-js`, TanStack Query สำหรับ data fetching |
| Backend | Supabase: Auth, PostgreSQL, RLS, Realtime, Storage |
| Business logic | **PostgreSQL functions (RPC) + triggers เท่านั้น — ห้ามใช้ Edge Functions** |
| การเขียนข้อมูล | การเปลี่ยนสถานะและการตัดสต๊อกทั้งหมดต้องผ่าน RPC แบบ `SECURITY DEFINER` (`set search_path = public`) ฝั่ง client ห้ามเขียนตารางธุรกรรมตรง |
| Key ฝั่ง client | ใช้ anon key เท่านั้น ห้ามมี service_role key ใน client/โค้ดฝั่งเบราว์เซอร์ |
| Timezone | เก็บ `timestamptz` แสดงผล `Asia/Bangkok`; เลขที่เอกสารใช้วันที่ตามเวลา Asia/Bangkok |
| หน่วย | น้ำหนัก kg (`numeric(12,3)`), เงินบาท (`numeric(14,2)`), ราคา/กก. (`numeric(12,2)`) |
| ภาษา UI | ไทย; ข้อความทั้งหมดอยู่ใน `src/i18n/th.ts` |
| งานตามเวลา | ใช้ `pg_cron` (ถ้ามี) สำหรับ Allocation หมดอายุ [ยืนยัน A-03, A-15] |

---

## 3. Role และสิทธิ์

### 3.1 สิทธิ์การเข้าถึงข้อมูล (อ่านผ่าน RLS/View)

| ข้อมูล | purchase | ho_sales | sales | production | logistics | executive | admin |
|---|---|---|---|---|---|---|---|
| Lot (รวมต้นทุน) D1 | R | R | – | – | – | R | R |
| Pool ledger D2 | R | R | – | – | – | R | R |
| v_pool_balance (ไม่มีต้นทุน) | R | R | – | R | – | R | R |
| v_sellable_lots (Lot, available, ราคาที่อนุมัติ, ไม่มีต้นทุน) | R | R | R | – | – | R | R |
| Price rules / requests D3 | R (ของตน) | R/W | – | – | – | R/W | R/W |
| Fish demands D4 | R | R | R (ของตน) | – | – | R | R |
| Allocations D4 | R | R | R (ของตน) | – | – | R | R |
| Sales orders D5 | – | R | R (ของตน) | v_so_for_production | v_so_for_delivery | R | R |
| Production D6 | – | R | – | R | – | R | R |
| Deliveries D7 | – | R | R (SO ของตน) | – | R | R | R |
| Dashboard (rpt_*) | – | R | – | – | – | R | R |
| Audit log | – | – | – | – | – | – | R |

- **ต้นทุน (cost) มองเห็นได้เฉพาะ** purchase, ho_sales, executive, admin [ยืนยัน A-05] — role อื่นใช้ view ที่ไม่มีคอลัมน์ต้นทุน
- `v_so_for_production` และ `v_so_for_delivery` ไม่มีราคา/ต้นทุน

### 3.2 สิทธิ์การทำรายการ (ผ่าน RPC)

| การกระทำ | Role ที่ทำได้ |
|---|---|
| บันทึก/แก้ไข/ยกเลิก Lot, รับปลาเข้า Pool | purchase, admin |
| สร้างคำขอราคา | purchase, admin |
| จัดการหลักเกณฑ์ราคา, อนุมัติ/ปฏิเสธราคา | ho_sales, executive, admin |
| กำหนดราคาขายของ Lot โดยตรง (ไม่ต้องมีคำขอ) | executive, admin [ยืนยัน A-17] |
| บันทึกความต้องการปลา | sales |
| Allocate สิทธิการจอง | `app_settings.allocator_roles` (default `ho_sales`, `purchase`) + admin [ยืนยัน A-01] |
| ยืนยัน/ปฏิเสธสิทธิ | sales เจ้าของสิทธิเท่านั้น |
| สร้าง/แก้/ยืนยัน/ยกเลิก SO | sales เจ้าของ SO, admin |
| เบิกปลา, บันทึกผลผลิต, ปิดใบสั่งผลิต | production, admin |
| วางแผนจัดส่ง, อัปเดตสถานะ, ยืนยันส่งมอบ | logistics, admin |
| จัดการผู้ใช้/สิทธิ์/Master/Settings | admin |

---

## 4. กฎธุรกิจ (Business Rules) และสถานะ

### 4.1 กฎหลัก
- **BR-01 เลขที่เอกสาร** สร้างโดย `fn_next_doc_no(prefix)` ตามตาราง `doc_sequences` รูปแบบ: `LOT-YYYYMMDD-NNN`, `DMD-YYYYMMDD-NNN`, `ALC-YYYYMMDD-NNN`, `DL-YYYYMMDD-NNN`, `SO-YYYYMM-NNNN`, `PO-YYYYMM-NNNN` (ปี ค.ศ.; ปรับรูปแบบได้ภายหลัง)
- **BR-02 สต๊อก** ใช้ ledger แบบ append-only (`pool_ledger`)
  - `on_hand_kg` = ผลรวม `qty_kg` ใน ledger ของ Lot
  - `held_kg` = ผลรวม (`allocations.qty_kg − allocations.issued_kg`) ของ Allocation ที่สถานะ `ALLOCATED` หรือ `CONFIRMED`
  - `available_kg` = `on_hand_kg − held_kg`
- **BR-03** Allocate ได้ไม่เกิน `available_kg` ตรวจภายใต้ row lock (`SELECT … FOR UPDATE` บน Lot) ห้ามสต๊อกติดลบ
- **BR-04** Allocation ที่ยัง `ALLOCATED` (รอยืนยัน) **กันยอด available ทันที** (soft hold) เพื่อกัน Allocate ซ้ำ [ยืนยัน A-02]
- **BR-05** เฉพาะ sales ที่เป็นเจ้าของสิทธิเท่านั้นที่ยืนยัน/ปฏิเสธได้ และทำได้เมื่อสถานะ `ALLOCATED` และยังไม่หมดอายุ; สิทธิที่ sales จองเองด้วย `fn_book_lots` เป็น `CONFIRMED` ทันทีโดยไม่ต้องยืนยันอีกรอบ [แก้ 2026-12-02]
- **BR-06** Allocation หมดอายุตาม `app_settings.allocation_hold_hours`; ค่า default = `null` (ไม่หมดอายุ) [ยืนยัน A-03]; เมื่อหมดอายุเปลี่ยนเป็น `EXPIRED` และปลาคืนสู่ available
- **BR-07** รายการใน SO ต้องอ้างอิง Allocation ที่ `CONFIRMED` ของ sales คนเดียวกับเจ้าของ SO และต้องมีราคาที่อนุมัติของ Lot นั้น; ราคา/กก. ดึงจากราคาอนุมัติล่าสุดของ Lot (แก้เองไม่ได้); จำนวนกำหนดเองได้ ไม่เกินส่วนที่ยังว่างของ Allocation (ยังไม่เบิกและยังไม่อยู่ใน SO ที่เปิดอยู่) มิฉะนั้น `E_QTY_INVALID`; ส่วนที่เหลือของ Allocation หลังหักจำนวนในรายการนี้ ถูกคืนเข้า Pool ทันที (Allocation ลดลงเท่าที่ขายจริง) จึงลงได้ SO เดียวต่อหนึ่ง Allocation ที่ยังเปิดอยู่ [ยืนยัน A-06, แก้ 2026-12-02 (v45), คืนอัตโนมัติ 2026-12-02 (v48)]
- **BR-08** ยืนยัน SO แล้วระบบสร้างใบสั่งผลิตอัตโนมัติใน transaction เดียวกัน (กระบวนการ 5.1)
- **BR-09** เบิกปลาต้องไม่เกินจำนวนคงเหลือของ Allocation และไม่เกิน `on_hand_kg`; เมื่อปิดใบสั่งผลิต ส่วนที่ไม่ได้เบิกคืนสู่ available (Allocation → `CONSUMED`)
- **BR-10** SO ส่งได้ครั้งละ 1 ใบจัดส่งที่ไม่ใช่ `FAILED` [ยืนยัน A-06]; ส่งไม่สำเร็จ (`FAILED`) ต้องระบุเหตุผลและสร้างใบจัดส่งใหม่ได้
- **BR-11** ยกเลิก SO ได้เมื่อสถานะ `DRAFT` หรือ `CONFIRMED` (ก่อนเบิกปลา) Allocation ที่ผูกอยู่คงสถานะ `CONFIRMED` และจำนวนในใบนั้นกลับเป็นส่วนว่างของสิทธิ (ไม่คืน available) ซึ่ง sales นำไปลง SO ใบใหม่ ลดจำนวน หรือคืน Pool ด้วย `fn_release_allocation` ได้ [ยืนยัน A-13, แก้ 2026-12-02]
- **BR-12** ทุกการเปลี่ยนสถานะบันทึกใน `audit_log` (old/new, user, เวลา) ผ่าน trigger
- **BR-13** ต้นทุน/กก. ของ Lot = `total_cost / received_qty_kg` คำนวณตอนรับปลาเข้า Pool [ยืนยัน A-04]
- **BR-14** คำขอราคาเปิดได้ครั้งละ 1 รายการต่อ Lot (สถานะ `PENDING`); คำขอใหม่ที่อนุมัติแล้วทำให้รายการ `APPROVED` เก่าเป็น `SUPERSEDED`; ผู้บริหาร (executive) กำหนดราคาของ Lot โดยตรงได้ (`fn_set_lot_price`) ราคามีผลทันทีด้วยสถานะ `APPROVED` และ `source = 'DIRECT'` และทำให้คำขอ `PENDING` กับรายการ `APPROVED` เดิมของ Lot นั้นเป็น `SUPERSEDED` [ยืนยัน A-17]

### 4.2 ตารางสถานะ (enum)

| Enum | ค่า |
|---|---|
| `lot_status` | `AUCTIONED` → `IN_POOL` ; `AUCTIONED` → `CANCELLED` |
| `alloc_status` | `ALLOCATED` → `CONFIRMED` → `CONSUMED` ; `ALLOCATED` → `CANCELLED` / `EXPIRED` ; `CONFIRMED` → `CANCELLED` (admin หรือยกเลิก SO) |
| `price_req_status` | `PENDING` → `APPROVED` / `REJECTED` ; `APPROVED` → `SUPERSEDED` ; `PENDING` → `SUPERSEDED` (เมื่อ executive/admin กำหนดราคาโดยตรง) |
| `demand_status` | `OPEN` → `FULFILLED` / `CANCELLED` |
| `so_status` | `DRAFT` → `CONFIRMED` → `IN_PRODUCTION` → `READY_TO_SHIP` → `IN_DELIVERY` → `DELIVERED` ; `IN_DELIVERY` → `READY_TO_SHIP` (ส่งไม่สำเร็จ) ; `DRAFT`/`CONFIRMED` → `CANCELLED` |
| `prod_status` | `PLANNED` → `IN_PROGRESS` → `COMPLETED` ; `PLANNED` → `CANCELLED` (เมื่อยกเลิก SO) |
| `delivery_status` | `PLANNED` → `DISPATCHED` → `IN_TRANSIT` → `DELIVERED` ; `DISPATCHED`/`IN_TRANSIT` → `FAILED` |
| `pool_movement` | `RECEIVE`, `CONSUME`, `ADJUST` |
| `price_method` | `markup_pct`, `margin_per_kg` |
| `app_role` | `admin`, `purchase`, `ho_sales`, `sales`, `production`, `logistics`, `executive` |

**การแมป Lifecycle ใน DFD** — Lifecycle ใน DFD อธิบายสถานะของปลาต่อ Lot ระบบจริงไม่ใช้สถานะเดียวบน Lot แต่ติดตามผ่านสถานะของเอกสารที่อ้างถึง Lot นั้น

| สถานะใน DFD | สถานะในระบบ |
|---|---|
| ประมูลได้ | `auction_lots.status = AUCTIONED` |
| อยู่ใน Pool | `auction_lots.status = IN_POOL` และ `available_kg > 0` |
| Allocate แล้ว (ให้สิทธิจอง) | `allocations.status = ALLOCATED` |
| จองแล้ว (Sales ยืนยัน) | `allocations.status = CONFIRMED` |
| ผูก SO / สั่งผลิต | `sales_orders.status = CONFIRMED`, `production_orders.status = PLANNED` |
| กำลังผลิต | `production_orders.status = IN_PROGRESS` (SO = `IN_PRODUCTION`) |
| รอจัดส่ง | SO = `READY_TO_SHIP` |
| กำลังขนส่ง | `deliveries.status` = `DISPATCHED`/`IN_TRANSIT` (SO = `IN_DELIVERY`) |
| ส่งมอบแล้ว | `deliveries.status = DELIVERED` (SO = `DELIVERED`) |

---

## 5. ข้อกำหนดเชิงหน้าที่ (Functional Requirements)

รูปแบบเกณฑ์ตรวจรับ (AC): **เมื่อ** … **ระบบ** …

### 5.0 งานพื้นฐาน (ใช้ร่วมทุกโมดูล)

| ID | ข้อกำหนด | AC |
|---|---|---|
| FR-0.1 | Login ด้วย Supabase Auth (email + password) และตาราง `profiles` (ชื่อ, role, is_active) | ผู้ใช้ที่ `is_active=false` หรือยังไม่มี role เข้าใช้งานข้อมูลไม่ได้ (ทุก policy ตรวจ `is_active`) |
| FR-0.2 | Trigger `handle_new_user` สร้าง `profiles` เมื่อมีผู้ใช้ใหม่ใน `auth.users` (role = null, is_active = false) | admin เห็นผู้ใช้รอเปิดใช้งาน และกำหนด role ผ่าน `fn_set_user_role` ได้ (ไม่ต้องใช้ service_role) |
| FR-0.3 | Master data: `fish_species`, `customers`, `app_settings`, `fish_processing_methods` (v51) | admin จัดการ species/settings/รูปแบบการแปรรูป; sales และ admin จัดการ customers |
| FR-0.4 | Audit log ทุกตารางธุรกรรม | แก้สถานะแล้วมีแถวใน `audit_log` ครบ old/new/user/เวลา; ตารางนี้อ่านได้เฉพาะ admin |
| FR-0.5 | การแจ้งเตือนในระบบ (`notifications` + Realtime) | เหตุการณ์ในตาราง 5.8 สร้างแถวแจ้งเตือนถึงผู้เกี่ยวข้อง และหน้าจอแสดงตัวเลขที่ยังไม่อ่านแบบ real-time |
| FR-0.6 | ข้อผิดพลาดจาก RPC ใช้รหัสมาตรฐาน (หัวข้อ 6.6) | UI แปลงรหัสเป็นข้อความไทยจาก `th.ts` ไม่แสดงข้อความดิบจากฐานข้อมูล |

### 5.1 โมดูล 1.0 บันทึกปลาประมูลและต้นทุน Lot (ฝ่ายจัดซื้อ)

| ID | กระบวนการ | ข้อกำหนด | AC |
|---|---|---|---|
| FR-1.1 | 1.1 | บันทึกผลประมูล: วันที่ประมูล, ชนิดปลา, แหล่งประมูล/ผู้ขาย (ข้อความ), น้ำหนักที่ประมูลได้ (kg), ราคา/กก., ค่าใช้จ่ายอื่น (ถ้ามี), หมายเหตุ | สร้างด้วย `fn_create_lot`; ได้ `lot_no` อัตโนมัติ สถานะ `AUCTIONED`; น้ำหนัก > 0, ราคา ≥ 0; role อื่นสร้างไม่ได้ |
| FR-1.2 | 1.2 | แยกต้นทุนตาม Lot: `total_cost = auctioned_qty_kg × unit_price + other_cost` | แก้ได้ก่อนรับเข้า Pool เท่านั้น (`fn_update_lot`); หลังรับเข้าแล้วแก้ได้เฉพาะ admin (บันทึก audit) |
| FR-1.3 | 1.3 | รับปลาเข้า Pool: ระบุน้ำหนักรับจริง (kg) | `fn_receive_lot` สร้าง ledger `RECEIVE` เพิ่มเข้า Pool, ตั้ง `received_at`, คำนวณ `cost_per_kg` (BR-13), สถานะ `IN_POOL`; ทำซ้ำไม่ได้ (`E_ALREADY_PROCESSED`) |
| FR-1.4 | 1.1–1.3 | ยกเลิก Lot ที่ยัง `AUCTIONED` | `fn_cancel_lot` ต้องระบุเหตุผล; Lot ที่รับเข้า Pool แล้วยกเลิกไม่ได้ (ใช้ ledger `ADJUST` โดย admin) |
| FR-1.5 | 1.0 | หน้ารายการ Lot: ค้นหา/กรอง (วันที่, ชนิดปลา, สถานะ), ส่งออก CSV | กรองและเรียงลำดับได้; แสดงน้ำหนักประมูล/รับจริง, ต้นทุน/กก., คงเหลือ |

### 5.2 โมดูล 2.0 กำหนดราคาขายและอนุมัติ (ฝ่ายจัดซื้อ → HO Sales / ผู้บริหาร)

| ID | กระบวนการ | ข้อกำหนด | AC |
|---|---|---|---|
| FR-2.1 | 2.1, 2.2 | ฝ่ายจัดซื้อสร้างคำขอราคาสำหรับ Lot ที่ `IN_POOL` ระบบดึงต้นทุน/กก. (snapshot) และราคาแนะนำจากหลักเกณฑ์ที่ active | `fn_request_price` สร้างคำขอ `PENDING` พร้อมแจ้งเตือน ho_sales และ executive; ซ้ำขณะมี `PENDING` อยู่ → `E_DUPLICATE_OPEN_REQUEST` |
| FR-2.2 | 2.2 | HO Sales หรือผู้บริหารจัดการหลักเกณฑ์ราคา: ชื่อ, ชนิดปลา (ว่าง = ทุกชนิด), วิธี (`markup_pct` / `margin_per_kg`), ค่า, ช่วงวันที่ใช้ได้, active | CRUD ได้เฉพาะ ho_sales/executive/admin; ราคาแนะนำ = `cost × (1 + value/100)` หรือ `cost + value`; เป็นเพียงคำแนะนำ ผู้อนุมัติแก้ได้ |
| FR-2.3 | 2.3 | HO Sales หรือผู้บริหารอนุมัติ (ระบุราคา/กก. ≥ 0) หรือปฏิเสธ (ต้องมีเหตุผล) | `fn_decide_price` (เรียกได้เฉพาะ ho_sales, executive, admin; role อื่นได้ `E_FORBIDDEN`) เปลี่ยนสถานะ; บันทึกผู้ตัดสินและเวลา; รายการเก่าที่ `APPROVED` ของ Lot เดียวกันเป็น `SUPERSEDED` |
| FR-2.4 | 2.3 | แจ้งราคาที่อนุมัติไปยังฝ่ายขาย | sales เห็นราคาใน `v_sellable_lots` ทันทีที่อนุมัติ (Realtime) โดยไม่เห็นต้นทุน |
| FR-2.5 | 2.0 | ประวัติราคาต่อ Lot | เปิดดูลำดับคำขอ/อนุมัติ/ปฏิเสธทั้งหมดของ Lot ได้ (เฉพาะ role ที่เห็นต้นทุน) และเห็นว่าราคามาจากคำขอ (`REQUEST`) หรือกำหนดโดยตรง (`DIRECT`) |
| FR-2.6 | 2.3 | ผู้บริหารกำหนดราคาขายของ Lot โดยตรง (ไม่ต้องมีคำขอ): ระบุราคา/กก. และเหตุผล (ไม่บังคับ) | `fn_set_lot_price(lot_id, price_per_kg, reason)` ใช้ได้เฉพาะ executive/admin และ Lot ที่ `IN_POOL`; เหตุผลเว้นว่างได้ เก็บเป็น null ใน `decision_note` [v50, ตกลง 2026-12-02]; สร้างแถว `source = 'DIRECT'`, `requested_by` = null, snapshot ต้นทุน/กก., สถานะ `APPROVED` ทันที; คำขอ `PENDING` และราคา `APPROVED` เดิมของ Lot เป็น `SUPERSEDED`; แจ้งเตือน purchase และ ho_sales; sales เห็นราคาใหม่ใน `v_sellable_lots` ทันที |

### 5.3 โมดูล 3.0 Allocate สิทธิและจองปลา

| ID | กระบวนการ | ข้อกำหนด | AC |
|---|---|---|---|
| FR-3.1 | 3.1 | Sales บันทึกความต้องการปลา: ชนิดปลา, จำนวน kg, วันที่ต้องการ, ลูกค้า (บังคับ ตั้งแต่ v48), หมายเหตุ และจองล็อตได้ในขั้นเดียวกัน ระบบเสนอล็อตที่ราคาขายอนุมัติต่ำสุดก่อน (ราคาเท่ากันให้ล็อตที่รับเข้าก่อน) แก้จำนวนต่อล็อตได้ ตัวเลขยอดว่างอัปเดตเองผ่าน Realtime | `fn_create_demand` ได้ `DMD-…` สถานะ `OPEN` (ไม่ระบุลูกค้า → `E_CUSTOMER_REQUIRED`); sales เห็นเฉพาะของตน; `fn_book_lots(lines, demand?, …)` ล็อกทุก Lot ตามลำดับ id แล้วจองแต่ละล็อตเท่าที่ว่างจริงขณะนั้นไม่เกินที่ขอ (BR-03) เป็น Allocation `CONFIRMED`; ส่วนที่ขาดให้ demand ค้าง `OPEN` และแจ้ง ho_sales/purchase; ต่อ demand ที่ยัง `OPEN` ได้ภายหลัง; รวมที่ขอเกินที่ demand ยังขาด → `E_QTY_INVALID` [แก้ 2026-12-02] |
| FR-3.2 | 3.2 | Allocate: เลือก Lot, พนักงานขาย, จำนวน kg และ**ความต้องการที่อ้างอิง (บังคับ ตั้งแต่ v49)** เพื่อให้สิทธิการจอง | `fn_allocate` ต้องได้ `demand_id` และความต้องการนั้นต้องมีลูกค้า มิฉะนั้น `E_CUSTOMER_REQUIRED` (ใบสั่งขายค้นสิทธิด้วยลูกค้า); ล็อก Lot, ตรวจ `qty ≤ available` (BR-03) มิฉะนั้น `E_INSUFFICIENT_STOCK`; สร้าง Allocation `ALLOCATED` (`ALC-…`) พร้อม `allocated_by`, `expires_at` (ถ้าตั้งค่า); แจ้งเตือน sales ที่ได้รับสิทธิ; available ลดลงทันที (BR-04) |
| FR-3.3 | 3.3 | Sales ยืนยันรับสิทธิ หรือปฏิเสธ (ระบุเหตุผล) | `fn_confirm_allocation` → `CONFIRMED` เฉพาะเจ้าของสิทธิ (`E_NOT_OWNER` มิฉะนั้น); หมดอายุแล้ว → `E_EXPIRED`; ยืนยันซ้ำ → `E_ALREADY_PROCESSED`; `fn_reject_allocation` → `CANCELLED` และปลาคืน available; แจ้งเตือนผู้ Allocate |
| FR-3.4 | 3.4 | บันทึกการจองและแสดงยอด Pool | ทุก Allocation เปลี่ยนสถานะแล้ว `v_pool_balance` (on_hand, held, available) ต้องถูกต้องตาม BR-02 |
| FR-3.5 | 3.2, 3.3 | ยกเลิก/หมดอายุ | `fn_cancel_allocation` (admin) ยกเลิกได้ถึงก่อนเบิกปลา; `fn_expire_allocations` (cron) เปลี่ยน `ALLOCATED` ที่เลย `expires_at` เป็น `EXPIRED` |
| FR-3.6 | 3.0 | ความต้องการที่ยังไม่ได้รับ Allocate ครบ | แสดงจำนวน/รายการ demand ที่ยัง `OPEN` ใน Dashboard (ไม่มีการแจ้งฝ่ายจัดซื้ออัตโนมัติใน v1) [ยืนยัน A-11] |

### 5.4 โมดูล 4.0 ใบสั่งขาย (SO)

| ID | กระบวนการ | ข้อกำหนด | AC |
|---|---|---|---|
| FR-4.1 | 4.1 | Sales สร้าง SO (DRAFT): ลูกค้า, วันที่ต้องส่ง, ที่อยู่/ปลายทางจัดส่ง, หมายเหตุ | `fn_create_so` ได้ `SO-…` สถานะ `DRAFT` ผู้สร้างเป็นเจ้าของ |
| FR-4.2 | 4.2 | เพิ่มรายการปลาโดยเลือก Allocation `CONFIRMED` ของตนเอง หน้าจอแสดงเฉพาะสิทธิที่อ้างอิงความต้องการของลูกค้ารายเดียวกับ SO และสิทธิที่ยังไม่ได้ระบุลูกค้า (v48) | `fn_add_so_line(so, allocation, qty)` จำนวน ≤ ส่วนที่ยังว่าง (ไม่ระบุ = ทั้งหมดที่ว่าง) มิฉะนั้น `E_QTY_INVALID`; ส่วนที่เหลือคืน Pool ทันที (v48); ไม่มีส่วนว่างหรือ Allocation อยู่ใน SO นี้แล้ว → `E_INVALID_STATE`; ราคา/กก. = ราคาอนุมัติล่าสุดของ Lot; ไม่มีราคาอนุมัติ → `E_NO_APPROVED_PRICE`; `fn_remove_so_line` ใช้ได้เฉพาะ `DRAFT`; `fn_release_allocation(id, reason, qty?)` ให้เจ้าของสิทธิหรือ admin คืนส่วนที่ว่างเข้า available ทั้งหมดหรือบางส่วน (v48) |
| FR-4.3 | 4.3 | ยืนยัน SO | `fn_confirm_so` ตรวจว่ามีอย่างน้อย 1 รายการและทุกรายการถูกต้อง; คำนวณยอดรวม (`Σ qty × price`); สถานะ `CONFIRMED`; สร้างใบสั่งผลิตใน transaction เดียวกัน (FR-5.1); ยืนยันซ้ำ → `E_ALREADY_PROCESSED` |
| FR-4.4 | 4.0 | ยกเลิก SO | `fn_cancel_so` ตาม BR-11 ต้องระบุเหตุผล; ใบสั่งผลิตที่ `PLANNED` เป็น `CANCELLED` |
| FR-4.5 | 4.0 | รายการ SO: ค้นหา/กรอง (สถานะ, ลูกค้า, วันที่) | sales เห็นเฉพาะของตน; ho_sales/executive/admin เห็นทั้งหมด |
| FR-4.6 | 4.2 | ระบุรูปแบบการแปรรูปของใบสั่งขาย ได้หลายรูปแบบ แต่ละรูปแบบระบุ กก. เลือกจาก master `fish_processing_methods` ที่ admin ดูแล (บังคับทุกใบก่อนยืนยัน) [v51 master, v52 แยกหลายรูปแบบ, v53 ต้องครบทุก กก., ตกลง 2026-12-02] | `fn_set_so_processing(so, items)` แทนที่ทั้งชุด ใช้ได้เฉพาะเจ้าของ SO หรือ admin และ SO ที่ `DRAFT` (`E_INVALID_STATE`); กก. รวมทุกรูปแบบต้องไม่เกิน กก. ที่สั่งขายรวมทุกล็อต, กก. > 0 ทศนิยมไม่เกิน 3, รูปแบบไม่ซ้ำ มิฉะนั้น `E_QTY_INVALID`; รูปแบบต้องเป็นของบริษัทเดียวกันและเปิดใช้งาน (หรือมีอยู่ในใบนี้แล้ว) มิฉะนั้น `E_NOT_FOUND`; ระหว่างร่างบันทึกได้แม้ยังไม่ครบ; ยืนยัน SO ได้เมื่อ กก. รวมทุกรูปแบบเท่ากับที่สั่งพอดีเท่านั้น ขาดหรือเกินได้ `E_QTY_INVALID` (ขายทั้งตัวใช้รูปแบบ "ทั้งตัว (ไม่แปรรูป)"); ฝ่ายผลิตเห็นผ่าน `v_production_order_processing` |

### 5.5 โมดูล 5.0 ผลิต (ตาม SO)

| ID | กระบวนการ | ข้อกำหนด | AC |
|---|---|---|---|
| FR-5.1 | 5.1 | สร้างใบสั่งผลิตอัตโนมัติเมื่อ SO `CONFIRMED` | ได้ `PO-…` สถานะ `PLANNED` พร้อมรายการตาม SO (Lot, ชนิดปลา, จำนวนที่ต้องใช้); ฝ่ายผลิตเห็นผ่าน `v_so_for_production` และแจ้งเตือน |
| FR-5.2 | 5.2 | เบิกปลาจาก Pool ตามที่จอง | `fn_issue_fish(po_line_id, qty_kg)`: ledger `CONSUME` ตัดสต๊อก Lot, เพิ่ม `allocations.issued_kg` และ `issued_qty_kg`; เกินคงเหลือ → `E_QTY_INVALID`; สต๊อกไม่พอ → `E_INSUFFICIENT_STOCK`; ใบสั่งผลิตเป็น `IN_PROGRESS` และ SO เป็น `IN_PRODUCTION` |
| FR-5.3 | 5.3 | บันทึกผลผลิตจริงต่อรายการ (น้ำหนักผลผลิต kg, หมายเหตุ) | `fn_record_output`; ระบบแสดง yield % = ผลผลิต ÷ ปลาที่เบิก [ยืนยัน A-08] |
| FR-5.4 | 5.4 | ปิดใบสั่งผลิต | `fn_complete_production` ต้องเบิกและบันทึกผลผลิตครบทุกรายการ; ใบสั่งผลิต `COMPLETED`; ส่วนที่ไม่เบิกของใบนี้คืน available; Allocation เป็น `CONSUMED` เมื่อไม่เหลืออะไรในสิทธิแล้ว มิฉะนั้นคง `CONFIRMED` พร้อมส่วนที่เหลือ; SO เป็น `READY_TO_SHIP`; แจ้งเตือน logistics |

### 5.6 โมดูล 6.0 ขนส่ง

| ID | กระบวนการ | ข้อกำหนด | AC |
|---|---|---|---|
| FR-6.1 | 6.1 | วางแผนจัดส่ง (Routing) สำหรับ SO ที่ `READY_TO_SHIP`: วันที่ส่ง, ชื่อสาย/เส้นทาง, ทะเบียนรถ, ชื่อพนักงานขับรถ, ลำดับจุดส่ง | `fn_plan_delivery` สร้าง `deliveries` สถานะ `PLANNED`; SO ที่มีใบจัดส่งไม่ใช่ `FAILED` อยู่แล้ว → `E_INVALID_STATE` |
| FR-6.2 | 6.2 | ออกใบจัดส่ง | ได้ `DL-…`; หน้าพิมพ์ใบจัดส่งเป็น A4 แบบ fixed (794×1123 px, `@page { size: A4; margin: 0 }`) แสดงลูกค้า ที่อยู่ รายการปลา จำนวน ไม่แสดงราคา/ต้นทุน |
| FR-6.3 | 6.3 | Tracking: อัปเดตสถานะ `PLANNED` → `DISPATCHED` → `IN_TRANSIT` พร้อมหมายเหตุ | `fn_update_delivery_status` บันทึกแถวใน `delivery_events` ทุกครั้ง; เมื่อเป็น `DISPATCHED` SO เป็น `IN_DELIVERY`; sales เจ้าของ SO เห็นสถานะ real-time |
| FR-6.5 | 6.1 | จัดเส้นทางอัตโนมัติ: ใกล้ไปไกลจากต้นทางหลัก [v54, ตกลง 2026-12-02] | master `fish_depots` (admin, ต้นทางหลักได้ 1 แห่งต่อบริษัท); `customers.lat/lng` ปักหมุดบนแผนที่ (ไม่บังคับ); `fn_route_deliveries(วันที่, สาย)` เฉพาะ logistics/admin เรียงใบจัดส่ง `PLANNED` ของวันนั้นจากต้นทางไปจุดที่ใกล้ที่สุดทีละจุด (ระยะเส้นตรง) แล้วบันทึก `stop_seq`; จุดที่ไม่มีพิกัดอยู่ท้าย; ไม่มีต้นทางหลัก → `E_NOT_FOUND`; หน้าการขนส่งแสดงแผนที่ ลำดับ ระยะแต่ละช่วงและระยะรวม; [v55] เมื่อตั้ง Google Maps key หน้าเว็บขอระยะขับรถตามถนนจาก Google Routes API แล้ว `fn_route_deliveries_by_road(วันที่, สาย, ids, meters)` เรียงตามระยะถนนแทน (ตารางต้องครอบคลุมใบ `PLANNED` ที่มีพิกัดครบพอดี ไม่เช่นนั้น `E_INVALID_STATE`) แผนที่เส้นทางเป็นของ Google; Google ใช้ไม่ได้ → กลับไปใช้ระยะเส้นตรง |
| FR-6.4 | 6.4 | ยืนยันส่งมอบ (ชื่อผู้รับ, รูปหลักฐานถ้ามี) หรือแจ้งส่งไม่สำเร็จ (เหตุผล) | `DELIVERED` → SO `DELIVERED` พร้อม `delivered_at`; `FAILED` ต้องมีเหตุผลและ SO กลับเป็น `READY_TO_SHIP`; รูปหลักฐานเก็บใน Storage bucket `delivery-proof` (private) |

### 5.7 โมดูล 7.0 Executive Dashboard

| ID | ข้อกำหนด | AC |
|---|---|---|
| FR-7.1 | สรุปสต๊อก: on hand / held / available (kg) และมูลค่าต้นทุน แยกตามชนิดปลาและ Lot, อายุปลาใน Pool (วัน) | ตัวเลขตรงกับ `v_pool_balance` และต้นทุนใน D1 |
| FR-7.2 | สรุป Pipeline: จำนวน/ปริมาณ Allocation รอยืนยัน, ยืนยันแล้ว, SO ตามสถานะ, ใบสั่งผลิตตามสถานะ, ใบจัดส่งตามสถานะ, demand ที่ยัง `OPEN` | กรองช่วงวันที่ได้ (วัน/สัปดาห์/เดือน/กำหนดเอง) และกดดูรายการอ้างอิงได้ |
| FR-7.3 | ยอดขายเทียบต้นทุน: ยอดขาย, ต้นทุนปลาที่ใช้ (`cost_per_kg × issued qty`), กำไรขั้นต้น แยกตามชนิดปลา/ลูกค้า/ช่วงเวลา | แสดงเฉพาะ executive, ho_sales, admin; ไม่รวม VAT [ยืนยัน A-07] |
| FR-7.4 | สถานะขนส่ง: จำนวนใบจัดส่งตามสถานะ, รายการที่ล่าช้ากว่าวันที่ต้องส่ง | ตรวจจาก `delivery_status` และ `delivery_date` ของ SO |
| FR-7.5 | การเข้าถึงข้อมูล | ทุกตัวเลขมาจาก RPC `rpt_*` ที่ตรวจ role ภายในฟังก์ชัน (อนุญาต executive, ho_sales, admin); ผู้ใช้ role อื่นเรียกแล้วได้ `E_FORBIDDEN`; หน้า Dashboard อ่านอย่างเดียว (การกำหนดราคาของผู้บริหารทำที่ `/pricing`) |

### 5.8 การแจ้งเตือน (FR-0.5)

| เหตุการณ์ | ผู้รับ |
|---|---|
| มีคำขอราคาใหม่ | ho_sales, executive |
| ราคาอนุมัติ/ปฏิเสธ | ผู้ขอ (purchase) |
| ผู้บริหารกำหนดราคาโดยตรง | purchase, ho_sales |
| ได้รับ Allocate สิทธิ | sales เจ้าของสิทธิ |
| Sales ยืนยัน/ปฏิเสธสิทธิ | ผู้ Allocate |
| SO ยืนยัน (มีใบสั่งผลิตใหม่) | production |
| ปิดใบสั่งผลิต (รอจัดส่ง) | logistics |
| ส่งมอบ/ส่งไม่สำเร็จ | sales เจ้าของ SO |

---

## 6. โครงสร้างข้อมูล (Data Model)

### 6.1 การแมป D1–D7

| รหัส | Data Store | ตารางหลัก |
|---|---|---|
| D1 | แฟ้มปลาประมูล / Lot และต้นทุน | `auction_lots` |
| D2 | Pool ปลากลาง (สต๊อกปลา) | `pool_ledger`, view `v_pool_balance` |
| D3 | แฟ้มราคาขาย / หลักเกณฑ์ราคา | `price_rules`, `price_requests`, view `v_lot_current_price` |
| D4 | แฟ้มสิทธิการจอง (Allocate) / การจอง | `fish_demands`, `allocations` |
| D5 | แฟ้มใบสั่งขาย (SO) | `sales_orders`, `sales_order_lines` |
| D6 | แฟ้มใบสั่งผลิต / ผลผลิต | `production_orders`, `production_order_lines` |
| D7 | แฟ้มการขนส่ง / Tracking | `deliveries`, `delivery_events` |
| – | พื้นฐาน | `profiles`, `app_settings`, `doc_sequences`, `fish_species`, `customers`, `audit_log`, `notifications` |

### 6.2 ตารางและคอลัมน์สำคัญ
ทุกตารางมี `id` (uuid, PK, `gen_random_uuid()`), `created_at`, `updated_at` (trigger `trg_set_updated_at`) เว้นแต่ระบุอื่น

```sql
-- Foundation
profiles(id uuid PK references auth.users, full_name text, role app_role null,
         is_active boolean default false)
app_settings(key text PK, value jsonb)        -- allocation_hold_hours, allocator_roles
doc_sequences(prefix text, period text, last_no int, PRIMARY KEY(prefix, period))
fish_species(code text unique, name_th text, is_active boolean default true)
customers(code text unique, name text, address text, contact_name text, phone text, is_active boolean default true)

-- D1
auction_lots(lot_no text unique, auction_date date, species_id fk, source_name text,
  auctioned_qty_kg numeric(12,3) check (>0), unit_price numeric(12,2) check (>=0),
  other_cost numeric(14,2) default 0,
  total_cost numeric(14,2) generated always as (auctioned_qty_kg*unit_price + other_cost) stored,
  received_qty_kg numeric(12,3) null, received_at timestamptz null,
  cost_per_kg numeric(12,4) null,           -- set on receive: total_cost / received_qty_kg
  status lot_status default 'AUCTIONED', note text, cancel_reason text, created_by uuid)

-- D2 (append-only; UPDATE/DELETE blocked by trigger)
pool_ledger(id bigint generated always as identity PK, lot_id fk, movement pool_movement,
  qty_kg numeric(12,3),                     -- signed: + in, - out
  ref_type text, ref_id uuid, note text, created_by uuid, created_at timestamptz)

-- D3
price_rules(name text, species_id fk null, method price_method, value numeric(12,4),
  is_active boolean, valid_from date, valid_to date null)
price_requests(lot_id fk,
  requested_by uuid null,                   -- null when source = 'DIRECT'
  source text default 'REQUEST' check (source in ('REQUEST','DIRECT')),
  cost_per_kg_snapshot numeric(12,4),
  rule_id fk null, suggested_price_per_kg numeric(12,2) null,
  status price_req_status default 'PENDING', approved_price_per_kg numeric(12,2) null,
  decided_by uuid null, decided_at timestamptz null, reject_reason text null)
  -- partial unique index: one PENDING per lot_id

-- D4
fish_demands(demand_no text unique, sales_user_id uuid, customer_id fk null, species_id fk,
  qty_kg numeric(12,3) check (>0), needed_date date, status demand_status default 'OPEN', note text)
allocations(allocation_no text unique, lot_id fk, demand_id fk null, sales_user_id uuid,
  qty_kg numeric(12,3) check (>0), issued_kg numeric(12,3) default 0, check (issued_kg <= qty_kg),
  status alloc_status default 'ALLOCATED', allocated_by uuid, expires_at timestamptz null,
  confirmed_at timestamptz null, cancel_reason text null)

-- D5
sales_orders(so_no text unique, customer_id fk, sales_user_id uuid, order_date date,
  delivery_date date, delivery_address text, status so_status default 'DRAFT',
  total_amount numeric(14,2) default 0, note text, confirmed_at timestamptz null, cancel_reason text null)
sales_order_lines(so_id fk, line_no int, allocation_id fk unique, lot_id fk, species_id fk,
  qty_kg numeric(12,3), price_per_kg numeric(12,2),
  line_amount numeric(14,2) generated always as (qty_kg*price_per_kg) stored,
  processing_method_id fk null)                       -- v51
fish_processing_methods(code text, name_th text, sort_order int, is_active boolean)  -- v51, unique (company_id, code)

-- D6
production_orders(po_no text unique, so_id fk unique, status prod_status default 'PLANNED',
  started_at timestamptz null, completed_at timestamptz null, completed_by uuid null)
production_order_lines(po_id fk, so_line_id fk, allocation_id fk, lot_id fk,
  planned_qty_kg numeric(12,3), issued_qty_kg numeric(12,3) default 0,
  output_qty_kg numeric(12,3) null, output_note text null)

-- D7
deliveries(delivery_no text unique, so_id fk, route_name text, vehicle_plate text, driver_name text,
  stop_seq int null, planned_date date, status delivery_status default 'PLANNED',
  dispatched_at timestamptz null, delivered_at timestamptz null, received_by text null,
  fail_reason text null, proof_path text null)
  -- partial unique index: one non-FAILED delivery per so_id
delivery_events(delivery_id fk, status delivery_status, note text, event_at timestamptz default now(), created_by uuid)

-- Cross-cutting
audit_log(id bigint identity PK, table_name text, record_id uuid, action text,
  old_data jsonb, new_data jsonb, user_id uuid, at timestamptz default now())
notifications(user_id uuid, title text, body text, link text, read_at timestamptz null)
```

**Index ขั้นต่ำ:** FK ทุกตัว, `auction_lots(status, auction_date)`, `allocations(sales_user_id, status)`, `allocations(lot_id, status)`, `sales_orders(sales_user_id, status)`, `deliveries(status, planned_date)`, `pool_ledger(lot_id)`, `notifications(user_id, read_at)`

### 6.3 Views
| View | เนื้อหา | ผู้ใช้ |
|---|---|---|
| `v_pool_balance` | `lot_id, lot_no, species, on_hand_kg, held_kg, available_kg, received_at` (ไม่มีต้นทุน) | ตามตาราง 3.1 |
| `v_lot_current_price` | ราคา `APPROVED` ล่าสุดต่อ Lot | ภายใน |
| `v_sellable_lots` | `lot_no, species, available_kg, approved_price_per_kg, received_at` (ไม่มีต้นทุน) เฉพาะ Lot ที่มีราคาอนุมัติและ `available_kg > 0` | sales และอื่น ๆ |
| `v_so_for_production` | SO ที่ `CONFIRMED` ขึ้นไป: เลขที่ ลูกค้า วันที่ส่ง รายการและจำนวน (ไม่มีราคา) | production |
| `v_so_for_delivery` | SO ที่ `READY_TO_SHIP` ขึ้นไป: เลขที่ ลูกค้า ที่อยู่ วันที่ส่ง รายการและจำนวน (ไม่มีราคา) | logistics |
| `v_user_directory` | `id, full_name, role` ของผู้ใช้ที่ active | ผู้ Allocate เลือกพนักงานขาย |

### 6.4 RPC (PostgreSQL functions)
ทุกฟังก์ชัน: `SECURITY DEFINER`, `set search_path = public`, ตรวจ role/ความเป็นเจ้าของ/สถานะภายใน, ล้มเหลวด้วย `RAISE EXCEPTION USING MESSAGE = 'E_…'`

| กลุ่ม | ฟังก์ชัน |
|---|---|
| Foundation | `fn_next_doc_no(prefix)`, `fn_set_user_role(user_id, role, is_active)` |
| 1.0 | `fn_create_lot`, `fn_update_lot`, `fn_cancel_lot`, `fn_receive_lot(lot_id, received_qty_kg)` |
| 2.0 | `fn_request_price(lot_id)`, `fn_decide_price(request_id, approve, price_per_kg, reason)`, `fn_set_lot_price(lot_id, price_per_kg, reason)` |
| 3.0 | `fn_create_demand`, `fn_allocate(lot_id, sales_user_id, qty_kg, demand_id)`, `fn_confirm_allocation(id)`, `fn_reject_allocation(id, reason)`, `fn_cancel_allocation(id, reason)`, `fn_expire_allocations()` |
| 4.0 | `fn_create_so`, `fn_add_so_line(so_id, allocation_id)`, `fn_remove_so_line`, `fn_confirm_so(so_id)`, `fn_cancel_so(so_id, reason)` |
| 5.0 | `fn_issue_fish(po_line_id, qty_kg)`, `fn_record_output(po_line_id, output_qty_kg, note)`, `fn_complete_production(po_id)` |
| 6.0 | `fn_plan_delivery(so_id, …)`, `fn_update_delivery_status(delivery_id, status, note)`, `fn_confirm_delivery(delivery_id, received_by, proof_path)`, `fn_fail_delivery(delivery_id, reason)` |
| 7.0 | `rpt_pool_summary()`, `rpt_pipeline_summary(from, to)`, `rpt_margin(from, to, group_by)`, `rpt_delivery_status(from, to)` |

### 6.5 Triggers
- `trg_set_updated_at` ทุกตารางที่มี `updated_at`
- `trg_audit` บนตารางธุรกรรมทั้งหมด (บันทึก old/new)
- `trg_pool_ledger_immutable` บล็อก UPDATE/DELETE บน `pool_ledger`
- `trg_pool_ledger_nonneg` ตรวจผลรวม ledger ของ Lot ต้องไม่ติดลบหลังเพิ่มแถว
- `handle_new_user` บน `auth.users` สร้าง `profiles`

### 6.6 รหัสข้อผิดพลาด (RAISE EXCEPTION message)
`E_FORBIDDEN`, `E_NOT_FOUND`, `E_INVALID_STATE`, `E_QTY_INVALID`, `E_INSUFFICIENT_STOCK`, `E_NO_APPROVED_PRICE`, `E_NOT_OWNER`, `E_EXPIRED`, `E_ALREADY_PROCESSED`, `E_DUPLICATE_OPEN_REQUEST`, `E_CUSTOMER_REQUIRED` (v48)

### 6.7 RLS
- เปิด RLS ทุกตาราง; ทุก policy ตรวจ `profiles.is_active = true` ผ่านฟังก์ชัน `app_current_role()` (`SECURITY DEFINER`, `STABLE`)
- **ตารางธุรกรรม (D1–D7, ledger, audit, notifications): มีเฉพาะ SELECT policy ตามตาราง 3.1; ไม่มี INSERT/UPDATE/DELETE policy สำหรับ `authenticated`** (เขียนผ่าน RPC เท่านั้น) ยกเว้น `notifications` ที่ผู้ใช้ update `read_at` ของตนเองได้
- ตาราง Master เขียนตรงได้ตามสิทธิ์: `fish_species`, `app_settings` (admin), `customers` (sales, admin), `price_rules` (ho_sales, executive, admin)
- sales: `allocations`, `fish_demands`, `sales_orders` (+lines) เห็นเฉพาะ `sales_user_id = auth.uid()`; `deliveries` เห็นเฉพาะที่ SO เป็นของตน
- View ที่ซ่อนต้นทุนใช้เจ้าของ view ที่มีสิทธิ์อ่านตารางฐาน และกรอง role ภายใน view/ฟังก์ชัน

---

## 7. หน้าจอ (React routes)

| Route | Role | FR |
|---|---|---|
| `/login` | ทุกคน | FR-0.1 |
| `/admin/users`, `/admin/master`, `/admin/settings` | admin | FR-0.2–0.3 |
| `/lots`, `/lots/new`, `/lots/:id` | purchase, ho_sales, executive, admin | FR-1.x |
| `/pool` | purchase, ho_sales, production, executive, admin | FR-3.4, FR-7.1 |
| `/pricing`, `/pricing/rules` | purchase, ho_sales, executive (กำหนด/อนุมัติราคาได้), admin | FR-2.x |
| `/demands` | sales (ของตน), allocator roles, executive | FR-3.1 |
| `/allocations`, `/allocations/new` | allocator roles, admin (Allocate); sales (ของตน — ยืนยัน/ปฏิเสธ) | FR-3.2–3.5 |
| `/orders`, `/orders/new`, `/orders/:id` | sales, ho_sales, executive, admin | FR-4.x |
| `/production`, `/production/:id` | production, ho_sales, executive, admin | FR-5.x |
| `/deliveries`, `/deliveries/:id`, `/deliveries/:id/print` | logistics, ho_sales, executive, admin; sales (ของตน — ดูสถานะ) | FR-6.x |
| `/dashboard` | executive, ho_sales, admin | FR-7.x |
| `/notifications` | ทุกคน | FR-0.5 |

**ข้อกำหนด UI**
- ซ่อนเมนู/ปุ่มตาม role (แต่ความปลอดภัยจริงอยู่ที่ RLS/RPC)
- ปุ่มเปลี่ยนสถานะทุกปุ่มมี confirm dialog และแสดงข้อความไทยตามรหัสข้อผิดพลาด
- ตารางทุกหน้ามีค้นหา/กรอง/เรียง/แบ่งหน้า
- หน้าฝ่ายขนส่งและฝ่ายผลิตใช้ง่ายบนแท็บเล็ต/มือถือ (ปุ่มใหญ่)
- ตัวเลข: น้ำหนัก 3 ตำแหน่ง, เงิน 2 ตำแหน่ง, วันที่ `dd/MM/yyyy`

---

## 8. ข้อกำหนดที่ไม่ใช่เชิงหน้าที่ (NFR)

| หมวด | ข้อกำหนด |
|---|---|
| ความปลอดภัย | RLS ทุกตาราง, ไม่มี service_role ใน client, ต้นทุนซ่อนจาก role ที่ไม่เกี่ยวข้อง, bucket `delivery-proof` เป็น private, ข้อมูลลูกค้าเก็บเท่าที่จำเป็น |
| ความถูกต้อง | ทุก RPC เป็น transaction เดียว, ใช้ row lock ป้องกัน Allocate/เบิกซ้อน, เรียกซ้ำแล้วไม่เกิดผลซ้ำ (idempotent โดยตรวจสถานะ), ห้ามสต๊อกติดลบ |
| ประสิทธิภาพ (เป้าหมาย) | หน้ารายการโหลด < 1 วินาทีที่ข้อมูล 10,000 Lot; RPC Dashboard < 2 วินาที (ตรวจที่ P95) |
| Auditability | `audit_log` ครบทุกการเปลี่ยนสถานะและการแก้ไขโดย admin |
| การทดสอบ | pgTAP (RPC, RLS, constraint), Vitest (utils/hooks), Playwright (E2E golden path ตามหัวข้อ 10) ต้องผ่านทั้งหมดก่อนปิด Phase |
| การจัดการเวอร์ชัน | schema ผ่าน `supabase/migrations` เท่านั้น, สร้าง type ด้วย `supabase gen types typescript`, ห้ามแก้ schema ผ่าน dashboard |
| Seed data | `supabase/seed.sql` มีผู้ใช้ทดสอบครบทุก role, ชนิดปลา, ลูกค้าตัวอย่าง (ข้อมูลทดสอบเท่านั้น) |
| การใช้งานภาษา | ข้อความ UI ภาษาไทยทั้งหมดผ่าน `th.ts` |

---

## 9. แผนพัฒนาสำหรับ Claude Code

### 9.1 โครงสร้าง repo
```
/CLAUDE.md                    # ข้อกำหนดทำงาน (ภาคผนวก B)
/docs/SRS.md                  # ไฟล์นี้
/supabase/migrations/*.sql
/supabase/tests/*.sql         # pgTAP
/supabase/seed.sql
/src/app/                     # routes, layout, guards
/src/features/{admin,lots,pricing,allocations,orders,production,deliveries,dashboard}/
/src/lib/{supabase.ts,errors.ts,format.ts}
/src/i18n/th.ts
/e2e/                         # Playwright
```

### 9.2 Phase

| Phase | ขอบเขต | ผลลัพธ์ | Definition of Done |
|---|---|---|---|
| P0 | Scaffold | Vite + React + TS + Tailwind, Supabase CLI, CI (lint, typecheck, test), `CLAUDE.md` | `npm run build` และ `supabase db reset` ผ่าน |
| P1 | Foundation | Auth, `profiles`, role guard, Master data, `doc_sequences`, `audit_log`, `notifications`, error mapping | login ตาม role ได้, RLS test ผ่าน, audit ทำงาน |
| P2 | โมดูล 1.0 | `auction_lots`, `pool_ledger`, `v_pool_balance`, RPC FR-1.x, หน้า `/lots`, `/pool` | AC FR-1.1–1.5 ผ่าน, สต๊อกติดลบไม่ได้ |
| P3 | โมดูล 2.0 | `price_rules`, `price_requests`, `v_lot_current_price`, `v_sellable_lots`, หน้า `/pricing` | AC FR-2.1–2.6 ผ่าน, sales ไม่เห็นต้นทุน |
| P4 | โมดูล 3.0 | `fish_demands`, `allocations`, RPC Allocate/ยืนยัน/ปฏิเสธ/หมดอายุ, หน้า `/demands`, `/allocations` | AC FR-3.1–3.6 ผ่าน, ทดสอบ Allocate พร้อมกัน 2 รายการแล้วไม่เกิน available |
| P5 | โมดูล 4.0 | `sales_orders`, lines, RPC FR-4.x, หน้า `/orders` | AC FR-4.1–4.5 ผ่าน, ยืนยัน SO สร้าง PO อัตโนมัติ |
| P6 | โมดูล 5.0 | `production_orders`, lines, RPC เบิก/ผลผลิต/ปิด, หน้า `/production` | AC FR-5.1–5.4 ผ่าน, ledger `CONSUME` ถูกต้อง |
| P7 | โมดูล 6.0 | `deliveries`, `delivery_events`, Storage, หน้า `/deliveries` + พิมพ์ใบจัดส่ง A4 | AC FR-6.1–6.4 ผ่าน |
| P8 | โมดูล 7.0 + ปิดงาน | `rpt_*`, `/dashboard`, E2E, ทดสอบประสิทธิภาพ, UAT | AC FR-7.x ผ่าน, E2E golden path ผ่าน, ไม่มี policy ที่เปิดเขียนตรง |

**กติกาทุก Phase:** 1 Phase = 1 PR ที่ประกอบด้วย migration + pgTAP + UI + Vitest; ห้ามเริ่ม Phase ถัดไปถ้ายังมี test ล้ม; อัปเดต `docs/CHANGELOG.md`; แจ้งผู้ใช้เมื่อพบข้อกำหนดที่ขัดกันหรือคลุมเครือแทนการเดา

---

## 10. สถานการณ์ทดสอบรับมอบ (UAT)

ตัวเลขด้านล่างเป็นข้อมูลทดสอบเพื่อตรวจตรรกะ ไม่ใช่ตัวเลขทางธุรกิจ

**Golden path**
1. purchase บันทึก Lot ประมูล 100 kg → รับเข้า Pool 98 kg → `cost_per_kg = total_cost ÷ 98`
2. purchase สร้างคำขอราคา → ho_sales อนุมัติราคา (เส้นทางทางเลือก: executive อนุมัติหรือกำหนดราคาโดยตรง → ราคาล่าสุดมีผลทันที)
3. ho_sales Allocate 50 kg ให้ sales A → available = 48 kg ทันที
4. sales A ยืนยันรับสิทธิ → สถานะ `CONFIRMED`
5. sales A สร้าง SO ผูก Allocation → ยืนยัน SO → ระบบสร้าง PO อัตโนมัติ
6. production เบิกปลา 50 kg → บันทึกผลผลิต → ปิดใบสั่งผลิต → SO `READY_TO_SHIP`
7. logistics วางแผนจัดส่ง → ออกใบจัดส่ง → `DISPATCHED` → `IN_TRANSIT` → `DELIVERED`
8. executive เห็นสต๊อก, ยอดขาย, กำไรขั้นต้น และสถานะขนส่งตรงกับข้อมูลข้างต้น

**กรณีผิดปกติที่ต้องผ่าน**
- Allocate เกิน available → `E_INSUFFICIENT_STOCK`; Allocate 2 รายการพร้อมกันรวมกันเกิน available → รายการหลังต้องล้มเหลว
- sales B ยืนยันสิทธิของ sales A → `E_NOT_OWNER`
- ยืนยันสิทธิซ้ำ → `E_ALREADY_PROCESSED`; ยืนยันสิทธิที่หมดอายุ → `E_EXPIRED`
- เพิ่มรายการ SO ของ Lot ที่ไม่มีราคาอนุมัติ → `E_NO_APPROVED_PRICE`
- purchase/sales/production/logistics เรียก `fn_decide_price` หรือ `fn_set_lot_price` → `E_FORBIDDEN`
- executive กำหนดราคาโดยตรงขณะมีคำขอ `PENDING` → คำขอเดิมเป็น `SUPERSEDED` และ `v_sellable_lots` แสดงราคาใหม่
- เบิกปลาเกินจำนวนที่จอง → `E_QTY_INVALID`
- sales query ตาราง `auction_lots` ตรง → ไม่เห็นข้อมูล (ต้นทุนไม่หลุด)
- client เรียก `UPDATE sales_orders SET status = …` ตรง → ถูกปฏิเสธ
- ส่งไม่สำเร็จ → SO กลับ `READY_TO_SHIP` และสร้างใบจัดส่งใหม่ได้
- ยกเลิก SO ก่อนเบิกปลา → Allocation เป็น `CANCELLED` และ available กลับมา

---

## ภาคผนวก A — Traceability (DFD → FR → ตาราง → RPC)

| DFD | FR | ตารางหลัก | RPC หลัก |
|---|---|---|---|
| 1.1 บันทึกผลประมูล | FR-1.1 | `auction_lots` (D1) | `fn_create_lot` |
| 1.2 แยกต้นทุน Lot | FR-1.2 | `auction_lots` (D1) | `fn_update_lot` |
| 1.3 รับปลาเข้า Pool | FR-1.3, FR-1.4 | `auction_lots`, `pool_ledger` (D1, D2) | `fn_receive_lot`, `fn_cancel_lot` |
| 2.1–2.2 ดึงต้นทุน/ส่งคำขอราคา | FR-2.1, FR-2.2 | `price_requests`, `price_rules` (D3) | `fn_request_price` |
| 2.3 บันทึกผลอนุมัติ / กำหนดราคา | FR-2.3–2.6 | `price_requests` (D3) | `fn_decide_price`, `fn_set_lot_price` |
| 3.1 รับความต้องการปลา | FR-3.1 | `fish_demands` (D4) | `fn_create_demand` |
| 3.2 Allocate ให้สิทธิจอง | FR-3.2, FR-3.5 | `allocations` (D4), `pool_ledger` อ่านผ่าน view (D2) | `fn_allocate`, `fn_cancel_allocation`, `fn_expire_allocations` |
| 3.3 Sales ยืนยันรับสิทธิ | FR-3.3 | `allocations` (D4) | `fn_confirm_allocation`, `fn_reject_allocation` |
| 3.4 บันทึกการจองและหักยอด Pool | FR-3.4, FR-3.6 | `allocations` (D4), `v_pool_balance` (D2) | (คำนวณตาม BR-02) |
| 4.1–4.3 SO | FR-4.1–4.5 | `sales_orders`, lines (D5), `allocations` (D4) | `fn_create_so`, `fn_add_so_line`, `fn_confirm_so`, `fn_cancel_so` |
| 5.1 สร้างใบสั่งผลิต | FR-5.1 | `production_orders`, lines (D6) | (เรียกภายใน `fn_confirm_so`) |
| 5.2 เบิกปลาจาก Pool | FR-5.2 | `pool_ledger` (D2), `allocations` (D4), lines (D6) | `fn_issue_fish` |
| 5.3 บันทึกผลผลิตจริง | FR-5.3 | lines (D6) | `fn_record_output` |
| 5.4 ปิดใบสั่งผลิต | FR-5.4 | `production_orders` (D6), `sales_orders` (D5) | `fn_complete_production` |
| 6.1–6.2 Routing/ใบจัดส่ง | FR-6.1, FR-6.2 | `deliveries` (D7) | `fn_plan_delivery` |
| 6.3 Tracking | FR-6.3 | `deliveries`, `delivery_events` (D7) | `fn_update_delivery_status` |
| 6.4 ยืนยันส่งมอบ | FR-6.4 | `deliveries` (D7), `sales_orders` (D5) | `fn_confirm_delivery`, `fn_fail_delivery` |
| 7.1–7.4 Dashboard | FR-7.1–7.5 | อ่านจาก D1, D2, D4–D7 | `rpt_*` |

---

## ภาคผนวก B — ข้อความสำหรับ `CLAUDE.md` (คัดลอกไปใช้)

```markdown
# CLAUDE.md — Fish MRP

Source of truth: docs/SRS.md. Follow phases in section 9; do not skip a phase.

## Hard rules
- Stack: React + TypeScript + Tailwind (Vite), Supabase (Auth, Postgres, RLS, Realtime, Storage).
- NO Supabase Edge Functions. All business logic lives in PostgreSQL functions (RPC) and triggers.
- Client NEVER writes transaction tables directly. Every state change goes through a SECURITY DEFINER RPC
  with `set search_path = public`, and checks role, ownership and state inside the function.
- Never put the service_role key in client code. Use the anon key only.
- Cost columns (auction_lots.total_cost, cost_per_kg, price_requests.cost_per_kg_snapshot) must never be
  readable by sales, production or logistics. Expose them only through cost-free views.
- Stock is an append-only ledger (pool_ledger). Never store a mutable balance column.
- Schema changes only via supabase/migrations. Regenerate types with `supabase gen types typescript`.
- Code comments in English. All UI text in Thai via src/i18n/th.ts.
- Use the exact enum names, table names and error codes from the SRS.

## Definition of done (every phase)
- Migration + pgTAP tests (RPC, RLS, constraints) + UI + Vitest, all green.
- No INSERT/UPDATE/DELETE RLS policy added for authenticated users on transaction tables.
- Update docs/CHANGELOG.md. Stop and ask when the SRS is ambiguous or contradictory.
```

---

## ภาคผนวก C — สมมติฐานและประเด็นที่ต้องยืนยัน

| รหัส | ประเด็น | ค่า default ที่ใช้พัฒนา | ผลกระทบถ้าเปลี่ยน |
|---|---|---|---|
| A-01 | ใครเป็นผู้ Allocate และตามกฎอะไร | Allocate ด้วยมือโดย `ho_sales`, `purchase` (ตั้งค่าได้ที่ `allocator_roles`); sales จองเองให้ demand ของตนได้ด้วย `fn_book_lots` โดยระบบเสนอล็อตราคาขายต่ำสุดก่อน — แก้ 2026-12-02 (migration v46) | ถ้าต้องการลำดับการเสนอแบบอื่น ปรับที่ `src/lib/lotPlan.ts` |
| A-02 | Allocation รอยืนยันกันยอดทันที (soft hold) | กันยอด available ทันที ต่างจาก DFD 3.4 ที่หักยอดหลังยืนยัน เพื่อกัน Allocate ซ้ำ | ถ้าไม่ต้องการ soft hold ต้องออกแบบการแข่งกันยืนยันใหม่ |
| A-03 | สิทธิหมดอายุถ้าไม่ยืนยัน | ไม่หมดอายุ (`allocation_hold_hours = null`); ตั้งค่าได้ | ตั้งค่าแล้วใช้ `pg_cron` เปลี่ยนเป็น `EXPIRED` |
| A-04 | สูตรต้นทุน/กก. | `total_cost ÷ received_qty_kg` | เปลี่ยนเป็นหารด้วยน้ำหนักประมูลได้ที่ `fn_receive_lot` |
| A-05 | การซ่อนต้นทุนจาก sales/production/logistics | ซ่อน | ปรับ view และ RLS |
| A-06 | ความสัมพันธ์ Allocation : รายการ SO : ใบจัดส่ง | Allocation 1 : รายการ SO 1 รายการที่เปิดอยู่ (จำนวนน้อยกว่าสิทธิได้ ส่วนที่เหลือคืน Pool ทันที — v48) และ SO ละ 1 ใบจัดส่งที่ไม่ใช่ `FAILED` | ถ้าต้องการส่งหลายเที่ยวต่อ SO ต้องแก้ schema D7 |
| A-07 | VAT, ใบกำกับภาษี, GL | ไม่รวมใน v1; ราคาไม่รวม VAT | เพิ่มคอลัมน์ภาษีและรายงาน |
| A-08 | ผลผลิต (output) | บันทึกเป็นน้ำหนัก kg + หมายเหตุ ยังไม่มี product master/สเปกสินค้า | ถ้ามีสินค้าสำเร็จรูปหลายประเภทต้องเพิ่ม master |
| A-09 | Tracking ขนส่ง | อัปเดตสถานะด้วยมือ ไม่มี GPS | เพิ่มพิกัด/ผู้ให้บริการภายนอก |
| A-10 | หลายคลัง/หลายสาขา | Pool เดียว | เพิ่ม `warehouse_id` ใน D1/D2 |
| A-11 | ปลาไม่พอสำหรับ demand | แสดง demand ที่ยัง `OPEN` บน Dashboard ไม่แจ้งจัดซื้ออัตโนมัติ | เพิ่มกฎแจ้งเตือน/สร้างงานจัดซื้อ |
| A-12 | ข้อความลายมือใต้ ① ในภาพร่าง ("ไม่ปลาทอ / ห้าวปลาทอ") อ่านไม่ชัด | ยังไม่ครอบคลุม | ต้องให้ผู้ใช้ระบุความหมายก่อนเพิ่ม |
| A-13 | ผลของการยกเลิก SO | Allocation คง `CONFIRMED` จำนวนในใบกลับเป็นส่วนว่างของสิทธิ sales นำไปลงใบใหม่ ลดจำนวน หรือคืนเข้า available เองด้วย `fn_release_allocation` — แก้ 2026-12-02 (migration v45) จากเดิม Allocation → `CANCELLED` | — |
| A-14 | หน่วยนับ | kg เท่านั้น | เพิ่มหน่วย/ตัวแปลงหน่วย |
| A-15 | `pg_cron` ใน Supabase | ใช้ได้ตามแผนที่ใช้งานอยู่ | ถ้าไม่มี ให้ตรวจหมดอายุตอนอ่าน/ยืนยันแทน (lazy expiry) |
| A-16 | ราคาแนะนำจากหลักเกณฑ์ | ใช้ 2 วิธี `markup_pct`, `margin_per_kg` | ต้องการกฎซับซ้อนกว่านี้ให้ระบุหลักเกณฑ์จริงของ HO Sales |
| A-17 | สิทธิกำหนดราคาของผู้บริหาร | executive อนุมัติ/ปฏิเสธคำขอและกำหนดราคาโดยตรงได้เทียบเท่า HO Sales (ใครอนุมัติก่อนมีผลทันที) ไม่มีเพดานวงเงินและไม่บังคับอนุมัติสองชั้น | ถ้าต้องการให้ผู้บริหารอนุมัติต่อจาก HO Sales (สองขั้น) หรือกำหนดเพดานราคา ให้เพิ่มสถานะ `PENDING_EXEC` และกฎเพดานใน `fn_decide_price` |
