# Changelog

## SmartFishFlow v2: หน้าราคาขายเป็นการ์ด พร้อมติดตามการจองต่อรอบราคา — 2026-12-14

- หน้าราคาขาย (`/fish/pricing`) ของ flow v2 แสดงกลุ่มน้ำหนักละหนึ่งการ์ด มีแถบสีและป้าย
  สถานะเด่นชัด: รอตั้งราคา (แดง), รออนุมัติ (ส้ม), พร้อมขาย (เขียว) ตัวกรองด้านบนนับจำนวน
  การ์ดในแต่ละสถานะ การ์ดรออนุมัติขึ้นก่อน
- การ์ดแสดงตัวว่าง/คงคลัง ต้นทุนต่อตัว ราคารอบปัจจุบันตัวใหญ่ พร้อมส่วนต่างจากต้นทุน
  คำขอราคาที่รออยู่แสดงในกล่องสีส้มพร้อมปุ่มอนุมัติ/ปฏิเสธบนการ์ด
- ประวัติการตั้งราคาบนการ์ด (ล่าสุด 4 รอบ) แต่ละรอบมีปุ่ม "จอง N ตัว" และการ์ดมีปุ่ม
  "ติดตามการจอง" เปิดหน้าต่างแสดงการจองของกลุ่มนั้นแยกตามรอบราคา: ใบจอง ลูกค้า ฝ่ายขาย
  วันที่จอง จำนวนจอง/คืน/อยู่ในใบสั่งขาย/คงจอง สถานะ และยอดรวม คลิกเลขใบจองไปหน้าใบจอง
- แท็บ "ประวัติทุกรอบ" ยังเป็นตารางเหมือนเดิม ไม่มี migration (บทบาทที่เข้าหน้านี้อ่าน
  ใบจองได้ทั้งหมดอยู่แล้วตาม RLS ของ v59)

## SmartFishFlow v2 R12: ใบแจ้งหนี้ตามน้ำหนักปลาจริง — 2026-12-14

`supabase/migration_v68.sql` (เจ้าของรันเองใน Supabase SQL Editor) เพิ่มตาราง
`fish_invoices`, ฟังก์ชัน `fn2_issue_invoice` / `fn2_void_invoice` และ trigger บน
`fish_piece_weights` ไม่แก้ของเดิม

ที่มา: เจ้าของสั่ง 14 ธ.ค. 2569 ให้ขั้นขนส่งออกใบแจ้งหนี้ได้ โดยคิดราคาจากน้ำหนักปลาจริง
(SRS v2 FR2-6.7, ภาคผนวก B ข้อ 23)

- หน้ารายละเอียดใบจัดส่งมีส่วน **ใบแจ้งหนี้**: ฝ่ายขนส่ง ฝ่ายขาย (ใบสั่งขายของตน) และผู้ดูแลระบบ
  กด "ออกใบแจ้งหนี้" ได้ 1 ใบต่อใบจัดส่ง
- ยอด = น้ำหนักที่ชั่งรายตัว × ราคา/กก. ของรายการ บวก VAT 7% เลขที่ `INV-YYYYMMDD-NNN`
- หน้าพิมพ์ A4 มีรายการ จำนวนตัว น้ำหนัก ราคา/กก. ยอดก่อนภาษี VAT ยอดรวม และจำนวนเงินเป็นตัวอักษร
- ผู้ดูแลระบบยกเลิกใบแจ้งหนี้ได้พร้อมเหตุผล ใบที่ยกเลิกยังเก็บไว้และพิมพ์มีตรา "ยกเลิก" แล้วออกใบใหม่ได้
- เมื่อออกใบแจ้งหนี้แล้ว แก้น้ำหนักที่ชั่งของใบนั้นไม่ได้จนกว่าจะยกเลิกใบแจ้งหนี้
- เทสต์: `supabase/tests/fish/p28_v2_invoice.sql`, `e2e/fish-v2-deliveries.spec.ts`, `src/lib/bahtText.test.ts`

## SmartFishFlow v2: ใบสั่งขายแสดงยอดจริงแทนประมาณการเมื่อชั่งครบ — 2026-12-14

- หน้ารายละเอียดใบสั่งขาย v2: รายการที่ฝ่ายผลิตชั่งครบทุกตัวแล้วแสดง "ยอดจริง" จากน้ำหนัก
  ที่ชั่ง ไม่แสดง "ยอดประมาณการ" และเมื่อชั่งครบทั้งใบ ยอดรวมแสดงเฉพาะยอดจริง
  ระหว่างที่ยังชั่งไม่ครบยังแสดงทั้งประมาณการและยอดที่ชั่งแล้ว
- ไม่มี migration

## SmartFishFlow: คลิกช่องวันที่ทุกช่องแล้วปฏิทินเปิด — 2026-12-14

- ช่องวันที่ทุกช่องในโมดูลปลา (ตัวกรองวันที่ของหน้าล็อต ใบสั่งขาย ขนส่ง และ Dashboard,
  วันที่ในแผนเส้นทาง, และช่องวันที่ในฟอร์ม/หน้าต่างต่าง ๆ) คลิกตรงไหนของช่องก็เปิดปฏิทิน
  ยังพิมพ์วันที่ได้เหมือนเดิม ไม่แตะหน้าของ Smart Inventory
- ไม่มี migration

## SmartFishFlow v2: คลิกช่องวันที่ในแผนส่งแล้วปฏิทินเปิด — 2026-12-14

- ช่องวันที่ในแผนส่ง (หน้าจองปลา, ปรับแผนส่งของใบจอง, แผนส่งของใบสั่งขาย) คลิกตรงไหน
  ของช่องก็เปิดปฏิทินให้เลือกวันได้ ไม่ต้องกดไอคอนเล็กท้ายช่อง ยังพิมพ์วันที่ได้เหมือนเดิม
- ไม่มี migration

## SmartFishFlow v2 R11: ปรับยอดตัวคงคลัง — 2026-12-14

`supabase/migration_v67.sql` (เจ้าของรันเองใน Supabase SQL Editor) เพิ่มฟังก์ชัน
`fn2_adjust_pool` ฟังก์ชันเดียว ไม่แตะตารางหรือฟังก์ชันเดิม

ที่มา: การปรับยอด Pool ของ v1 ใช้กับล็อต v2 ไม่ได้ บริษัทที่ใช้ v2 จึงเอาปลาที่ตาย
หรือเสียหายออกจากสต็อกไม่ได้ (เจ้าของสั่ง 14 ธ.ค. 2569, SRS v2 ภาคผนวก B ข้อ 22)

- หน้ารายละเอียดล็อต v2 มีปุ่ม **ปรับยอด** ต่อกลุ่มน้ำหนัก เฉพาะผู้ดูแลระบบ และเฉพาะ
  ล็อตที่อยู่ใน Pool เลือก "เอาออก" หรือ "คืนเข้า" ใส่จำนวนตัวและเหตุผล (บังคับ)
- เอาออกได้เฉพาะตัวที่ยังไม่ถูกจอง คืนได้เฉพาะตัวที่เคยเอาออกด้วยการปรับยอด
- ต้นทุน/ตัวไม่เปลี่ยน มูลค่าสต็อกลดตามตัวที่เอาออก กำไรไม่เปลี่ยน
- ทุกครั้งเป็นแถว "ปรับปรุง" ในประวัติการเคลื่อนไหวพร้อมเหตุผลและผู้ทำ
- เทสต์: `supabase/tests/fish/p27_v2_adjust_pool.sql`, `e2e/fish-v2-lots.spec.ts`

## SmartFishFlow v2 R10: ประมูลเป็นตัว ต้นทุนต่อตัว — 2026-12-13

`supabase/migration_v66.sql` (เจ้าของรันเองใน Supabase SQL Editor) เพิ่มคอลัมน์ที่
ว่างได้ (`auction_lots.purchase_cost`, `fish_lot_groups.price_per_pcs`,
`cost_per_pcs`, `fish_price_rounds.cost_per_pcs_snapshot`) แทนที่ `fn2_create_lot`
และ `fn2_update_lot` (เปลี่ยน argument) และฟังก์ชัน v2 บางตัว ไม่แตะตารางและ
ฟังก์ชันของ v1 ต้อง re-run v66 หลัง re-run v57, v58, v61, v63 หรือ v64

ที่มา: เจ้าของแจ้ง 13 ธ.ค. 2569 ว่าประมูลปลาเป็นตัวและรู้แค่ช่วงน้ำหนักตามกลุ่ม
น้ำหนักจริงฝ่ายผลิตชั่งตอนทำใบสั่งขาย (SRS v2 ภาคผนวก B ข้อ 21)

- **บันทึกล็อต** ไม่มีน้ำหนักรวม ราคา/กก. และจำนวนตัวรวมแยก แต่ละกลุ่มน้ำหนักใส่
  จำนวนตัวและราคา/ตัว ระบบรวมมูลค่าประมูลและแสดงช่วงน้ำหนักโดยประมาณ
- **รับเข้า Pool** นับจำนวนตัวอย่างเดียว แสดงต้นทุน/ตัวของแต่ละกลุ่มก่อนยืนยัน
  ค่าใช้จ่ายอื่นเฉลี่ยเท่ากันทุกตัว
- **ราคา** หน้าราคาแสดงต้นทุน/ตัวและต้นทุน/กก. โดยประมาณ (ค่ากลางของช่วงน้ำหนัก)
  รอบราคายังเป็นบาท/กก. ต่อกลุ่มเหมือนเดิม
- **Dashboard** สต๊อกมีต้นทุน/ตัวแทนกก. คงเหลือ กำไรคิดต้นทุนจากตัวที่เบิก ×
  ต้นทุน/ตัว
- หน้ารายการล็อตของบริษัทที่ใช้ v2 แสดงจำนวนตัวและตัวคงคลังแทนคอลัมน์กก.
- บน production ยังไม่มีล็อต v2 จึงไม่ต้องแปลงข้อมูล
- เทสต์: `supabase/tests/fish/p26_v2_pieces_cost.sql`, e2e ที่สร้างล็อต v2 ทุกไฟล์

## SmartFishFlow: ผู้ดูแลระบบลบลูกค้าได้ — 2026-12-13

`supabase/migration_v65.sql` (เจ้าของรันเองใน Supabase SQL Editor) แยกนโยบาย
`customers_write` ของ v13 เป็นเพิ่ม/แก้ (ฝ่ายขายและผู้ดูแลระบบ) กับลบ (ผู้ดูแลระบบ
เท่านั้น) ก่อนหน้านี้ฝ่ายขายลบลูกค้าผ่าน API ได้ ต้อง re-run v65 หลัง re-run v13

- หน้าลูกค้ามีปุ่มลบเฉพาะผู้ดูแลระบบ พร้อมหน้าต่างยืนยัน ลบแล้วสถานที่ส่งของลูกค้า
  หายไปด้วย
- ลูกค้าที่ถูกใช้ในความต้องการปลา การจอง ใบสั่งขาย หรือแผนส่งแล้ว ลบไม่ได้
  (foreign key) หน้าจอแนะนำให้ปิดใช้งานแทน
- เทสต์: `supabase/tests/fish/p25_customer_delete.sql`, e2e ใน
  `fish-v2-masters.spec.ts`

## SmartFishFlow v2 R9: รหัสสินค้า SAP และสเปกครบตามใบงานผลิต — 2026-12-10

`supabase/migration_v64.sql` (เจ้าของรันเองใน Supabase SQL Editor) เพิ่มคอลัมน์
ที่ว่างได้และค่าใหม่ของ `cut_tier` ไม่แตะตารางและฟังก์ชันของ v1 แทนที่ฟังก์ชัน
ของ v60–v63 บางตัว จึงต้อง re-run v64 หลัง re-run v60, v61, v62 หรือ v63

ที่มา: ไฟล์ "รหัสปลาสดและข้อมูลแล่" ของเจ้าของ (10 ธ.ค. 2569) และคำตอบของเจ้าของ
(SRS v2 ภาคผนวก B ข้อ 20)

- **รหัสสินค้า SAP ต่อกลุ่มน้ำหนัก** (FR2-0.1): `fish_weight_classes.sap_item_code`
  ห้ามซ้ำในบริษัทเดียวกันเฉพาะกลุ่มที่เปิดใช้ แก้ได้ที่หน้ากลุ่มน้ำหนัก
- **เอกสารพิเศษและกระบวนการพิเศษ** (FR2-0.6): `cut_tier` เพิ่ม `DOCUMENT` และ
  `SPECIAL_PROCESS` ตั้งค่าที่หน้าสเปก
- **การบรรจุ เอกสาร และกระบวนการพิเศษเลือกได้หลายข้อ** (FR2-4.2): Tier 1–3 ยังเลือก
  ได้ระดับละข้อ Tier 1 กับการบรรจุอย่างน้อยหนึ่งข้อยังบังคับ ราคา/กก. รวมส่วนปรับ
  ของทุกตัวเลือก
- **ตัวเลือก "อื่นๆ (ระบุ)"**: `fish_cut_options.requires_detail` ทำให้ฝ่ายขายต้อง
  พิมพ์รายละเอียด (ไม่เกิน 500 ตัวอักษร) เก็บใน `fish_so_line_options.detail`
- **ฝ่ายผลิตและขนส่งเห็นสเปกครบ**: `fn2_po_spec_rows` (ใหม่) ให้ทุกตัวเลือกพร้อม
  รายละเอียดต่อใบสั่งผลิต คอลัมน์สเปกของ `fn2_production_orders_rows`,
  `fn2_ship_schedules_rows`, `fn2_deliveries_rows` แสดงทุกตัวเลือกพร้อมรายละเอียด
  `rpt2_margin` แยกตามสเปกเฉพาะการแล่และการบรรจุ
- ทดสอบ: `supabase/tests/fish/p24_v2_spec.sql`, Vitest `fishOrderDraft.test.ts`,
  e2e `fish-v2-orders.spec.ts` และ `fish-v2-production.spec.ts`

## SmartFishFlow v2 R8: dashboard ผู้บริหาร คู่มือ และการสลับ flow — 2026-12-07

`supabase/migration_v63.sql` (เจ้าของรันเองใน Supabase SQL Editor) ไม่แก้ตาราง
และไม่แก้ฟังก์ชันของ v1 ยกเว้น `fn_set_fish_flow_version` ของ v56 (re-run v63
หลัง re-run v56)

- **Dashboard v2** (FR2-7.1–7.4): `rpt2_pool_summary` สต๊อกเป็นตัว/กก. ต่อกลุ่ม
  พร้อมมูลค่าต้นทุน, `rpt2_price_rounds` ผลขายตามรอบราคาและเวลาจนขายหมดกลุ่ม,
  `rpt2_margin` ยอดจริงเทียบต้นทุนตาม **วันที่เบิก** แยกชนิด/ลูกค้า/สเปก/วัน/
  สัปดาห์/เดือน, `rpt2_fulfilment` แผนส่งตามขั้นและที่ล่าช้า เปิดได้เฉพาะ
  executive, ho_sales, admin หน้า `/fish/dashboard` สลับตาม `fish_flow_version`
- **สลับ flow** (FR2-0.9): `fn_set_fish_flow_version` ปฏิเสธ (`E_INVALID_STATE`)
  เมื่อ flow ที่ออกยังมีงานค้าง (`fn_fish_flow_open_work`) ตรวจทั้งสองทิศทาง
  หน้าตั้งค่ามีปุ่มสลับพร้อมรายการงานค้าง
- **ปิดงานทดสอบ v1** (SRS v2 หัวข้อ 10): `scripts/fish-v1-closeout.sql` เจ้าของ
  รันเอง ปิดงานค้างผ่าน RPC ของ v1 ในนามผู้ดูแล Fish ไม่ลบข้อมูล ทั้งหมดหรือไม่
  เปลี่ยนเลย (SRS v2 ภาคผนวก B ข้อ 19)
- **คู่มือ v2**: `/fish/manual` สลับตาม flow มีภาพรวม ตัวอย่างใช้งานจริง งานตาม
  บทบาท การสลับ flow และสถานะ (`src/i18n/fishManualV2.ts`)
- ทดสอบ: `supabase/tests/fish/p23_v2_dashboard_cutover.sql` (รวมการรันสคริปต์
  ปิดงานบนข้อมูลทดสอบ), Vitest `fishReportV2.test.ts`, e2e
  `fish-v2-dashboard.spec.ts` (ผู้ใช้ทดสอบ `exec2`, `admin2`)

## SmartFishFlow v2 R7: ใบจัดส่งต่อแผนส่ง label หน้ากล่อง และ tracking — 2026-12-07

`supabase/migration_v62.sql` (เจ้าของรันเองใน Supabase SQL Editor) บริษัทที่ยัง
เป็น `v1` ไม่เห็นความเปลี่ยนแปลง ไม่แตะตาราง `deliveries` และฟังก์ชันของ v1

- **งานพร้อมส่ง** (FR2-6.1): view `v2_ship_schedules` แผนส่งที่ใบสั่งผลิตปิดแล้ว
  จัดกลุ่มตามวันที่ ไม่มีราคา
- **ใบจัดส่งต่อแผนส่ง** (FR2-6.3, BR2-14): ตารางใหม่ `fish_deliveries`,
  `fish_delivery_events` (SRS v2 ภาคผนวก B ข้อ 18) `fn2_plan_delivery` ออก
  `DL-…` พร้อมจำนวนกล่อง สาย ทะเบียน คนขับ ลำดับจุด ได้ใบเดียวที่ยังไม่ FAILED
  ต่อแผนส่ง แก้ได้ขณะวางแผน (`fn2_update_delivery_plan`) ใบจัดส่ง A4 ไม่มีราคา
- **จัดเส้นทาง** (FR2-6.2): `fn2_delivery_stops`, `fn2_route_deliveries`,
  `fn2_route_deliveries_by_road` ใช้พิกัดสาขาลูกค้า (ไม่มีใช้พิกัดลูกค้า)
  แผงเส้นทางเดิมใช้ร่วมกันโดยเลือก flow
- **label หน้ากล่อง** (FR2-6.4): `fn2_label_rows` หนึ่งแถวต่อกล่อง รหัสต้นทาง
  ของต้นทางหลัก ลูกค้า · สาขา วันที่ส่ง กล่อง n/N ขนาดตาม `fish_label_formats`
  (ไม่มีใช้ 100 × 75 มม.) หน้า `/fish/deliveries/:id/labels` ตั้ง `@page size`
- **Tracking และยืนยันส่งมอบ** (FR2-6.5, BR2-15): `fn2_update_delivery_status`,
  `fn2_confirm_delivery` (ผู้รับ + รูปหลักฐาน), `fn2_fail_delivery` แจ้ง sales
  สถานะ SO เป็น `IN_DELIVERY` / `DELIVERED` / กลับ `READY_TO_SHIP` ตามใบจัดส่ง
  ทุกใบ หน้า SO แสดงสถานะจัดส่งต่อใบสั่งผลิต
- **หน้าจอ**: `/fish/deliveries`, `/fish/deliveries/:id`, `/print` สลับตาม
  `fish_flow_version` เมนูขั้นที่ 6 มีคิวงานของ v2
- ทดสอบ: `supabase/tests/fish/p22_v2_deliveries.sql`, Vitest
  `fishDeliveryV2.test.ts`, e2e `fish-v2-deliveries.spec.ts` (ผู้ใช้ทดสอบ
  `logistics2`)

## SmartFishFlow v2 R6: ชั่งรายตัว เบิก ผลผลิต และปิดใบสั่งผลิต — 2026-12-07

`supabase/migration_v61.sql` (เจ้าของรันเองใน Supabase SQL Editor) บริษัทที่ยัง
เป็น `v1` ไม่เห็นความเปลี่ยนแปลง ไม่แก้ฟังก์ชันของ v1

- **ชั่งรายตัว** (FR2-5.2, BR2-11): `fn2_weigh(po_id, kg)` เพิ่มน้ำหนักทีละตัวใน
  ตารางใหม่ `fish_piece_weights` ไม่เกินจำนวนตัวของใบสั่งผลิต แก้น้ำหนักด้วย
  `fn2_update_weight` ตัวที่เบิกแล้วแก้ได้เฉพาะ admin และบันทึก `ADJUST` ใน Pool
- **ยอดเงินจริง** (BR2-09): `sales_orders.total_amount` = Σ น้ำหนักที่ชั่ง ×
  ราคา/กก. ของรายการ คำนวณใหม่ทุกครั้งที่ชั่ง/แก้/ยกเลิก ชั่งครบทุกตัวของ SO แล้ว
  แจ้ง sales เจ้าของ SO พร้อมยอดจริง `v2_so_lines` เพิ่ม `weighed_pcs`,
  `weighed_kg`, `amount` หน้า SO แสดงยอดจริงคู่กับยอดประมาณ
- **เบิก** (FR2-5.3, BR2-12): `fn2_issue(po_id)` เบิกตัวที่ชั่งแล้วและยังไม่เบิก
  เป็น `CONSUME` หนึ่งแถว (−ตัว, −กก.จริง) ใบสั่งผลิตเป็น `IN_PROGRESS` SO เป็น
  `IN_PRODUCTION` ตัวที่เบิกแล้วไม่นับเป็นตัวที่จองอยู่อีก (`fn2_group_held`,
  `v2_pool_balance`, `v2_sellable_groups` นิยามใหม่)
- **ผลผลิต** (FR2-5.4, BR2-13): `fn2_record_output` เก็บน้ำหนักผลผลิต เศษ และ
  หมายเหตุใน `fish_production_orders` แสดง yield = ผลผลิต ÷ น้ำหนักที่เบิก
- **ปิดงาน** (FR2-5.5, BR2-15): `fn2_complete_production` ต้องเบิกครบทุกตัวและ
  มีผลผลิต ใบสั่งผลิตเป็น `COMPLETED` SO เป็น `READY_TO_SHIP` แจ้ง logistics
- **หน้าจอ**: `/fish/production` และ `/fish/production/:id` สลับตาม
  `fish_flow_version` (การ์ดต่อแผนส่ง ไม่มีราคา, ช่องชั่งกด Enter ทีละตัว)
  view ใหม่ `v2_production_orders` เมนูขั้นที่ 5 มีคิวงานของ v2
- ทดสอบ: `supabase/tests/fish/p21_v2_production.sql`, Vitest
  `fishProductionV2.test.ts`, e2e `fish-v2-production.spec.ts` (ผู้ใช้ทดสอบ
  `production2`)

## SmartFishFlow v2 R5: ใบสั่งขายจากการจอง สเปก และใบสั่งผลิตต่อแผนส่ง — 2026-12-07

`supabase/migration_v60.sql` (เจ้าของรันเองใน Supabase SQL Editor) บริษัทที่ยัง
เป็น `v1` ไม่เห็นความเปลี่ยนแปลง ไม่แก้ฟังก์ชันของ v1

- **เปิดใบสั่งขายจากการจอง** (FR2-4.1, BR2-07): `fn2_create_so` สร้าง SO สถานะ
  `DRAFT` ใน `sales_orders` (`flow_version = 'v2'`) ให้ลูกค้าและฝ่ายขายของการจอง
  เพิ่มรายการได้จากทุกการจองของลูกค้ารายนั้น (ฝ่ายขายเดียวกัน) ไม่เกินตัวที่ว่าง
- **สเปกต่อรายการ** (FR2-4.2–4.3): Tier 1 และการบรรจุบังคับ, Tier 2 / 3 ไม่บังคับ
  เลือกจากตัวเลือกที่เปิดใช้ของบริษัท (`fish_so_line_options`)
- **แผนส่งต่อรายการ** (FR2-4.4): ตั้งต้นจากแผนส่งของการจอง แก้ได้ ตัวที่อยู่ใน SO
  ถูกหักออกจากแผนส่งของการจอง และกลับคืนเมื่อลบรายการหรือยกเลิก SO
- **ยืนยัน** (FR2-4.5, BR2-08, BR2-10): ราคา/กก. ล็อกเป็นราคาจอง + ส่วนปรับของสเปก
  ออกใบสั่งผลิตหนึ่งใบต่อแผนส่งหนึ่งแถวในตารางใหม่ `fish_production_orders`
  (SRS v2 ภาคผนวก B ข้อ 16) และแจ้ง production การจองที่ตัวทั้งหมดอยู่ใน SO
  ที่ยืนยันแล้วเป็น `CLOSED`
- **ยกเลิก** (FR2-4.6, BR2-16): ก่อนเริ่มผลิต ต้องมีเหตุผล ใบสั่งผลิตถูกยกเลิก
  ตัวและแผนส่งกลับไปที่การจอง
- **การจอง**: แก้แผนส่ง / คืนตัว / ยกเลิก ทำได้เฉพาะตัวที่ไม่อยู่ใน SO
  (`fn2_set_booking_schedules`, `fn2_cancel_booking` นิยามใหม่) `v2_booking_lines`
  เพิ่ม `in_so_pcs` และ `free_pcs` หน้าการจองมีปุ่มเปิดใบสั่งขาย
- **กันฟังก์ชัน v1**: trigger `trg_v2_so_guard` บน `sales_orders`,
  `sales_order_lines`, `sales_order_processing`, `production_orders`, `deliveries`
  ปฏิเสธการแก้ SO ของ v2 นอก RPC ของ v2 (`E_FLOW_VERSION`)
- **หน้าจอ**: `/fish/orders`, `/fish/orders/new`, `/fish/orders/:id` สลับตาม
  `fish_flow_version` ยอดประมาณจาก view `v2_so_lines` (ยอดจริงมาพร้อมการชั่งใน R6)
- ทดสอบ: `supabase/tests/fish/p20_v2_orders.sql`, Vitest `fishOrderDraft.test.ts`,
  e2e `fish-v2-orders.spec.ts` (ขั้นตอนร่วมของ v2 ย้ายไป `e2e/fishV2.ts`)

## SmartFishFlow v2 R4: จองปลาเป็นตัวพร้อมแผนส่ง — 2026-12-07

`supabase/migration_v59.sql` (เจ้าของรันเองใน Supabase SQL Editor) บริษัทที่ยัง
เป็น `v1` ไม่เห็นความเปลี่ยนแปลง ไม่แก้ฟังก์ชันของ v1

- **การจอง** (FR2-3.1–3.4, BR2-04, BR2-05): sales / admin จองจำนวนตัวของกลุ่มที่มี
  ราคาอนุมัติให้ลูกค้าที่มีรหัส SAP (`fn2_book`) ได้หลายกลุ่มในครั้งเดียว ล็อกกลุ่ม
  ตามลำดับ id แล้วบันทึกทั้งหมดหรือไม่บันทึกเลย เลขที่ `BKG-YYYYMMDD-NNN` แต่ละ
  รายการเก็บ `price_per_kg` และ `price_round_id` ของรอบที่มีผลตอนจอง ราคารอบใหม่
  ไม่กระทบการจองเดิม
- **แผนส่ง** (FR2-3.3, BR2-06, `fish_schedules`): แบ่งจำนวนตัวต่อวันที่ × สาขาของ
  ลูกค้า ผลรวมต้องเท่ากับจำนวนที่จอง วันที่ไม่ก่อนวันนี้ สาขาต้องเป็นของลูกค้าและ
  เปิดใช้
- **ตัวที่จองถูกกันทันที**: `v2_pool_balance.held_pcs` และ
  `v2_sellable_groups.available_pcs` หักตัวที่จองอยู่ broadcast `stock_changed` ต่อกลุ่ม
- **แก้แผนส่ง / คืนบางตัว / ยกเลิก** (FR2-3.5, BR2-16): `fn2_set_booking_schedules`
  วางแผนใหม่ได้ ถ้ารวมน้อยกว่าที่จองอยู่ ส่วนที่เหลือคืนเข้า Pool ทันที (ต้องมีเหตุผล)
  `fn2_cancel_booking` คืนทุกตัวและลบแผนส่ง การจองที่คืนครบทุกรายการเป็น `CANCELLED`
  (SRS v2 ภาคผนวก B ข้อ 15)
- **ยอดประมาณการ**: ตัวที่จองอยู่ × กก. เฉลี่ยต่อตัวที่รับจริง × ราคาที่ล็อก จาก view
  `v2_booking_lines` (sales เห็นเฉพาะของตน ไม่มีต้นทุน)
- **หน้าจอ**: `/fish/bookings`, `/fish/bookings/new`, `/fish/bookings/:id` (v2 เท่านั้น
  บริษัท v1 กลับหน้าภาพรวม) เมนูขั้นที่ 3 ของ v2 เป็น "จองปลา" และซ่อนความต้องการ /
  จัดสรรของ v1 (`stageForFlow`) ประวัติรอบราคาแสดงจำนวนตัวที่จองอยู่ต่อรอบ (FR2-2.1)
- ทดสอบ: `supabase/tests/fish/p19_v2_bookings.sql` และ race test การจองพร้อมกันใน
  `run.sh`, Vitest `fishBookingDraft.test.ts` และ `fishWorkflow.test.ts`, e2e
  `fish-v2-bookings.spec.ts` (เพิ่มลูกค้า SAP และสาขาของบริษัท OTHER)

## SmartFishFlow v2 R3: ราคารอบต่อกลุ่มน้ำหนัก — 2026-12-07

`supabase/migration_v58.sql` (เจ้าของรันเองใน Supabase SQL Editor) บริษัทที่ยัง
เป็น `v1` ไม่เห็นความเปลี่ยนแปลง ไม่แก้ฟังก์ชันของ v1

- **ราคาเป็นรอบต่อกลุ่ม** (FR2-2.2–2.4, BR2-03) ในตารางใหม่ `fish_price_rounds`
  แยกจาก `price_requests` ของ v1 (SRS v2 ภาคผนวก B ข้อ 14): purchase ขอพร้อม
  ราคาที่เสนอ (`fn2_request_price`), ho_sales / executive / admin อนุมัติ (แก้ราคา
  ได้) หรือปฏิเสธพร้อมเหตุผล (`fn2_decide_price`), executive / admin กำหนดราคาตรง
  มีผลทันที เหตุผลไม่บังคับ (`fn2_set_group_price`) อนุมัติแล้วเป็นรอบใหม่
  `round_no` + 1 รอบเดิมเป็น `SUPERSEDED` เปิดคำขอได้ครั้งละ 1 รายการต่อกลุ่ม
- **แจ้งเตือน** (5.8): คำขอใหม่ → ho_sales, executive; ราคาใหม่ → purchase และ
  sales (ลิงก์ไปหน้าปลาที่ขายได้); ปฏิเสธ → ผู้ขอ
- **หน้าราคาขาย v2** (`/fish/pricing`): กลุ่มที่ยังไม่มีราคา, รออนุมัติ, ราคาต่อกลุ่ม
  (ตัวว่าง กก. เฉลี่ย ต้นทุน/กก. ราคารอบปัจจุบัน ส่วนต่าง %) และประวัติทุกรอบพร้อม
  ผู้ขอ/ผู้อนุมัติ (FR2-2.1, 2.5)
- **ปลาที่ขายได้ v2** (`/fish/sellable`, `v2_sellable_groups`): กลุ่มที่มีราคาอนุมัติ
  และมีตัวว่าง พร้อมราคาและรอบ ไม่มีต้นทุน sales อ่านได้ อัปเดตผ่าน broadcast
  `price_changed` เดิม
- **กันข้อมูลปนกัน**: trigger `trg_price_requests_v2_guard` ทำให้ `fn_request_price`
  / `fn_set_lot_price` ของ v1 ใช้กับล็อต v2 ไม่ได้ (`E_FLOW_VERSION`)
- ข้อความ `E_DUPLICATE_OPEN_REQUEST` เปลี่ยนจาก "สำหรับล็อตนี้" เป็น "สำหรับรายการนี้"
  ให้ใช้ได้ทั้งสอง flow
- ทดสอบ: `supabase/tests/fish/p18_v2_pricing.sql`, Vitest `fishPriceRounds.test.ts`,
  e2e `fish-v2-pricing.spec.ts` (เพิ่มผู้ใช้ ho_sales / sales ของบริษัท OTHER)

## SmartFishFlow v2 R2: ล็อตนับตัวแบ่งตามกลุ่มน้ำหนัก และ Pool ตัว/กก. — 2026-12-07

`supabase/migration_v57.sql` (เจ้าของรันเองใน Supabase SQL Editor) บริษัทที่ยัง
เป็น `v1` ไม่เห็นความเปลี่ยนแปลง ไม่แก้ฟังก์ชันของ v1

- **ล็อต v2** (FR2-1.1, 1.2): บันทึกจำนวนตัวรวม (`auction_lots.total_pcs`,
  nullable — มีค่าเฉพาะล็อต v2) และแบ่งเป็นกลุ่มน้ำหนัก (`fish_lot_groups`)
  จำนวนตัวทุกกลุ่มรวมกันต้องเท่ากับล็อต กลุ่มน้ำหนักซ้ำไม่ได้ แก้หัวล็อตและกลุ่ม
  ได้ขณะ `AUCTIONED` (`fn2_create_lot`, `fn2_update_lot`, `fn2_set_lot_groups`,
  `fn2_cancel_lot`) ฟอร์มแสดงจำนวนตัวที่ยังไม่ได้แบ่ง น้ำหนักเฉลี่ยต่อตัว และเตือน
  เมื่อเฉลี่ยอยู่นอกช่วงของกลุ่มหรือน้ำหนักรวมของกลุ่มต่างจากล็อต
- **รับเข้า Pool ต่อกลุ่ม** (FR2-1.4, `fn2_receive_lot`): จำนวนตัวและน้ำหนักรับจริง
  ต่อกลุ่ม กลุ่มที่ไม่ได้รับใส่ 0 ได้ ต้นทุน/กก. = ต้นทุนรวม ÷ น้ำหนักรับจริงรวม
  (BR2-02) ledger `RECEIVE` ต่อกลุ่ม (`pool_ledger.lot_group_id`, `qty_pcs`)
- **Pool v2** (FR2-1.5, `v2_pool_balance`): ตัวคงคลัง / จองแล้ว / ว่าง, กก.,
  เฉลี่ย กก./ตัว, อายุใน Pool ต่อล็อตและกลุ่ม พร้อมสรุปตามชนิดและกลุ่มน้ำหนัก
  (ตัวที่จองเป็น 0 จนถึง R4; sales เห็นตั้งแต่ R3)
- **กันข้อมูลปนกัน**: trigger `trg_pool_ledger_v2` บังคับว่าแถว ledger ของล็อต v2
  ต้องระบุกลุ่ม และตัวคงเหลือของกลุ่มติดลบไม่ได้ ฟังก์ชัน v1 (`fn_receive_lot`,
  `fn_adjust_pool`) ใช้กับล็อต v2 ไม่ได้ (`E_FLOW_VERSION`)
- หน้า `/fish/lots/new`, `/fish/lots/:id`, `/fish/pool` สลับตาม
  `fish_flow_version` (`FlowSwitch`) หน้ารายการล็อตแสดงคอลัมน์จำนวนตัวเมื่อเป็น v2
  ล็อตที่บันทึกก่อนสลับเป็น v2 ยังเปิดด้วยหน้า v1
- ทดสอบ: `supabase/tests/fish/p17_v2_lots.sql`, Vitest `fishLotGroups.test.ts`,
  e2e `fish-v2-lots.spec.ts` (บริษัท OTHER ใน e2e ตั้งเป็น v2)

## SmartFishFlow v2 R1: master data และค่าตั้ง flow — 2026-12-07

`supabase/migration_v56.sql` (เจ้าของรันเองใน Supabase SQL Editor) ไม่เปลี่ยน
พฤติกรรมของ flow เดิม: ตารางใหม่ทั้งหมด เพิ่มคอลัมน์ nullable 2 คอลัมน์
(`customers.sap_code`, `fish_depots.origin_code`) และไม่แก้ฟังก์ชันเดิม

- **กลุ่มน้ำหนัก** (`fish_weight_classes`, `/fish/master/weight-classes`): ช่วง
  น้ำหนักต่อตัวต่อชนิดปลา นับรวมค่าต่ำสุด ไม่รวมค่าสูงสุด ช่วงที่เปิดใช้ของชนิด
  เดียวกันห้ามซ้อนกัน (`E_QTY_INVALID`)
- **ลูกค้า**: รหัส SAP ไม่ซ้ำในบริษัท, **นำเข้า Excel** (admin) แสดงตัวอย่างและ
  แถวที่ผิดก่อนยืนยัน บันทึกทั้งไฟล์หรือไม่บันทึกเลย (`fn2_import_customers`,
  `E_IMPORT_INVALID`), ที่อยู่ในไฟล์เป็นสถานที่ส่งหลัก; **สถานที่ส่ง**
  (`fish_customer_sites`) sales และ admin เพิ่ม/แก้ได้; ค้นหาแบบ text clue
  `fn2_search_customers` (ใช้ใน R4)
- **สเปกการแล่และบรรจุ** (`fish_cut_options`, `/fish/master/cut-options`): Tier 1–3
  และบรรจุ ส่วนปรับราคา บาท/กก. ว่างได้ทุกตัวเลือก พร้อมค่าตัวอย่างของเจ้าของ
- **รหัสต้นทาง** บนหน้าต้นทางจัดส่ง และ **ขนาดสติกเกอร์** (`fish_label_formats`,
  `/fish/master/labels`) ค่าเริ่มต้น 100 × 75 มม.
- **ค่าตั้ง `fish_flow_version`**: ทุกบริษัทเริ่ม `v1`; หน้าตั้งค่าระบบแสดงค่า
  ปัจจุบัน ปุ่มสลับเปิดใน R8 พร้อมการตรวจงานค้าง (`fn_set_fish_flow_version` มีแล้ว)
- รหัส error ใหม่ `E_FLOW_VERSION`, `E_NOT_WEIGHED`, `E_INVALID_DATE`,
  `E_DUPLICATE`, `E_IMPORT_INVALID` พร้อมข้อความไทยและวิธีแก้ในคู่มือ
- ทดสอบ: `supabase/tests/fish/p16_v2_masters.sql`, Vitest
  `fishCustomerImport.test.ts`, e2e `fish-v2-masters.spec.ts`

## SmartFishFlow v2: SRS, DFD และแผน (R0) — 2026-12-07

เอกสารอย่างเดียว ไม่มี migration ไม่มีโค้ด

- **SRS v2** (`docs/SRS_Fish_MRP_v2.md`): ปลารายตัวต่อกลุ่มน้ำหนัก, ราคารอบต่อกลุ่ม
  (อนุมัติทุกรอบ รอบใหม่แทนรอบเก่า), Sales จองพร้อมแผนส่ง (จำนวนตัว × วันที่ ×
  สถานที่), ลูกค้ารหัส SAP นำเข้า Excel, SO สเปก 3 ระดับ + บรรจุ ปรับราคา บาท/กก.,
  ฝ่ายผลิตชั่งรายตัวเพื่อยอดเงินจริง, ใบจัดส่งต่อแผนส่ง, label หน้ากล่อง
- **DFD v2.1** (`docs/diagrams/fish-dfd-v2/`): PNG, draw.io และ PDF พร้อมต้นฉบับ
- **แผน R0–R8** (`docs/PLAN_Fish_MRP_v2.md`): flow v2 คู่ขนาน v1 สลับต่อบริษัทด้วย
  `fish_flow_version`; ข้อมูล v1 บน production เป็นข้อมูลทดสอบ ไม่แปลง
- `CLAUDE.md`: ชี้ source of truth ของงาน v2 และกฎไม่แก้ตัวฟังก์ชันของ v1

## คู่มือการใช้งาน SmartFishFlow ตามงานล่าสุด — 2026-12-03

หน้าจออย่างเดียว ไม่มี migration แก้เฉพาะ `src/i18n/fishManual.ts`

- **ภาพรวม/ตัวอย่างใช้งานจริง**: ใบสั่งขายเริ่มจากตาราง "การจองที่ยังไม่ออกใบสั่งขาย",
  ติ๊กสิทธิใน popup, ระบุรูปแบบการแปรรูปให้ครบทุก กก. ก่อนยืนยัน (v52/v53);
  ใบสั่งผลิตแสดงรูปแบบการแปรรูป; วางแผนจัดส่งเริ่มที่วันที่ต้องส่ง, จัดเส้นทาง
  อัตโนมัติพร้อมแผนที่ (v54/v55), ใบพิมพ์เปิดในแท็บเดิม; แดชบอร์ดล็อตใน Pool
- **กรณีที่พบบ่อย** เพิ่ม: ยืนยันใบสั่งขายไม่ได้เพราะรูปแบบการแปรรูปไม่ครบ, จุดส่ง
  ไม่มีพิกัด, ใบจัดส่งไม่ขึ้นในเส้นทางของวันที่ต้องส่ง, ติดต่อ Google ไม่ได้
- **งานตามบทบาท**: admin ดูแลรูปแบบการแปรรูป ต้นทางจัดส่ง และหมุดลูกค้า;
  ผู้บริหารกำหนดราคาโดยไม่ต้องใส่เหตุผล (v50); ฝ่ายผลิตแก้รูปแบบการแปรรูปไม่ได้
- **สถานะ**: ป้าย "ใช้หมดแล้ว" ของล็อต และเงื่อนไขยืนยันใบสั่งขายร่าง

## วางแผนจัดส่งเริ่มที่วันที่ต้องส่งของ SO — 2026-12-03

- ฟอร์ม "วางแผนจัดส่ง" ตั้งวันที่ส่งเริ่มต้นเป็นวันที่ต้องส่งของใบสั่งขาย (เดิม
  เป็นวันนี้เสมอ) ถ้าวันนั้นผ่านไปแล้วหรือไม่มีจึงใช้วันนี้ การแก้ใบจัดส่งที่มีอยู่
  ยังใช้วันที่วางแผนเดิม เดิมถ้าไม่แก้วันที่ ใบจัดส่งไปอยู่วันนี้และไม่ขึ้นในแผง
  เส้นทางของวันที่ต้องส่ง (`defaultPlanDate`)

## ตาราง "การจองที่ยังไม่ออกใบสั่งขาย" ในหน้าสร้างใบสั่งขาย — 2026-12-03

หน้าจออย่างเดียว ไม่มี migration

- หน้าสร้างใบสั่งขายมีตารางด้านขวา (จอกว้าง; จอแคบอยู่ใต้ฟอร์ม) แสดงการจองของ
  ฝ่ายขายเจ้าของใบที่ยังไม่ได้อยู่ในใบสั่งขาย แยกตามลูกค้า: เลขสิทธิ, ล็อต/ชนิดปลา,
  กก. ที่ยังว่าง (ยอดว่างของ v45 — ขายไปบางส่วนแล้วเห็นเฉพาะส่วนที่เหลือ), ราคาอนุมัติ
  และป้าย "รอยืนยัน" สำหรับสิทธิที่ยังไม่ยืนยัน (นับ กก. ที่ยังไม่ตัดออกทั้งหมด)
- ปุ่ม "เลือก" ที่หัวกลุ่มลูกค้าเลือกลูกค้าในฟอร์มให้ทันที; admin ต้องเลือกฝ่ายขายก่อน
- test: Vitest `openBookings`, e2e `so-allocation-popup` ตรวจตารางและเลือกลูกค้าจากตาราง

## อายุใน Pool นับตามวันที่ปฏิทิน — 2026-12-03

- `daysSince` (อายุใน Pool ในหน้า Pool, popup แดชบอร์ดล็อต และหน้าราคาขาย)
  นับเป็นวันที่ปฏิทินตามเวลาไทย แทนช่วง 24 ชั่วโมงเต็ม: รับเข้าเมื่อวานไม่ว่าเวลา
  ไหนก็เป็น 1 วัน เดิมล็อตที่รับเข้าเมื่อวานช่วงบ่ายแสดง 0 จนครบ 24 ชั่วโมง
  ตอนนี้ตรงกับ `rpt_pool_summary.age_days` ของแดชบอร์ดผู้บริหาร (v33)

## แดชบอร์ดล็อตใน Pool ปลากลาง และป้าย "ใช้หมดแล้ว" — 2026-12-03

หน้าจออย่างเดียว ไม่มี migration

- **Pool ปลากลาง**: คลิกล็อตในตาราง "รายล็อต" เปิด popup แดชบอร์ดของล็อต —
  ตัวเลขรับเข้า/คงคลัง/กันไว้/พร้อมจัดสรร, วงกลมสัดส่วนปลา (เบิกออก, ปรับปรุงลด,
  กันไว้, พร้อมจัดสรร), แท่งเส้นทางของปลา (รับเข้า − เบิกออก ± ปรับปรุง = คงคลัง),
  กราฟยอดคงคลังตามเวลา, การจัดสรรของล็อตแยกตามสถานะและตามฝ่ายขาย และ
  "ข้อสังเกต" (สัดส่วนที่ใช้ไป, ส่วนที่กันไว้, ลำดับอายุเทียบล็อตชนิดเดียวกันที่ยัง
  พร้อมจัดสรร, ส่วนแบ่งของปลาชนิดนั้นใน Pool, สิทธิที่หมดอายุ) ไม่แสดงต้นทุน
- ฝ่ายผลิตเปิด popup ได้แต่เห็นเฉพาะยอดคงเหลือ (RLS ไม่ให้อ่าน `pool_ledger` /
  `allocations`) และไม่มีลิงก์ไปหน้าล็อต
- **ป้าย "ใช้หมดแล้ว"** หน้าตัวเลขคงเหลือของล็อตที่ไม่มีปลาเหลือ ทั้งหน้าล็อตปลา
  ประมูลและหน้า Pool (`DepletedBadge`)
- test: Vitest `lotInsights`, e2e golden path เปิด popup ทั้ง ho_sales และ production

## v55 — จัดเส้นทางตามระยะขับรถบนถนนจริง (Google) — 2026-12-02

เจ้าของโครงการขอให้จัดเส้นทางตามถนนจริงแทนระยะเส้นตรง และเลือกใช้ Google
(deviation ข้อ 10, SRS FR-6.5)

- **`fn_route_deliveries_by_road(วันที่, สาย, ids, meters)`** หน้าเว็บขอตาราง
  ระยะขับรถทุกคู่จุดจาก Google Routes API (`computeRouteMatrix`) แล้วส่งให้ฐาน
  ข้อมูลเรียงใกล้ไปไกลเหมือน v54 แต่ใช้ระยะถนน ฐานข้อมูลตรวจว่าตารางครอบคลุม
  ใบจัดส่ง `PLANNED` ที่มีพิกัดของวันนั้นครบพอดี ไม่ครบหรือรูปแบบผิดได้
  `E_INVALID_STATE`; จุดที่ถนนไปไม่ถึงต่อท้าย จุดไม่มีพิกัดอยู่ท้ายสุด
- **หน้าจอ**: เมื่อมี `VITE_GOOGLE_MAPS_API_KEY` ส่วน "เส้นทางจัดส่ง" ใช้แผนที่
  Google วาดเส้นตามถนน (`computeRoutes`) แสดงระยะแต่ละช่วงและเวลาขับรวม (ไม่รวม
  รถติด) ผลจาก Google แสดงบนแผนที่ Google เท่านั้น
- **ถ้าไม่มี key, Google ไม่ตอบ หรือยังไม่ได้รัน v55** กลับไปใช้ระยะเส้นตรงของ v54
  พร้อมข้อความเตือน; แผนที่ปักหมุดลูกค้า/ต้นทางยังเป็น OpenStreetMap
- ส่งให้ Google เฉพาะพิกัด ไม่ส่งชื่อหรือที่อยู่ลูกค้า
- test: `p15_road_routing.sql`, Vitest `googleRoutes`; เพิ่ม dev package `@types/google.maps`
- **ต้องรัน `migration_v55.sql`** และตั้ง `VITE_GOOGLE_MAPS_API_KEY` (เปิด Maps
  JavaScript API + Routes API, จำกัด key ด้วย HTTP referrer ของโดเมนแอป) ก่อน build

## แก้ปุ่มพิมพ์ใบจัดส่งเด้งไปหน้า login — 2026-12-02

ปุ่ม "พิมพ์ใบจัดส่ง" เปิดแท็บใหม่ด้วย `target="_blank" rel="noreferrer"` แท็บใหม่จึง
โหลดแอปขึ้นมาใหม่และไม่ได้รับ `sessionStorage` จากแท็บเดิม ผู้ใช้ที่ไม่ได้ติ๊ก
"จดจำอุปกรณ์นี้" (โทเค็นอยู่ใน sessionStorage) จึงถูกส่งไป `/login` ทุกครั้ง

- หน้าใบจัดส่งเปลี่ยนปุ่มเป็น `<Link>` ของ react-router เปิดในแท็บเดิม ไม่โหลดแอปใหม่
- หน้าใบพิมพ์เพิ่มปุ่ม "กลับไปใบจัดส่ง" บนแถบเครื่องมือ (ไม่ติดไปบนกระดาษ)
- e2e `golden-path` เดิม `goto()` ตรงไปหน้าพิมพ์จึงไม่เจอบั๊กนี้ เปลี่ยนเป็นกดปุ่มจริง
- ไม่แตะฐานข้อมูล ไม่ต้องรัน migration

## v54 — จัดเส้นทางจัดส่งใกล้ไปไกล พร้อมแผนที่ — 2026-12-02

เจ้าของโครงการขอ demo เส้นทางจัดส่งในกรุงเทพ ให้ระบบเรียงจุดส่งจากใกล้ไปไกล
โดยมีต้นทางกำหนดใน master data (deviation ข้อ 10, SRS FR-6.5)

- **ตารางใหม่ `fish_depots`** (ต้นทางจัดส่ง) admin ดูแล ทุก role อ่านได้ ต้นทางหลัก
  ได้ 1 แห่งต่อบริษัท
- **`customers.lat / lng`** ปักหมุดบนแผนที่ OpenStreetMap หรือพิมพ์พิกัดเอง (ไม่บังคับ)
- **`fn_route_deliveries(วันที่, สาย)`** logistics/admin เรียงใบจัดส่งที่ยังไม่ออกจาก
  คลังของวันนั้น จากต้นทางไปจุดที่ใกล้ที่สุดทีละจุด (ระยะเส้นตรง) แล้วบันทึกลำดับ
  จุดที่ไม่มีพิกัดอยู่ท้าย; **`fn_delivery_stops(วันที่)`** ส่งจุดส่งพร้อมพิกัดให้แผนที่
- **หน้าจอ**: เมนูใหม่ "ต้นทางจัดส่ง"; หน้าลูกค้ามีแผนที่ปักหมุด; หน้าการขนส่งมี
  ส่วน "เส้นทางจัดส่ง" เลือกวัน/สาย กดจัดเส้นทาง เห็นแผนที่ ลำดับ ระยะแต่ละช่วงและรวม
- **DEMO**: `scripts/demo-bkk-routes.sql` สร้างต้นทางบางซื่อ ลูกค้า DEMO 8 ราย และ
  ใบจัดส่งพรุ่งนี้ 8 ใบผ่าน RPC จริง (ทดสอบใน `run.sh` ด้วย) ลบออกไม่ได้ทั้งหมด
  เพราะสมุดสต็อกและ audit log เป็น append-only
- test: `p14_routing.sql`, Vitest `geo`, e2e `delivery-route`; เพิ่ม package `leaflet`
- **ต้องรัน `migration_v54.sql`** ก่อนใช้หน้าจอใหม่

## v53 — ยืนยันใบสั่งขายได้เมื่อระบุรูปแบบการแปรรูปครบทุก กก. — 2026-12-02

เจ้าของโครงการพบว่าใบสั่งขายที่ระบุการแปรรูปไม่ครบ (90 จาก 100 กก.) ยังกด
ยืนยันได้ ตกลงว่า กก. รวมต้องเท่ากับที่สั่งพอดี และต้องระบุทุกใบ ขายทั้งตัวให้
เลือก "ทั้งตัว (ไม่แปรรูป)" เต็มจำนวน (deviation ข้อ 9, SRS FR-4.6)

- **`fn_trg_so_processing_fits`** เปลี่ยนจาก "ไม่เกิน" เป็น "เท่ากันพอดี" ตอนใบ
  ออกจากสถานะร่าง ขาดหรือเกินได้ `E_QTY_INVALID`; ใบที่ยืนยันไปแล้วไม่กระทบ
- ระหว่างร่างยังบันทึกรูปแบบที่ยังไม่ครบได้ (ทำต่อทีหลังได้)
- **หน้าจอ**: ปุ่มยืนยันใบสั่งขายกดไม่ได้จนกว่ารูปแบบที่บันทึกจะครบ พร้อมข้อความ
  บอกว่ายังขาดกี่ กก.; ยอดที่ยังไม่ระบุแสดงเป็น "ยังขาด X กก."
- test: p13 (ขาด/ไม่มีเลย/ขาด 0.001 กก. ยืนยันไม่ได้, ครบพอดียืนยันได้); test
  phase อื่นใส่รูปแบบครบก่อนยืนยันผ่าน `t_cover`; e2e golden path และ popup
- **ต้องรัน `migration_v53.sql`** — ใบร่างที่ค้างอยู่ต้องระบุให้ครบก่อนยืนยัน

## v52 — แปรรูปได้หลายรูปแบบต่อใบสั่งขาย พร้อม กก. — 2026-12-02

เจ้าของโครงการขอให้สั่งแปรรูปได้กี่รูปแบบก็ได้ แต่ละแบบระบุ กก. และ กก. รวม
ต้องไม่เกินที่สั่งขาย (รวมทุกล็อต) ตกลงว่าผูกกับทั้งใบ ไม่ใช่รายล็อต และส่วนที่
ไม่ได้แบ่งถือว่าไม่ระบุ (deviation ข้อ 9, SRS FR-4.6)

- **ตารางใหม่ `sales_order_processing`** (ใบสั่งขาย × รูปแบบ × กก.) อ่านได้ตาม
  สิทธิ์เดียวกับรายการใบสั่งขาย เขียนผ่าน RPC เท่านั้น
- **`fn_set_so_processing(so, items)`** แทนที่ทั้งชุดขณะใบเป็นร่าง ตรวจ กก. รวม
  ไม่เกินที่สั่ง รูปแบบไม่ซ้ำ และเป็นของบริษัทเดียวกัน
- **ยืนยันใบสั่งขายไม่ได้** ถ้าลบรายการจนรูปแบบรวมเกินที่สั่ง (trigger บน
  `sales_orders`)
- **ฝ่ายผลิต** เห็นรูปแบบและ กก. ของทั้งใบผ่าน `v_production_order_processing`
- **หน้าจอ**: ฟอร์มสร้างใบสั่งขายและหน้ารายละเอียด (ร่าง) มีช่องเพิ่มรูปแบบ +
  กก. หลายแถว แสดงรวม/ไม่ระบุ/เกิน; ช่องเลือกรายรายการใน popup ถูกเอาออก
- ข้อมูลรูปแบบรายรายการจาก v51 ย้ายเข้าตารางใหม่ (รวม กก. ต่อรูปแบบต่อใบ)
- test ใหม่ `supabase/tests/fish/p13_processing_split.sql`, Vitest `processingSplit`
  และ e2e popup
- **ต้องรัน `migration_v52.sql` ก่อนใช้หน้าจอใหม่**

## หน้าสร้างใบสั่งขาย: บอกขั้นตอนและแสดงรูปแบบการแปรรูป — 2026-12-02

ผู้ใช้หาช่องรูปแบบการแปรรูปไม่เจอ เพราะช่องนี้อยู่ใน popup สิทธิการจอง
- กล่องอธิบายแสดงขั้นตอน 1–4: เลือกลูกค้า → ดูสิทธิการจอง → ติ๊กสิทธิ ใส่จำนวน
  และเลือกรูปแบบการแปรรูป → สร้างใบสั่งขาย
- หลังเลือกสิทธิ ฟอร์มแสดงรายการที่จะสร้าง (เลขสิทธิ ล็อต กก. รูปแบบการแปรรูป)
- ไม่แตะฐานข้อมูล

## v51 — รูปแบบการแปรรูปต่อรายการใบสั่งขาย — 2026-12-02

ฝ่ายขายระบุได้ว่าแต่ละรายการต้องแปรรูปแบบไหน และฝ่ายผลิตเห็นในใบสั่งผลิต
(deviation ข้อ 9, SRS FR-4.6 เพิ่มใหม่, ตกลงกับเจ้าของโครงการ 2026-12-02)

- **master ใหม่ `fish_processing_methods`** (admin จัดการ หน้า ข้อมูลหลัก →
  รูปแบบการแปรรูป) ทุกบริษัทที่เปิด Fish ได้ค่าตั้งต้น 6 แบบ: ทั้งตัว (ไม่แปรรูป),
  แล่ฟิเล่, แล่ผีเสื้อ, หั่นท่อน/สเต๊กติดกระดูก, แล่แบบญี่ปุ่น (สามชิ้น), หั่นเต๋า
  แก้ชื่อหรือปิดใช้ได้ รูปแบบที่มีรายการใช้อยู่ลบไม่ได้
- **ใบสั่งขาย**: เลือกรูปแบบได้ใน popup ตอนติ๊กสิทธิ ในกล่องเพิ่มรายการ และ
  แก้ในตารางรายการขณะใบยังเป็นร่าง ไม่บังคับ (`fn_set_so_line_processing`)
- **ใบสั่งผลิต**: แต่ละรายการแสดงรูปแบบการแปรรูป (`v_production_processing`
  เพราะฝ่ายผลิตอ่านรายการใบสั่งขายตรงไม่ได้)
- test ใหม่ `supabase/tests/fish/p12_processing.sql`, Vitest และ e2e popup
- **ต้องรัน `migration_v51.sql` (หลัง v49, v50) ก่อนใช้หน้าจอใหม่**

## v50 — กำหนดราคาขายโดยตรงไม่บังคับเหตุผล — 2026-12-02

เจ้าของโครงการตกลงให้ผู้บริหารกำหนดราคาล็อตโดยตรงได้โดยไม่ต้องใส่เหตุผล
(deviation ข้อ 8, SRS FR-2.6 แก้ตาม)

- `fn_set_lot_price` ไม่ปฏิเสธเหตุผลว่างแล้ว เหตุผลว่างหรือเป็นช่องว่างล้วนเก็บเป็น
  null ใน `decision_note` เงื่อนไขอื่นเหมือนเดิม: executive/admin เท่านั้น,
  ล็อตต้อง `IN_POOL`, ราคาไม่ติดลบ, ราคาเดิมและคำขอที่รอเป็น `SUPERSEDED`,
  แจ้งเตือน purchase และ ho_sales
- หน้าราคาขาย: ช่องเปลี่ยนเป็น "เหตุผล (ไม่บังคับ)" และไม่บังคับกรอก
- test ใหม่ `supabase/tests/fish/p11_direct_price.sql`
- **ต้องรัน `migration_v50.sql` ก่อนใช้หน้าจอใหม่** ก่อนรัน การส่งเหตุผลว่าง
  จะถูกปฏิเสธด้วย `E_INVALID_STATE`

## หน้าสิทธิการจอง: จัดตารางใหม่ และป้ายสถานะอ่านออก — 2026-12-02

- ตารางรวมคอลัมน์ที่เกี่ยวกันไว้ด้วยกัน: เลขที่ + ชนิดปลา + ล็อต, ลูกค้า + พนักงานขาย,
  เวลา Allocate + หมดอายุ ชื่อลูกค้าและชนิดปลาจึงไม่ถูกบีบจนเหลือคำละบรรทัด
  ปุ่มอยู่แถวเดียวกัน ปุ่มคืน/ยกเลิกการจองเป็นสีแดง
- ป้ายสถานะของ Fish ทุกหน้าตามธีมของแอปแล้ว เดิม Tailwind อ่านโหมดมืดจากเครื่อง
  Mac ที่ตั้งโหมดมืดแต่แอปเป็นธีมสว่างจึงเห็นป้ายซีดอ่านไม่ออก
- หน้าจอเท่านั้น ไม่แตะฐานข้อมูล ไม่แตะ Smart Inventory

## ช่องวันที่ในฟอร์ม Fish แก้ไขได้บน Safari — 2026-12-02

ช่องวันที่ทุกช่องในฟอร์มอยู่ใน `<label>` ของ `Field` บน Safari การคลิกช่องจะเปิด
ปฏิทินแล้ว label ก็คลิกซ้ำจนปิดทันที ผู้ใช้จึงเปลี่ยน "วันที่ต้องส่ง" ไม่ได้

- เพิ่ม `DateField` ที่ผูก label ด้วย `htmlFor` แทนการห่อช่อง และมีปุ่มปฏิทินที่สั่ง
  `showPicker()` เปิดตัวเลือกวันที่ได้ทุกเบราว์เซอร์
- ใช้กับวันที่ต้องส่ง (สร้างใบสั่งขาย), วันที่ประมูล (ล็อต), วันที่ต้องการ (จองล็อต),
  วันที่วางแผนส่ง และช่วงวันที่ของกฎราคา ช่องกรองวันที่ในตารางไม่ได้อยู่ใน label
  จึงไม่ได้แก้ และไม่แตะ Smart Inventory

## ปรับหน้าตาตัวเลือกสิทธิการจองใน popup ใบสั่งขาย — 2026-12-02

ช่องจำนวนตั้งใจกว้าง `w-28` แต่ `inputCls` มี `w-full` ซึ่งชนะ ช่องเลยยืดเต็มแถว
และบีบชื่อล็อต เลขสิทธิ และราคา จนเหลือคำละบรรทัด

- แต่ละสิทธิเป็นการ์ด: ชื่อปลา · ล็อต, เลขสิทธิ, ที่ว่าง, ราคา/กก. อยู่ด้านซ้าย
  ช่องจำนวนกว้างคงที่พร้อมหน่วย "กก." อยู่ด้านขวา รายการที่ติ๊กมีกรอบและพื้นสีเน้น
  จำนวนที่ผิดเป็นกรอบแดง
- สรุปท้ายรายการแยกเป็น น้ำหนักรวม · ราคา/กก. (หรือราคาเฉลี่ย) · ยอดรวม (บาท)
  ยอดรวมตัวใหญ่สีเน้น
- ใช้ทั้ง popup หน้าสร้างใบสั่งขายและกล่อง "เพิ่มรายการ" หน้ารายละเอียดใบ
  (ไม่มีการเปลี่ยนฐานข้อมูลหรือพฤติกรรม)

## หน้าสร้างใบสั่งขายเลือกสิทธิ แก้จำนวน และบอกราคาขายเฉลี่ย — 2026-12-02

popup "สิทธิการจองที่จองไว้ให้ …" เดิมเป็นแค่รายการอ่านอย่างเดียว ต้องไปเพิ่ม
รายการอีกทีในหน้าใบสั่งขาย รอบนี้ให้เลือกและระบุจำนวนได้ในที่เดียว
(ไม่มีการเปลี่ยนฐานข้อมูล — ใช้ `fn_create_so` + `fn_add_so_line` เดิม)

- **ติ๊กเลือกสิทธิและแก้จำนวนสั่งได้ใน popup** ตั้งต้นเป็นจำนวนที่ยังว่างทั้งหมด
  ลดได้แต่ไม่เกินที่ว่าง ส่วนที่เหลือกลับเข้า Pool ทันทีที่เพิ่มรายการ (v45/v48)
  แล้วกด "ยืนยันจำนวนสั่ง"
- **ราคาขายเฉลี่ยถ่วงน้ำหนัก** เมื่อเลือกหลายล็อตที่ราคาต่างกัน สรุปท้ายรายการ
  บอกจำนวนรายการ น้ำหนักรวม ราคาเฉลี่ย/กก. และยอดรวม
- **สร้างใบพร้อมรายการในปุ่มเดียว** "สร้างใบสั่งขาย + N รายการ" สร้างหัวใบแล้ว
  เพิ่มรายการที่เลือกให้ทันที ถ้าเพิ่มรายการใดไม่ผ่าน จะบอกเลขใบที่สร้างไว้แล้ว
  พร้อมปุ่มเปิดใบนั้นต่อ
- **หน้ารายละเอียดใบสั่งขาย** ใช้ตัวเลือกชุดเดียวกัน (`AllocationPicker`) จึงได้
  สรุปราคาเฉลี่ยในกล่อง "เพิ่มรายการ" ด้วย

## v49 — ฐานข้อมูลบังคับเองว่าการจองต้องมีลูกค้า — 2026-12-02

v48 ปิดทางฝั่ง `fn_create_demand` และ `fn_book_lots` (เฉพาะตอนสร้างความต้องการ
ใหม่) แต่ยังเหลือช่องอยู่ และมีปลาค้างอยู่หลังช่องนั้นแล้ว

- `fn_allocate` เดิมรับ `demand_id` เป็น optional ผู้จัดสรรจึงสร้างสิทธิที่ไม่มี
  ลูกค้าได้ ซึ่งไม่มีใบสั่งขายใดค้นเจอและปลาค้างอยู่ถาวร ตอนนี้บังคับต้องมี
  ความต้องการ และความต้องการนั้นต้องมีลูกค้า (`E_CUSTOMER_REQUIRED`)
- `fn_book_lots` ตอนจองเพิ่มบนความต้องการเก่าที่ยังไม่มีลูกค้า ก็ถูกปฏิเสธ
  เช่นกัน
- สิทธิที่ไม่มีลูกค้าซึ่งค้างอยู่แล้ว ถูกเปลี่ยนเป็น CANCELLED และปลากลับเข้า
  Pool ทันที แตะเฉพาะรายการที่ยังไม่มีใครเริ่มใช้ (ยังไม่เบิก และไม่อยู่บน
  ใบสั่งขายที่ยังไม่ยกเลิก) รายการที่เลยขั้นนั้นไปแล้วปล่อยไว้ และ migration
  จะ RAISE NOTICE บอกจำนวน

ต้อง apply `supabase/migration_v49.sql` ใน Supabase SQL Editor

## สิทธิการจองผูกกับลูกค้าเสมอ และใบสั่งขายเห็นเฉพาะของลูกค้ารายนั้น — 2026-12-02

ต่อจาก v48 ซึ่งทำให้การจองทุกครั้งต้องระบุลูกค้า รอบนี้ไล่เก็บจุดที่หน้าจอยัง
ไม่ได้ใช้ลูกค้าเป็นตัวกรอง (ไม่มีการเปลี่ยนฐานข้อมูล)

- **หน้าสิทธิการจอง** เพิ่มคอลัมน์ลูกค้า ค้นหาด้วยชื่อลูกค้าได้ และไม่แสดง
  สิทธิที่ไม่มีลูกค้าอีกต่อไป — ใบสั่งขายค้นด้วยลูกค้า สิทธิที่ไม่มีลูกค้าจึง
  ไม่มีใครนำไปขายได้
- **หน้าสร้างใบสั่งขาย** popup "สิทธิการจอง" เดิมแสดงสิทธิทั้งหมดของพนักงานขาย
  ตอนนี้แสดงเฉพาะของลูกค้าที่เลือกไว้บนใบ และจะเปิดไม่ได้จนกว่าจะเลือกลูกค้า
- **หน้ารายละเอียดใบสั่งขาย** ตัดกลุ่ม "สิทธิที่ยังไม่ได้ระบุลูกค้า" ออก เหลือ
  เฉพาะของลูกค้าบนใบ
- **หน้า Allocate สิทธิ** ต้องเลือกความต้องการเสมอ เพราะลูกค้าของความต้องการคือ
  สิ่งที่ทำให้ใบสั่งขายค้นสิทธินั้นเจอ — กันไม่ให้เกิดสิทธิไร้ลูกค้าใหม่

## Fish MRP: the customer drives the booking, and unsold fish goes back — 2026-12-02

Four changes the project owner asked for, in `migration_v48.sql` (applied).

- **A booking names its customer.** บันทึกความต้องการและจองล็อต no longer offers
  "ไม่ระบุ"; `fn_create_demand` and `fn_book_lots` refuse a booking without a
  customer (`E_CUSTOMER_REQUIRED`). The sales order finds the bookings by
  customer, so an unnamed booking used to hold fish that nobody could then
  sell. Demands saved before this keep their blank customer and still work.
- **A booking can be lowered or cancelled.** สิทธิการจอง has a แก้จำนวน button
  that takes the new total and hands the difference back to the pool
  (`fn_release_allocation` now takes a quantity; leaving it out still releases
  everything free, as in v45). When the whole booking is free, the release
  button reads ยกเลิกการจอง, because that is what it does.
- **A sales order line gives the rest back.** Selling less than a booking has
  free now shrinks the booking to what the order takes and returns the
  remainder to the pool at once, instead of keeping it for the sales user
  (deviation 5 in CLAUDE.md, and SRS A-06 / BR-07, rewritten). The line picker
  shows only the bookings made for that order's customer, plus those an
  allocator granted without naming one, and says how much a smaller quantity
  will return. One booking can therefore be on only one open order at a time.
- **ราคาขาย leads with the lots that have no price.** A new first tab lists the
  lots in the pool that cannot be sold yet, with how long each has been there,
  and a ดูต้นทุน popup showing the auction, the receipt and the cost per kg —
  and the margin against the current price where there is one. No database
  change: the four roles that reach the page already read `auction_lots`, and
  sales, production and logistics still cannot.
- Tests: `p9_partial.sql` rewritten for the new rule, more cases in
  `p4_allocations.sql` and `p10_booking.sql`, the concurrency setup in
  `run.sh` reworked (two open orders can no longer share one booking), and
  `so-partial.spec.ts` covers แก้จำนวน and ยกเลิกการจอง end to end.

## Fish MRP: report every shortfall a booking leaves — 2026-12-02

Needs `migration_v47.sql`, not applied yet. No frontend change.

- v46 told ho_sales and purchase only when a lot gave less than a line asked
  for. The common shortfall is a plan that is short from the start because the
  pool is (100 kg wanted, 90 kg free: every line books in full), or a demand
  saved with nothing to book, and neither was reported (found by the Codex
  review of PR 30). `fn_book_lots` now tells them whenever the demand is still
  OPEN after the booking, with what it still lacks.
- Tests: three more cases in `p10_booking.sql`.

## Fish MRP: sales book lots themselves — 2026-12-02

Agreed with the project owner (deviation 6 in CLAUDE.md; SRS A-01, BR-05 and
FR-3.1 updated). Needs `migration_v46.sql`, which is not applied yet: apply it
before deploying this frontend.

- **One step from demand to booking.** บันทึกความต้องการ is now a booking
  dialog for sales: pick the species and the quantity, and the plan fills it
  from the lots with the lowest approved selling price first (same price: the
  lot received first). Every lot's quantity can be changed; clicking a lot
  number opens its details. Saving records the demand and books the lots in
  one call (`fn_book_lots`); the allocations are CONFIRMED at once.
- **No double booking.** `fn_book_lots` locks every lot of the plan in id order
  before reading any balance, then books each lot only what it really has at
  that moment, never more than asked. A lot someone else took first gives less
  or nothing; the result says what was booked, and the rest stays OPEN on the
  demand, with ho_sales and purchase told. จองล็อต on an open demand books
  more later. A booking that asks for more than the demand still needs is
  refused.
- **Numbers that stay current.** Every change to a lot's on-hand or held stock
  (pool ledger, allocations) is broadcast as `stock_changed` on the existing
  private topic, so open screens refetch by themselves. The sellable list also
  polls every 30 s and on focus. The dialog shows when it last updated, flashes
  a number that changed, marks a plan line above what is now free, and จัดแผนใหม่
  plans again from fresh numbers.
- ho_sales / purchase still allocate as before, for what sales could not book.
- Tests: `supabase/tests/fish/p10_booking.sql`, a race in `run.sh` (two
  bookings of the same lots in opposite orders: no deadlock, the lot is booked
  exactly to its quantity), Vitest for the planner (`src/lib/lotPlan.ts`), e2e
  `book-lots.spec.ts`.

## Fish MRP: sell part of an allocation — 2026-12-02

Agreed with the project owner (deviation 5 in CLAUDE.md; SRS A-06, BR-07,
BR-11, A-13 and FR-4.2 / FR-5.4 updated). Needs `migration_v45.sql`, which is
not applied yet: apply it before deploying this frontend.

- **Partial lines.** `fn_add_so_line(so, allocation, qty)` takes any quantity
  up to what the allocation still has free (not issued, not on an SO that is
  open). One allocation can feed several SOs, once per SO. Leaving `qty` out
  takes everything free, so a two-argument call still works.
- **The rest stays with the sales user.** Fish not on an SO is still held for
  them, and cancelling an SO no longer cancels its allocations: the quantity
  goes back to the allocation's free part. `fn_release_allocation` lets the
  owner (or admin) hand the free part back to the pool.
- **Production close.** The unissued part of the closed order goes back to the
  pool as before; the allocation becomes CONSUMED only when nothing is left on
  it, otherwise it stays CONFIRMED with the rest.
- **Add-line dialog.** Allocations booked through a demand for the SO's
  customer are listed first and ticked; each row has a quantity preset to what
  is free. The allocations page shows "ว่าง N กก." and a คืนส่วนที่เหลือ button.
- `fn_allocation_free_rows()` gives the free quantity and the demand's customer
  per allocation, with the same visibility as the allocation list.
- Tests: `supabase/tests/fish/p9_partial.sql` (partial lines, release, cancel,
  production close), p5 updated for the new cancel rule, e2e
  `so-partial.spec.ts`; the golden path ticks the line instead of clicking it.

## Responsive UI: phone, tablet, laptop and desktop — 2026-12-02

UI only. No migration, no RPC, no change to what any role may read or write.

- **Smart Inventory shell** (`AppLayout`, `Sidebar`, `Header`). The sidebar was
  fixed and the content was pushed aside by `ml-64`/`ml-16` at every width, so
  a phone got roughly half a screen. From `lg` up it still docks and collapses
  as before; below `lg` it is an off-canvas drawer with an overlay, opened by a
  hamburger in the header and closed by following a link, by the overlay, by
  Escape or by the ปิดเมนู row. Closed, it is `invisible`, so it stays out of
  the tab order and out of a screen reader's reach. The drawer always shows the
  full menu even when the docked sidebar is collapsed — an icon rail on a phone
  reads as nothing. This matches what `FishLayout` already did.
- **Super Admin console** got the same drawer, and its page padding and header
  now follow the same `p-3 / sm:p-4 / lg:p-6` scale as the other two shells.
  `/superadmin/modules` and `/superadmin/features` stack their two panes below
  `lg` instead of squeezing a 256px list beside the detail.
- **Login page**: the hero grid was a hard-coded `1.1fr 0.9fr`, and the brand
  column is hidden below `lg`, which left the sign-in card in the 0.9fr half of
  a phone screen. It is one column below `lg` now, with padding that scales and
  a top bar that drops the service banner when there is no room.
- **Tables**: every table that could outgrow the screen now sits in a scroll
  container (`.table-container` or the new `.table-wrap`) with a `min-w-*` that
  keeps the columns readable instead of crushing them. The two modals with a
  sticky header scroll both ways on the modal body itself, so the header keeps
  sticking.
- **Forms and stat grids**: dialog grids (`PlanDeliveryDialog`, price rules,
  demands, suppliers, create PO) stack below `sm`; four- and five-up stat grids
  fall back to two or three columns.
- **Modals**: the six overlays with no padding would touch the edges of a
  phone; they now have `p-4` and a `max-h-[90dvh]` panel that scrolls.
- **Global** (`src/index.css`): `.app-shell` gives the three shells a `100dvh`
  height with a `100vh` fallback, so a mobile browser's shrinking toolbar does
  not cut the layout; `.card` is tighter below `md`; fields are 16px below `md`
  so iOS Safari does not zoom the page on focus; buttons get a 44px target on a
  coarse pointer; table cells are tighter on a phone; `.pb-safe` / `.pt-safe`
  keep bars clear of the home indicator. `index.html` adds `viewport-fit=cover`.
- `e2e/golden-path.spec.ts` gains "Smart Inventory fits a phone and a tablet,
  with the menu as a drawer" (390×844 and 820×1180): `main` owns the full width
  with no sideways scroll, the closed drawer is unreachable, the hamburger
  opens it and a link closes it. The existing manual test now opens the drawer
  before clicking the menu, because at 768 the menu is no longer docked.

## Sales orders: allocations open in a popup, confirm without leaving — 2026-12-02

UI only.

- The "ดูสิทธิการจอง" link on `/fish/orders/new` was a navigation away from a
  half-filled form. It now opens a popup listing the owner's allocations:
  those already confirmed, and those still waiting for the sales user, which
  can be confirmed in place through `fn_confirm_allocation` (FR-3.3). The form
  keeps everything typed, and the count on the page updates.
- The full `/fish/allocations` page is still one click away from the popup.
- `e2e/so-allocation-popup.spec.ts` drives it end to end: ho_sales allocates,
  sales confirms from the popup without visiting the allocations page, and the
  note typed before opening it is still there afterwards.

## Sales orders: say that a line needs a confirmed allocation — 2026-12-02

UI only.

- `/fish/orders/new` creates the SO header alone, which left no sign that a
  line may only come from a CONFIRMED allocation of the owner (BR-07) and that
  an SO with no lines cannot be confirmed. The page now says so, and counts
  the allocations step 2 will actually offer — the same filter as the add-line
  dialog — with a link to `/fish/allocations`. For an admin the count waits
  until the owning sales user is picked.
- The golden path asserts that count with real data.

## Fish MRP: workflow-shaped navigation and milestones — 2026-12-02

UI only. No migration, no RPC, no change to what any role may read or write —
route guards and RLS are untouched.

- New `src/config/fishWorkflow.ts`: one map of the module's workflow — the
  seven steps in the order the work happens, which menu entries belong to each,
  which Fish MRP role acts in it, and what its pending queue is called.
- Sidebar (`FishLayout`) is grouped from that map: a numbered, collapsible
  group per step, with the count of documents waiting in it. A step opens by
  default when it is the user's own, when the current page belongs to it, or
  when it holds a single link. Overview, notifications, master data and the
  manual each keep a section of their own, so notifications never sit between
  two workflow steps. The header shows which step the current page is in.
- New `useFishWorkflow` counts the pending documents of each step
  (`head: true` counts, RLS decides what is counted, no cost column selected).
  A role that may not read a queue gets no number rather than a wrong zero.
- Module home page now shows, in order: what this user has to do next
  (`FishNextSteps`), the whole chain as milestones with the user's own steps
  highlighted (`FishWorkflowRail`), and the notifications section
  (`FishNotificationSection`, newest five + "mark all read"). The phase
  delivery plan, a build-time artefact, was dropped from it.
- All UI text in `th.fish.workflow`.
- `src/lib/fishWorkflow.test.ts` checks the map against the route guards in
  `App.tsx`: no role may be offered a menu entry or a queue link its guard
  would reject.

## Module dispatch: always choose when more than one module — 2026-11-28

- `/home` (`ModuleLanding`) no longer resumes the module used last. One
  granted module goes straight in; two or more always land on `/modules`
  so the user picks. `lastModule` is kept only as the "last used" marker
  on the launcher card.
- `RequireModule` now sends a user who has exactly one module into that
  module instead of to the launcher, so a single-module user never sees a
  one-card chooser.

## Module platform + Fish MRP P1 — 2026-11-28

Adds a module layer to the platform and the foundation phase of the Fish MRP
module. Smart Inventory is unchanged in behaviour.

### Database

`supabase/migration_v12.sql` — module platform

- `modules` catalog, owned by super_admin; seeded with `inventory` and `fish_mrp`
- `company_modules` — tier 1 grant (company → module), explicit opt-in
- `role_modules` — tier 2 grant (platform role → module), explicit opt-in
- `user_module_roles` — the role a user holds inside a module
- `can_access_module()`, `get_my_module_role()`, `module_role_vocabulary()`,
  `fn_set_module_role()`
- Backfill: every existing company gets `inventory`, open to all four platform
  roles, so nothing a user could reach before is lost. `fish_mrp` is granted to
  NSL Food Service only, open to `admin` and `executive`.

`supabase/migration_v13.sql` — Fish MRP P1 foundation (SRS section 9.2)

- All SRS enums, so P2–P8 need no enum churn
- `app_current_role()`, `app_in_scope()`, `app_can_see_cost()` role guard
- Master data: `fish_species`, `customers`, `app_settings`
- `doc_sequences` + `fn_next_doc_no()` (BR-01, Asia/Bangkok periods)
- `fish_audit_log` + `fn_trg_audit()` (BR-12)
- `notifications` + `fn_notify_roles()` / `fn_notify_user()` (FR-0.5)
- RLS on every table; transaction tables stay RPC-only for writes
- Settings defaults per appendix C: `allocation_hold_hours = null` (A-03),
  `allocator_roles = ["ho_sales","purchase"]` (A-01)

Both migrations are additive: no DDL on any pre-existing table, and the only
pre-existing function re-created (`update_updated_at`) has an identical body.

### Frontend

- `/home` dispatcher — skips the launcher for a single module, resumes the last
  module otherwise
- `/modules` launcher, and a module switcher in both headers
- `/superadmin/modules` — tier 1 grants per company
- `/admin/modules` — tier 2 grants per role, plus per-user module roles
- Fish MRP shell at `/fish/*`: overview with phase status, notifications,
  species, customers, settings, audit log
- `src/i18n/th.ts` (SRS section 2) and `src/lib/errors.ts` (FR-0.6)
- `authStore` loads the user's modules and module roles, and **fails open to
  Smart Inventory alone** when the module catalog cannot be read, so an
  unapplied migration cannot lock users out of the live app

`supabase/migration_v14.sql` — harden v12/v13 grants

Found by the Supabase security advisor immediately after v13 was applied.

- **Real defect:** `fn_notify_roles()` and `fn_notify_user()` shipped with no
  caller check and, through Postgres's default `EXECUTE` grant to `PUBLIC`,
  were reachable at `/rest/v1/rpc/...` by the `anon` role. Anyone could have
  posted arbitrary notification rows to any user. Both are now internal-only:
  all API grants revoked, plus a `current_user` check so a future accidental
  `GRANT` cannot reopen it.
- Every other v12/v13 function had its implicit `PUBLIC` grant revoked and
  `authenticated` granted explicitly, so `anon` can no longer reach any of them.
- `search_path` pinned on `module_role_vocabulary` and `trg_set_updated_at`,
  which had been missed.
- `doc_sequences` table privileges revoked, removing it from the API surface
  (its RLS-with-no-policy state already denied everything).

### Verified

- Both migrations apply, and re-apply, cleanly on Postgres 17
- Two-tier grant enforced independently: a supervisor holding a Fish MRP role
  is still denied while `role_modules` is off, and admitted once it is on
- `fn_set_module_role` rejects an unknown role (`E_INVALID_STATE`), an unknown
  module (`E_NOT_FOUND`) and a non-admin caller (`E_FORBIDDEN`)
- `fn_next_doc_no` produces `LOT-YYYYMMDD-NNN` and `SO-YYYYMM-NNNN` per BR-01
- RLS under the `authenticated` role: `sales` writes customers but is refused
  `fish_species`; `doc_sequences` and `fish_audit_log` are invisible to
  non-admins; another company's customer row does not leak
- `tsc -b`, `npm run build` and `npm run lint` clean for all new and changed
  files
- App boots; `/home`, `/modules` and `/fish` all redirect to `/login` when
  unauthenticated, with no console errors

### Applied to production

v12, v13 and v14 are applied to the `inventory` Supabase project
(`abhrghwszegwgkparkgb`). Post-apply checks on the live database:

- 10 new tables, RLS on all 10; 10 enums; 13 functions
- Access recomputed for all 14 real users: **0 lost Smart Inventory access**
  (3 admin, 4 executive, 1 super_admin, 6 supervisor). 8 users hold a Fish MRP
  role; none has module access without a role, so there are no dead ends
- Existing data untouched: 2,012 items, 288,715 transactions, 24,416 lots,
  14 profiles, 5 company_features, 60 role_permissions, 16 policies on
  pre-existing tables
- The pre-existing `audit_log` keeps its own shape
  (`user_email`, `ip_address`, `user_agent`, `payload`, `status`, …), which is
  why Fish MRP uses `fish_audit_log`
- Audit and `updated_at` triggers fire correctly after v14; a trigger function
  called directly is refused by Postgres ("trigger functions can only be called
  as triggers"), so its RPC exposure is not a way in
- Security advisor after v14: every finding introduced by this work is cleared

### Not yet done

- No authenticated UI walkthrough (needs a test login)
- pgTAP, Vitest and Playwright suites the SRS asks for are not set up yet
- The 6 supervisors have no Fish MRP role yet — assign at `/admin/modules` if
  they should use the module

## Lock down clear_all_data() — 2026-11-28

`supabase/migration_v15.sql` — applied to the `inventory` project.

A pre-existing hole, found by the security advisor while verifying v12–v14.
`public.clear_all_data()` was `SECURITY DEFINER` and:

- had **no caller check of any kind**
- was granted to `PUBLIC`, so the `anon` role could call it at
  `/rest/v1/rpc/clear_all_data`. The anon key ships in the JS bundle, so this
  needed no login and no stolen credentials
- ignored `company_id` entirely, deleting **every tenant's** rows — a
  cross-tenant wipe on a multi-tenant deployment
- had no `SET search_path`

At the time it was reachable, the tables held 2,012 items, 288,715
transactions and 24,416 lots.

Fixed, keeping the Import → Dangerous Zone feature working:

- caller must be signed in and active; then `super_admin`/`admin`, or any role
  whose company has explicitly granted `action.import.clear` in
  `role_permissions`. No default role carries that key, so a supervisor may
  import but not wipe
- deletes only `company_id = get_my_company_id()`
- `search_path` pinned; `anon` and `PUBLIC` lose `EXECUTE`, `authenticated`
  keeps it
- `inventory_lots` moved into the function, so the whole wipe is one
  transaction behind one authorization check

Client (`src/pages/admin/ImportPage.tsx`):

- the Dangerous Zone block is now gated on `action.import.clear`. It had **no
  permission check at all** — any user who could open the Import page saw it
- the RPC's error was being discarded. supabase-js returns rather than throws,
  so a refused `clear_all_data()` fell through to the raw `.delete()` calls
  that follow, which RLS would have carried out. Now checked and re-thrown

Verified on a throwaway Postgres 17 cluster with two companies before applying:

| caller | outcome |
|---|---|
| not signed in (`anon`) | `E_FORBIDDEN` |
| supervisor, no grant | `E_FORBIDDEN` |
| admin with `is_active = false` | `E_FORBIDDEN` |
| supervisor after admin grants `action.import.clear` | allowed |
| company A admin | allowed — company B kept all 10 rows in every table |

After applying: live data intact (2,012 / 288,715 / 24,416),
`anon` EXECUTE false, `authenticated` EXECUTE true, `search_path` pinned.

## Lock down receive_po_line() and rls_auto_enable() — 2026-11-28

`supabase/migration_v16.sql` — applied to the `inventory` project. The last two
`anon`-callable `SECURITY DEFINER` functions.

**`receive_po_line()` — a real hole.** `SECURITY DEFINER`, no caller check, no
company scope, reachable by `anon`. It inserts a Goods Receipt row into
`inventory_transactions` and advances `purchase_order_lines` /
`purchase_orders`, so anyone could have injected fake stock receipts into the
ledger without signing in. Fixed:

- caller must be signed in and active, then `super_admin`/`admin` or a role
  granted `action.import.execute` — receiving goods writes the ledger, so it
  needs the same standing as importing
- scoped to the caller's company on the PO lookup, the inserted transaction
  (which previously left `company_id` to the column default), the `moving_avg`
  price lookup and the PO status roll-up
- rejects null/non-positive quantity; errors now use the standard `E_*` codes
  instead of free-text English
- `search_path` pinned; `anon` and `PUBLIC` lose `EXECUTE`

Both PO tables are empty (0 rows), and `useReceivePOLine` in
`src/hooks/useSupabaseQuery.ts` is not used by any screen, so nothing changes
behaviourally today.

**`rls_auto_enable()` — flagged, but not actually reachable.** It returns
`event_trigger`, and Postgres refuses to call an event trigger function
directly. It backs the live `ensure_rls` event trigger that enables RLS on
every new `public` table — which is why the v12/v13 tables came up with RLS
already on. Event triggers run as their owner and need no `EXECUTE` grant, so
all grants were dropped and the body left untouched.

Verified on a throwaway Postgres 17 cluster with two companies that each had a
PO numbered `PO-1`, before applying:

| case | outcome |
|---|---|
| not signed in (`anon`) | `E_FORBIDDEN` |
| supervisor, no grant | `E_FORBIDDEN` |
| supervisor after `action.import.execute` granted | allowed |
| company A admin | allowed |
| negative quantity | `E_QTY_INVALID` |
| quantity over ordered | `E_QTY_INVALID` |
| unknown PO | `E_NOT_FOUND` |
| direct call to `rls_auto_enable()` | refused by Postgres |

Company A received 20 kg across two calls; company B's identically-numbered PO
stayed at `received_qty = 0` with no transaction rows. Amount used company A's
own `moving_avg`. After revoking the grants, creating a table still came back
with RLS enabled, so `ensure_rls` is intact.

After applying: `receive_po_line` anon=false / authenticated=true,
`rls_auto_enable` anon=false / authenticated=false, `ensure_rls` still enabled,
live row counts unchanged (288,715 / 2,012).

### Remaining `anon`-callable functions — checked, left as they are

Each was read rather than assumed:

- `enforce_role_change_governance()`, `fn_trg_audit()`, `handle_new_user()` —
  return `trigger`; Postgres refuses a direct call
- `get_my_role()`, `get_my_company_id()` — read-only `WHERE id = auth.uid()`;
  for `anon` that is NULL, so they return `'guest'` / NULL
- `clear_must_change_password()` — `UPDATE ... WHERE id = auth.uid()`, which
  matches no row for `anon`
- `get_login_public_stats()` — intentionally public for the login page. It
  exposes no row data, but it does publish aggregate counts (SKUs,
  transactions, lots) to anyone; worth deciding whether that is wanted

## inventory_lots tenant isolation + views under caller RLS — 2026-11-28

`supabase/migration_v17.sql` and `supabase/migration_v18.sql` — applied to the
`inventory` project. Clears the advisor's only ERROR-level finding.

### Why the views could not simply be flipped

Every one of the 24,416 `inventory_lots` rows had `company_id = NULL`: the lot
import inserts rows without one, and unlike the other data tables the column
had no default. `lots_select` worked around that with `OR company_id IS NULL`,
so every unassigned lot was readable by every tenant — harmless with one
company, a cross-tenant leak of lot quantities and costs the day a second one
is onboarded. `lots_modify` checked the caller's role but not their company,
so the import's `delete().eq('snapshot_date', …)` could remove another
tenant's lots for that date.

### v17 — inventory_lots

- backfilled `company_id` from **the company that owns each lot's item** (the
  `item_code` FK guarantees exactly one), not a hard-coded NSL id. A dry run
  first confirmed all 24,416 resolve to `nsl-food-service`, no orphans
- a `BEFORE INSERT` trigger applies the same rule to new rows, so the import
  code is unchanged and a service-role insert also gets the right company
- `company_id` is now `NOT NULL`
- `lots_select` → own company or super_admin; the `IS NULL` escape hatch is gone
- `lots_modify` → keeps its role list (super_admin, admin, supervisor), now
  scoped to the caller's company
- the `updated_at` trigger was disabled during the backfill so 24,416 rows do
  not look edited today

### v18 — 14 views to `security_invoker = on`

`v_item_wac`, `v_stock_onhand`, `v_lot_detail`, `v_lot_aging`, `v_vv_lots`,
`v_item_lot_summary`, `v_slow_moving`, `v_reorder_suggestions`,
`v_transfer_imbalance`, `v_monthly_summary`, `v_monthly_total`,
`v_active_item_count`, `v_stock_provenance`, `v_login_public_stats`. All 21
public views now run with the caller's RLS.

Seven views had been converted earlier, but three of them
(`v_inventory_turnover`, `v_stock_alerts`, `v_stock_position`) read
`v_stock_onhand`, which had not — so RLS was being bypassed one level down
regardless. `v_login_public_stats` is read only through the `SECURITY DEFINER`
RPC `get_login_public_stats()`, so the login page keeps its numbers.
Rollback for any one view: `ALTER VIEW public.<name> SET (security_invoker = off);`

### Verified

On a throwaway Postgres 17 cluster replicating the live policies verbatim
with two companies — 14/14 cases pass, including: backfill assigns by item
owner, `updated_at` preserved, an import-style insert without `company_id`
lands in the importer's company, inserting a lot for another tenant's item or
forcing another `company_id` is refused, **the import's clear-by-snapshot
step deletes only the importer's company (the other tenant kept all its
rows)**, executive can read but not delete, each tenant sees only its own,
super_admin sees all. Re-running v17 is a no-op.

On production, as a real supervisor and a real admin under RLS:

| check | result |
|---|---|
| baseline row counts, captured before v17 | 21 views + `inventory_lots` + login RPC |
| after v17 | all identical |
| after v18 | **all 26 identical** |
| full-content md5, 17 affected views, supervisor vs `postgres` (= old definer output) | **17/17 byte-for-byte identical** |
| views still `SECURITY DEFINER` | 0 |
| advisor `security_definer_view` (ERROR) | gone |

### Found while doing this — not changed

Blockers for onboarding a second company, worth fixing before that happens:

- Eleven tables default `company_id` to the hard-coded NSL id (`audit_log`,
  `import_logs`, `inventory_transactions`, `item_groups`, `items`,
  `purchase_order_lines`, `purchase_orders`, `stock_thresholds`, `suppliers`,
  `system_config`, `warehouses`). The app never sends `company_id`, so the
  default picks the owner. Measured on a test cluster with the live policies:
  an admin of a second company is **refused** on insert (their row gets NSL's
  id, which `WITH CHECK company_id = get_my_company_id()` rejects) — the second
  tenant cannot import or save at all. Only super_admin and the service role
  write successfully, and their rows are filed under NSL. *(An earlier version
  of this note said the second tenant's rows would land under NSL silently;
  that was wrong for ordinary users.)* Fixed in `migration_v19.sql` — see
  below
- `items.item_code` is globally unique and `inventory_lots_unique` is
  `(item_code, warehouse, batch_num, snapshot_date)` without `company_id`, so
  two tenants cannot hold the same item or batch codes
- `system_config` is keyed by `key` alone

### Pre-existing security findings (not from this work)

Still open, untouched — none at ERROR level:

- 8 functions have a mutable `search_path`, including `get_my_role`,
  `get_my_company_id` and `handle_new_user`
- Auth leaked-password protection is disabled (a dashboard setting)

## company_id defaults to the caller's company — 2026-11-28

`supabase/migration_v19.sql` — applied to the `inventory` project. The
request named 4 tables; the same defect was on 11, and the owner approved
fixing all 11 plus adding `NOT NULL` to 10 of them.

What it does:

- sets the default on all 11 tables to `get_my_company_id()` — the same value
  every write policy already requires
- `company_id NOT NULL` on 10 of them (production has 0 NULL rows in all 10);
  `audit_log` stays nullable because `recordAudit()` sends `company_id`
  explicitly and an audit row should not be lost to a constraint error
- aborts with the table name if any NULL row appears before the constraint

`scripts/seed-transactions.js` updated alongside it: it writes 7 of these
tables with the service role and never set `company_id`, relying on the NSL
default. It now resolves a company by slug (`SEED_COMPANY_SLUG`, default
`nsl-food-service`) and stamps every row. With `NOT NULL` and no hard-coded
default, it would otherwise fail.

Measured on a test cluster with the live policies, before → after:

| case | before | after |
|---|---|---|
| admin of a second company inserts an item | **refused** (RLS) | lands in their company |
| NSL admin inserts an item | NSL | NSL |
| super_admin inserts an item | NSL | NSL (their own company) |
| service role, no `company_id` | silently NSL | **refused** (`NOT NULL`) |
| service role, explicit `company_id` | allowed | allowed |
| second company's user writes an audit row | **refused** (RLS) | lands in their company |
| `audit_log` with explicit NULL (service role) | allowed | allowed |

Nothing changes for NSL users. Re-running v19 is a no-op.

After applying, on production: all 11 tables default to
`get_my_company_id()`, none still default to the NSL id, `NOT NULL` on all 10
intended tables, `audit_log` nullable. A real NSL admin inserting a
`system_config` row without `company_id` got `nsl-food-service`; the probe row
was removed. Row counts unchanged (2,012 items / 288,715 transactions /
24,416 lots / 23 system_config).

Not run: `scripts/seed-transactions.js` was syntax-checked only — it writes
sample data and should not be pointed at production.

## Master codes unique per company — 2026-11-28

`item_code`, warehouse `code` and `group_code` were globally unique, so a
second tenant could not reuse a code NSL already had. They are now unique per
company, and every join that matched on a code also matches on `company_id`.

### v20 — keys, foreign keys, views (expand)

- Primary keys become `(company_id, item_code)`, `(company_id, code)`,
  `(company_id, group_code)`. The old single-column uniques are kept as
  `*_transitional_key` so the current frontend's `ON CONFLICT` targets keep
  working until v23.
- Nine foreign keys become composite `(company_id, code)`, added `NOT VALID`.
- `inventory_lots_unique`, `stock_thresholds` and the transactions dedupe index
  get a company-scoped version alongside the old one.
- `fn_auto_expire_date` looks the item up in its own company.
  `fn_inventory_lots_company` uses the caller's company, and falls back to the
  item's owner only when exactly one company has that code; an ambiguous
  service-role insert is rejected.
- Every view joins, groups and takes its latest snapshot per company;
  `v_abc_analysis` ranks per company. `company_id` is appended as the last
  column of 18 views.

### v21 — validate the nine foreign keys

### v22 — latest snapshot through an index (partial)

Adds `idx_lots_company_snapshot` and reads each company's latest date from it.
Correct, but did **not** remove the slowdown v20 caused on the stock views
(~50 ms → ~300 ms). A LATERAL rewrite hit the statement timeout and was
reverted within minutes; an `ANY(ARRAY)` prefilter was rejected in a
rolled-back trial (`v_reorder_suggestions` 18.5 s). The file holds what is live.

### v23 — contract (applied after the frontend deploy)

Drops the `_transitional` keys and the old thresholds key, and swaps the
transactions dedupe index to the company-scoped one. Applied after the
frontend from `a4e6ab6` was deployed and the owner confirmed import and
thresholds worked. Checked in a rolled-back trial afterwards: a second
company can insert NSL's item, warehouse and group codes, an upsert on
`(company_id, item_code)` leaves NSL's row alone, the supervisor still sees
only NSL's row, and seven views hash identical to before.

### v24 — RLS helpers evaluated once per query (applied)

The real cause: every policy called `get_my_company_id()` / `get_my_role()`
once per row. v24 wraps each call in `(SELECT ...)`. Predicates are unchanged.
Production, supervisor, before → after v24 (hash pass, then warm count):

| View | before | after |
|---|---|---|
| `v_stock_onhand` | 550 | 50 / warm 25 |
| `v_stock_position` | 554 | 52 / warm 26 |
| `v_stock_alerts` | 563 | warm 27–35 |
| `v_slow_moving` | 2737 | 1055 |
| `v_transactions` | 5271 | 2095 |
| `v_abc_analysis` | 6425 | 1265 |

All 20 hashed views (excluding `v_login_public_stats`, which has `now()`)
returned identical count and hash before and after, as supervisor; admin
matched supervisor. The advisor no longer reports `auth_rls_initplan` on
these six tables; it still does on `user_profiles`, `audit_log`,
`user_module_roles` and `notifications`, which v24 did not touch.

### Frontend and scripts

- `importService.ts` stamps `company_id` on every upserted row and uses
  company-scoped conflict targets; `ensureWarehouses` / `ensureItems` look up
  codes within the caller's company.
- `AlertsPage.tsx` threshold upsert sends `company_id`, conflict
  `company_id,item_code,warehouse`.
- `scripts/seed-transactions.js` uses the same conflict targets.

### Verified

- Replica (local PG 17, generated from the production catalog): with one
  company all 21 views are identical before and after; with two companies
  sharing every code, isolation holds 19/19 per company and adding company B
  changes nothing NSL sees.
- Production after v20–v22: 20/21 views hash identical. `v_abc_analysis`
  differs in 6 rows, all ties on `total_out_value` with the same ABC class —
  the old view had no tiebreaker either.

### Deploy order

1. v20, v21, v22 — applied
2. v24 — applied
3. Frontend deployed to Firebase (`smartinventory-2026`)
4. v23 — applied

## RLS helpers once per query on four more tables — 2026-11-28

`supabase/migration_v25.sql` — the v24 change for `user_profiles`
(`profiles_write`), `audit_log` (`audit_log_insert`, `audit_log_read`),
`user_module_roles` (`user_module_roles_select`) and `notifications`
(`notifications_select`, `notifications_update_own`). `auth.uid()`,
`get_my_company_id()` and `get_my_role()` are wrapped in `(SELECT ...)`.
Predicates, commands and roles unchanged.

### Verified

- Rolled-back trial, then again on production after applying, as supervisor
  and admin: identical row count and hash on all four tables, identical
  number of `user_profiles` rows each can update (1 and 14), own
  `audit_log` insert allowed, insert under another `user_id` denied.
- `notifications` and `audit_log` are empty, so their read predicates were
  exercised on zero rows.
- The performance advisor no longer reports `auth_rls_initplan` anywhere.

### Found while doing this — not changed

- `profiles_read` on `user_profiles` is `USING (true)`: any signed-in user
  can read every profile in every company (email, role, company). Harmless
  with one tenant; a cross-tenant leak as soon as a second company has users.

## Fish MRP module renamed to SmartFishFlow — 2026-11-28

Display name only; the key `fish_mrp`, the `/fish` routes, tables and grants
are unchanged. `supabase/migration_v26.sql` updates `modules.name` /
`name_th`; v12's seed carries the new name so a re-run does not revert it.
In the UI, `th.fish.moduleName` is the single source; the two hard-coded
copies (`FishLayout` fallback, `FishAuditLogPage` subtitle) now use it.

## SmartFishFlow P2 — Module 1.0 lots and pool — 2026-11-28

SRS section 9.2 phase P2: FR-1.1–1.5, BR-02, BR-13. Applied to the
`inventory` project on 2026-11-28 (see "Applied to production" below).

### Database

`supabase/migration_v27.sql`

- `auction_lots` (D1): generated `total_cost`, `cost_per_kg` set on receipt,
  `lot_no` unique per company; checks that an `IN_POOL` lot has its receipt
  and a `CANCELLED` one has a reason
- `pool_ledger` (D2): append-only (`trg_pool_ledger_immutable` blocks UPDATE,
  DELETE and TRUNCATE), non-negative per lot (`trg_pool_ledger_nonneg`, under
  the lot row lock), sign per movement, company must match the lot
- `v_pool_balance`: cost-free, `security_invoker`, reads through
  `fn_pool_balance_rows()` (SECURITY DEFINER, filters role and company) so
  `production` can see balances without reading D1 or D2. `held_kg` is 0 until
  P4 redefines that function to subtract allocations
- RPCs: `fn_create_lot`, `fn_update_lot`, `fn_cancel_lot`, `fn_receive_lot`,
  plus `fn_adjust_pool`
- RLS: SELECT only, for purchase / ho_sales / executive / admin. No write
  policy, and no write privilege for `authenticated`; `anon` has none at all
- Grants per CLAUDE.md: every new function revoked from `PUBLIC`/`anon`;
  `fn_fish_require_role` is internal (no grant + `current_user` guard)
- `trg_audit` on `auction_lots`. Not on `pool_ledger`: `fn_trg_audit` keys
  rows by UUID and the ledger id is BIGINT; the ledger is its own trail

Two points the SRS left open, decided with the project owner:

1. `fn_adjust_pool(lot_id, qty_kg, reason)` is added. FR-1.4 says a lot in the
   pool is corrected with an `ADJUST` entry by admin, but SRS 6.4 lists no RPC
   for it. Admin only; a decrease may not exceed `available_kg`
2. `fn_receive_lot` accepts a received weight above the auctioned weight; the
   UI warns when the two differ by more than 10 %

Error codes used: invalid quantity or price → `E_QTY_INVALID`; missing reason
or date → `E_INVALID_STATE` (as `fn_set_module_role` already does for invalid
input); purchase editing an `IN_POOL` lot → `E_FORBIDDEN`.

### Frontend

- `/fish/lots` — search, filter (date range, species, status), sort, 25 per
  page, CSV export (UTF-8 BOM for Excel); shows auctioned / received weight,
  total cost, cost per kg, balance
- `/fish/lots/new` — purchase, admin
- `/fish/lots/:id` — details, cost, pool balance, ledger; edit, receive,
  cancel and adjust dialogs, shown by role and state as in SRS 3.2
- `/fish/pool` — totals, summary by species, per-lot balance and age in pool;
  production sees it but cannot open a lot
- Sidebar entries for lots and pool unlocked; overview marks P2 done
- `src/hooks/useFishLots.ts`, `src/lib/fishFormat.ts` (3-dp kg, 2-dp baht,
  `dd/MM/yyyy` in Asia/Bangkok), `src/components/fish/*`, strings in
  `src/i18n/th.ts`

### Verified

- `supabase/tests/fish/run.sh` on a throwaway Postgres 17: v27 applies twice
  cleanly; **75 passed, 0 failed**, covering
  - FR-1.1: `LOT-YYYYMMDD-NNN`, `AUCTIONED`, qty > 0, price ≥ 0, species of
    another tenant refused; only purchase and admin can create
  - FR-1.2: edit before receipt; after receipt admin only, `cost_per_kg`
    recomputed
  - FR-1.3: receive sets `cost_per_kg = total_cost / received`, one `RECEIVE`
    row, balance correct; twice → `E_ALREADY_PROCESSED`
  - FR-1.4: cancel needs a reason, only while `AUCTIONED`; adjust rules
  - RLS per SRS 3.1 for all seven roles, an inactive user and a second tenant
    (lots/ledger/balance visible: cost roles 4/4/2, production 0/0/2, sales,
    logistics, other tenant and inactive 0/0/0)
  - direct INSERT/UPDATE/DELETE as `authenticated` refused; `anon` cannot
    read either table or the view, or call any RPC
  - ledger UPDATE/DELETE/TRUNCATE refused even for the table owner; a row
    taking a lot below zero refused
  - two concurrent `-50 kg` adjusts on 90 kg: the second waits for the lock,
    then fails with `E_INSUFFICIENT_STOCK`; on-hand ends at 40
- Format and CSV helpers asserted in Node (no Vitest in the repo yet)
- `tsc -b`, `eslint` on every new or changed file, `npm run build`: clean
- Dev server: all four pages load, `/fish/lots` redirects to `/login` when
  signed out, no console errors

### Applied to production

v27 applied to `inventory` (`abhrghwszegwgkparkgb`) in one transaction.

- Structure matches the local run: RLS on both tables, one SELECT policy each,
  `v_pool_balance` is `security_invoker=on`, all five triggers present,
  `authenticated` holds SELECT only on the two tables and the view, `anon`
  holds nothing, `search_path` pinned on all nine new functions
- Existing data untouched: 2,012 items, 24,416 inventory lots, 14 profiles
- Rolled-back trial as real users (forced by a final exception; checked
  afterwards that no lot, ledger row, doc number, audit row or test species
  remained): admin created `LOT-YYYYMMDD-001` (total 5,400.00), received 98 kg
  (`cost_per_kg` 55.1020), second receive `E_ALREADY_PROCESSED`, adjust −8 to
  90 kg, adjust −91 `E_INSUFFICIENT_STOCK`, direct UPDATE/INSERT `42501`;
  executive sees the lot and balance and gets `E_FORBIDDEN` on create; a
  supervisor sees nothing and gets `E_FORBIDDEN`; the owner cannot delete
  ledger rows; two audit rows written
- Security advisor, before → after: `anon` SECURITY DEFINER 7 → 7;
  `authenticated` 17 → 23, the six new entries being exactly the client RPCs
  plus `fn_pool_balance_rows`, each of which checks role and company itself.
  No new `search_path` or RLS findings

**SmartFishFlow is currently switched off for NSL** (`company_modules
.is_enabled = false` for `fish_mrp`, last changed 05:45 UTC on 2026-11-28),
so no NSL user can open the module until a super_admin turns it back on at
`/superadmin/modules`. The trial enabled it only inside its rolled-back
transaction; the setting was not changed.

### Not yet done

- No signed-in walkthrough in the browser (needs the module re-enabled for
  NSL and a login per role)
- Only admin and executive are assigned as Fish MRP roles; purchase and
  production need users at `/admin/modules` before lots can be recorded by
  anyone other than admin
- Vitest and Playwright are still not set up (carried over from P1)

## SmartFishFlow P3 — Module 2.0 pricing and approval — 2026-11-28

SRS section 9.2 phase P3: FR-2.1–2.6, BR-14, A-16, A-17. Applied to the
`inventory` project on 2026-11-28 (see "Applied to production" below).

### Database

`supabase/migration_v28.sql`

- `price_rules`: master table, written directly by ho_sales / executive /
  admin under RLS (species must belong to the same company); `value ≥ 0`,
  `valid_to ≥ valid_from`
- `price_requests`: one `PENDING` and one `APPROVED` per lot, enforced by
  partial unique indexes (BR-14); checks that a `DIRECT` row has no requester
  and is never pending, an `APPROVED` row has a price and a decision time, a
  `REJECTED` row has a reason
- `v_lot_current_price` (invoker, cost roles only) and `v_sellable_lots`
  (cost-free, through `fn_sellable_lots_rows()`; purchase, ho_sales, sales,
  executive, admin)
- RPCs `fn_request_price`, `fn_decide_price`, `fn_set_lot_price`; internal
  `fn_price_suggestion` (no grant, `current_user` guard)
- Notifications per SRS 5.8: new request → ho_sales + executive; decision →
  requester; direct price → purchase + ho_sales
- `trg_audit` and `trg_set_updated_at` on both tables

Decisions agreed with the project owner:

1. **Rule choice (A-16):** a species rule beats an all-species rule, then the
   latest `valid_from`, then the newest. Validity uses today in Asia/Bangkok;
   the chosen `rule_id` is stored on the request
2. **`/fish/sellable`** is added for sales (no P3 route in SRS section 7)
3. **Realtime (FR-2.4):** a trigger sends a private Broadcast on
   `fish:prices:<company_id>` carrying only the lot id. One SELECT policy on
   `realtime.messages` lets the five sellable-reading roles of that company
   receive it; there is no INSERT policy, so clients cannot send on it. The
   page refetches on the signal and polls every 60 s as a fallback
4. **purchase** reads price rules (no write) and every price request of its
   company, DIRECT ones included (FR-2.5 over SRS 3.1's "own")

Schema addition to SRS 6.2: `price_requests.decision_note`, which holds the
reason given to `fn_set_lot_price` and the optional note on an approval
(`reject_reason` keeps its SRS meaning).

P4 note: `fn_sellable_lots_rows()` computes the balance itself, because
`fn_pool_balance_rows()` filters to the pool roles and sales is not one. P4
must subtract held stock in both.

### Frontend

- `/fish/pricing`: pending requests with approve / reject (cost snapshot,
  suggested price, rule and margin shown); price per lot with request, direct
  price and history; full history with paging
- `/fish/pricing/rules`: CRUD for ho_sales / executive / admin, read-only for
  purchase, with a worked example of each rule
- `/fish/sellable`: cost-free list for sales, live via the broadcast
- Lot page shows the lot's price history (FR-2.5)
- Sidebar: pricing unlocked, "ล็อตที่ขายได้" added; overview marks P3 done
- `src/hooks/useFishPricing.ts`, `src/components/fish/PriceHistory.tsx`,
  strings in `src/i18n/th.ts`

### Verified

- `supabase/tests/fish/run.sh`: v27 and v28 each apply twice cleanly;
  **161 passed, 0 failed** (75 P2 + 86 P3), covering
  - FR-2.1: snapshot, specific-rule choice, suggested price, duplicate →
    `E_DUPLICATE_OPEN_REQUEST`, AUCTIONED lot → `E_INVALID_STATE`, only
    purchase and admin may request
  - FR-2.2: rule writes allowed for ho_sales / executive, refused for
    purchase and for another tenant's species; reads per role
  - FR-2.3: purchase / sales / production / logistics → `E_FORBIDDEN`;
    approve, reject with reason, decide twice → `E_ALREADY_PROCESSED`; an
    approval supersedes the previous one, exactly one `APPROVED` remains
  - FR-2.4: sales sees the price in `v_sellable_lots` and no
    `price_requests`, `v_lot_current_price` or cost column; production,
    logistics, another tenant and an inactive user see nothing; a sold-out
    lot drops out
  - FR-2.6: DIRECT price supersedes both the pending request and the old
    price, has no requester, and sales sees it at once; ho_sales cannot use it
  - FR-2.5: purchase sees the whole lot history including DIRECT
  - every notification in SRS 5.8 for P3
  - broadcast: one private message, payload the lot id plus the random `id`
    that `realtime.send` adds (the stub now mirrors that); sales receives
    its own company's topic, cannot send, cannot join another company's;
    production and another tenant receive nothing
  - direct writes to `price_requests` refused; `anon` reaches nothing
- The runner now stops on any migration error (it used to filter output in
  a way that could hide one)
- `tsc -b`, `eslint` on every new or changed file, `npm run build`: clean
- Dev server: the new pages load, signed-out visits redirect to `/login`, no
  console errors

### Applied to production

v28 applied to `inventory` (`abhrghwszegwgkparkgb`) in one transaction.

- Structure as designed: RLS on both tables; policies `price_rules_select`,
  `price_rules_write`, `price_requests_select`, and
  `fish_prices_broadcast_read` on `realtime.messages` (the first policy on
  that table); both views `security_invoker=on`; five triggers; both BR-14
  unique indexes; `anon` holds nothing; `fn_price_suggestion` and
  `fn_trg_price_broadcast` have no grant; `search_path` pinned on all six
  new functions. Existing data untouched (2,012 items, 24,416 inventory lots,
  14 profiles)
- Rolled-back trial as real users (66 ms; afterwards no lot, rule, request,
  notification, doc number or trial species remained, and both module
  toggles were still off): admin requested a price for a 50.00/kg lot and
  got suggestion 55.00 from the species rule over a newer all-species +10 %
  rule; duplicate → `E_DUPLICATE_OPEN_REQUEST`; direct UPDATE → `42501`;
  executive request → `E_FORBIDDEN`; executive approved 58, then set 65
  directly, leaving history `SUPERSEDED/REQUEST, APPROVED/DIRECT`; the
  requester got the approval notification and the 4 executives the
  new-request one; 6 audit rows
- The sales-side trial (temporarily giving a supervisor the `sales` role
  inside the rolled-back transaction) timed out twice in the MCP connection
  and was not retried; the database showed no running or waiting query and
  nothing left behind. The sales path is covered by the local suite only
- Security advisor, before → after: `anon` SECURITY DEFINER 7 → 7;
  `authenticated` 23 → 27, the four new entries being exactly
  `fn_request_price`, `fn_decide_price`, `fn_set_lot_price` and
  `fn_sellable_lots_rows`. No new `search_path` or RLS findings

**Broadcast does not deliver yet on this project.** `realtime.messages` is
partitioned and has no partitions, so `realtime.send` fails its insert and
downgrades it to a WARNING (by Supabase's design, and again by
`fn_trg_price_broadcast`); price decisions are unaffected. Partitions are
created by the Supabase Realtime service, not by migrations, and none exist
because Broadcast has never been used here. Until it delivers,
`/fish/sellable` falls back to its 60 s poll. Check
`pg_inherits` for `realtime.messages` partitions once a signed-in client
has joined the channel; if none appear, Realtime needs enabling for the
project in the Supabase dashboard.

### Not yet done

- Broadcast delivery on production (see above) and a two-browser check
- No real user holds `purchase`, `ho_sales` or `sales` yet, so only admin
  and executive can use pricing; SmartFishFlow is still switched off for NSL
- Vitest and Playwright still not set up

## SmartFishFlow P4 — Module 3.0 demands and allocations — 2026-11-29

SRS section 9.2 phase P4: FR-3.1–3.6, BR-02–BR-06, A-01–A-03, A-15. Applied
to the `inventory` project on 2026-11-29 (see "Applied to production" below).

### Database

`supabase/migration_v29.sql`

- `fish_demands` and `allocations` (D4), RPC-only writes; numbers per company
  (`DMD-…`, `ALC-…`); checks for issued ≤ qty, a confirmation time on
  CONFIRMED/CONSUMED and a reason on CANCELLED
- Held stock (BR-02/BR-04): `fn_pool_balance_rows()` and
  `fn_sellable_lots_rows()` now subtract Σ(qty − issued) of allocations that
  are CONFIRMED, or ALLOCATED and not past expiry. Column lists unchanged
- RPCs `fn_create_demand` (sales), `fn_allocate` (allocator roles + admin),
  `fn_confirm_allocation` / `fn_reject_allocation` (owning sales user),
  `fn_cancel_allocation` (admin, before issue), `fn_expire_allocations`,
  plus the added `fn_cancel_demand`
- `fn_allocate` locks the lot row, so allocations of one lot are serialised
  and can never together exceed `available_kg` (BR-03)
- `v_user_directory` (SRS 6.3) and `v_allocations` (allocations with lot,
  species, approved price and names; same row rules as the table; no cost),
  both through SECURITY DEFINER row functions behind invoker views
- Notifications per SRS 5.8: allocation → the sales user; confirm / reject →
  the allocator
- RLS: purchase / ho_sales / executive / admin read the company's demands and
  allocations, sales its own; production and logistics none

Decisions agreed with the project owner:

1. **Demand status** follows its allocations: FULFILLED once the counting
   allocations reach the quantity, back to OPEN if a reject, cancel or expiry
   takes it below. `fn_cancel_demand` (owner or admin, OPEN only, reason
   required) is added; it leaves the demand's allocations alone
2. **Allocation against a demand** must match its species and sales user,
   and the demand must be OPEN. Over-allocating a demand is allowed; only the
   lot's `available_kg` limits quantity
3. **Expiry is lazy** (A-15; `pg_cron` is available but not installed): past
   `expires_at` an ALLOCATED row stops holding stock at once, confirm /
   reject raise `E_EXPIRED`, allocation RPCs mark stale rows EXPIRED before
   acting, and admin can run `fn_expire_allocations()`. Called with no JWT
   (a future scheduler) it sweeps every company

Allocator roles come from `app_settings.allocator_roles`, defaulting to
`ho_sales`, `purchase` when the setting is missing (A-01); admin always.

Notes for later phases:

- P5 must stop `fn_cancel_allocation` on an allocation that an SO line holds
- `fish_demands.sales_user_id` and `allocations.sales_user_id` reference
  `auth.users` with `ON DELETE RESTRICT`: deleting a user who has demands or
  allocations fails. Deactivate such users instead

Found while testing — not changed: the P1 tables `fish_species`,
`customers` and `app_settings` have no `DEFAULT get_my_company_id()` on
`company_id` (CLAUDE.md asks for one on new tenant tables). The UI always
sends `company_id`, so nothing is broken, but a direct insert without it
fails RLS. A small additive migration could add the defaults.

### Frontend

- `/fish/demands`: sales records and cancels its own demands; others see all
  with covered and remaining kg, overdue dates in red, and allocators get an
  "Allocate" button per open demand
- `/fish/allocations`: sales gets large confirm / reject cards for what is
  waiting on it, then its full list; others see the company's with filters;
  admin can cancel and run expiry
- `/fish/allocations/new`: lot (only with stock available), sales user,
  matching open demand and quantity, with the lot's available kg shown;
  pre-filled from `?demand=`
- Sidebar entries unlocked; overview marks P4 done
- `src/hooks/useFishAllocations.ts`, status badges in `FishUi.tsx`, strings
  in `src/i18n/th.ts`

### Verified

- `supabase/tests/fish/run.sh`: v27, v28, v29 each apply twice cleanly;
  **268 passed, 0 failed** (161 P2–P3 + 107 P4), covering
  - FR-3.1: numbering, validation, sales-only, RLS per role
  - FR-3.2: allocator roles (and the setting), over-available →
    `E_INSUFFICIENT_STOCK`, receiver must be a sales user, demand matching,
    held stock visible at once in `v_pool_balance` and `v_sellable_lots`
  - FR-3.3: `E_NOT_OWNER` for sales B, confirm, confirm twice →
    `E_ALREADY_PROCESSED`, reject with reason, notifications both ways
  - FR-3.4: balances after every transition; held stock cannot be adjusted
    away
  - FR-3.5: admin cancel returns stock; lazy expiry, `E_EXPIRED`, admin and
    scheduler sweeps, stale rows marked by `fn_allocate`
  - demand OPEN ↔ FULFILLED transitions; `fn_cancel_demand` rules
  - views: sales sees its own with lot and price, no cost column; directory
    for allocators only; production, logistics, another tenant and an
    inactive user see nothing
  - **concurrency (P4 DoD):** two allocators each take 60 kg of a 100 kg lot
    at once; the second waits for the lock and fails with
    `E_INSUFFICIENT_STOCK`, leaving held 60 / available 40
- `tsc -b`, `eslint` on every new or changed file, `npm run build`: clean
- Dev server: the three pages load, signed-out visits redirect to `/login`,
  no console errors

### Applied to production

v29 applied to `inventory` (`abhrghwszegwgkparkgb`) in one transaction.

- Structure as designed: RLS on both tables with one SELECT policy each; all
  four views (`v_allocations`, `v_user_directory`, and the redefined
  `v_pool_balance`, `v_sellable_lots`) still `security_invoker=on`; four
  triggers; `authenticated` holds SELECT only; `anon` nothing; the four
  internal helpers have no grant; `search_path` pinned on all 15 functions
  created or replaced. Existing data and the 8 Fish roles untouched
- Rolled-back trial (149 ms; afterwards no lot, allocation, demand, price,
  doc number, audit row or trial species remained and the NSL toggle was
  still off). No real user holds `sales`, and changing role tables on
  production timed out during the v28 trial, so one allocation row was
  written as the table owner inside the transaction instead:
  - admin allocating to a non-sales user → `E_NOT_FOUND`; admin creating a
    demand → `E_FORBIDDEN`; executive allocating or running expiry →
    `E_FORBIDDEN`; admin expiry → 0 rows
  - with 30 kg allocated on a 100 kg lot: `v_pool_balance` 100 / 30 / 70,
    `v_sellable_lots` 70, `v_allocations` returns the row with names and
    price; adjusting 71 kg off → `E_INSUFFICIENT_STOCK`; direct UPDATE →
    `42501`; admin confirm → `E_FORBIDDEN` (sales only)
  - admin cancel → CANCELLED, stock back to 0 held / 100 available; cancel
    again → `E_ALREADY_PROCESSED`; audit rows written
  - `v_user_directory` lists the 8 Fish users for admin
- Not exercised on production: the sales-side paths (create demand,
  confirm, reject, E_NOT_OWNER) and `fn_allocate` succeeding, which all need
  a real sales user. The local suite covers them
- Security advisor, before → after: `anon` SECURITY DEFINER 7 → 7;
  `authenticated` 27 → 36, the nine new entries being exactly the seven
  client RPCs plus `fn_allocation_rows` and `fn_user_directory_rows`. No new
  `search_path` or RLS findings

### Not yet done

- No signed-in walkthrough: SmartFishFlow is still off for NSL, and no real
  user holds `sales`, `purchase` or `ho_sales`
- Vitest and Playwright still not set up

## SmartFishFlow P5 — Module 4.0 sales orders — 2026-11-29

SRS section 9.2 phase P5: FR-4.1–4.5, BR-07, BR-08, BR-11, A-06, A-13.
Applied to the `inventory` project on 2026-11-29 (see "Applied to production"
below).

### Database

`supabase/migration_v30.sql`

- `sales_orders` and `sales_order_lines` (D5), RPC-only writes; `SO-YYYYMM-NNNN`
  per company; `line_amount` generated; one SO line per allocation (unique
  key); checks for delivery ≥ order date, a confirmation time once
  confirmed, a reason when cancelled
- `production_orders` and `production_order_lines` (D6 tables, see decision
  1) with `PO-YYYYMM-NNNN`, issued ≤ planned
- RPCs `fn_create_so`, `fn_add_so_line`, `fn_remove_so_line`, `fn_confirm_so`,
  `fn_cancel_so`; internal `fn_so_for_write` and `fn_lot_approved_price`
- `fn_confirm_so` re-prices every line from the lot's current approved
  price, totals the SO, creates the PLANNED production order and its lines
  in the same transaction, and notifies production (SRS 5.8)
- `fn_cancel_so` (DRAFT or CONFIRMED, before production starts): the SO's
  allocations become CANCELLED and return to available, their demands are
  refreshed, and a PLANNED production order is cancelled (BR-11, A-13)
- `fn_cancel_allocation` (v29) now refuses an allocation held by a live SO
  line; cancel the SO instead
- RLS: SO and lines — sales its own, ho_sales / executive / admin the
  company's; production orders and lines — production, ho_sales, executive,
  admin

Decisions agreed with the project owner:

1. **Phase boundary:** P5's definition of done needs the production order
   (BR-08), so the D6 tables are created here. Issue, output, close,
   `v_so_for_production` and the `/production` pages remain P6
2. **Price** is taken when a line is added and again at confirmation, so it
   is fixed at confirmation; the SO page warns when the two differ
3. **Ownership:** sales creates SOs for itself; admin may create one for a
   named sales user, who owns it, and may edit, confirm or cancel any SO of
   its company

BR-07 checks on a line: allocation CONFIRMED, owned by the SO's owner
(`E_NOT_OWNER`), on no other SO (`E_INVALID_STATE`), lot has an approved price
(`E_NO_APPROVED_PRICE`); quantity is the allocation's, never typed in.

### Frontend

- `/fish/orders`: list with search, status filter, delivery-date range,
  overdue dates in red; the owner column for non-sales roles
- `/fish/orders/new`: customer, delivery date, address (blank = the
  customer's), note; admin also picks the sales user
- `/fish/orders/:id`: header, lines with lot and allocation, add from the
  owner's confirmed, unbound allocations, remove, confirm, cancel; the
  production order number and status for roles that can read it
- Sidebar entry unlocked; overview marks P5 done
- `src/hooks/useFishOrders.ts`, `SoStatusBadge` in `FishUi.tsx`, strings in
  `src/i18n/th.ts`

### Verified

- `supabase/tests/fish/run.sh`: v27–v30 each apply twice cleanly;
  **343 passed, 0 failed** (268 P2–P4 + 75 P5), covering
  - FR-4.1: numbering, owner and creator, default address, delivery date,
    role checks, admin creating on behalf
  - FR-4.2 / BR-07: every refusal above, removal in DRAFT, totals, no
    changes after confirmation
  - FR-4.3 / BR-08: empty SO refused, re-pricing at confirmation (80 → 85),
    total 5,950, one PLANNED PO with matching lines, production notified,
    confirm twice → `E_ALREADY_PROCESSED`
  - FR-4.4 / BR-11 / A-13: owner check, reason, allocations back to available,
    PO cancelled, DRAFT cancel, no cancel once production started, demand back
    to OPEN
  - FR-4.5 / SRS 3.1: SO, line, PO and PO-line visibility for every role
  - admin cannot cancel an allocation an SO holds; direct writes, internal
    helpers and `anon` all refused; audit includes a line DELETE
- `tsc -b`, `eslint` on every new or changed file, `npm run build`: clean
- Dev server: the three pages load, signed-out visits redirect to `/login`,
  no console errors

### Applied to production

v30 applied to `inventory` (`abhrghwszegwgkparkgb`) in one transaction.

- Structure as designed: RLS on all four tables with one SELECT policy each;
  eight triggers; `authenticated` holds SELECT only; `anon` nothing;
  `fn_so_for_write` and `fn_lot_approved_price` have no grant; `search_path`
  pinned; the replaced `fn_cancel_allocation` carries the SO check. Existing
  data and the 8 Fish roles untouched
- Rolled-back trial (197 ms; afterwards no lot, allocation, SO, line, PO,
  price, customer, doc number, audit row or notification remained and the
  NSL toggle was still off). With no real sales user, the SO, a customer and
  two CONFIRMED allocations (40 kg, 30 kg) were written as the table owner
  inside the transaction; admin then drove the real RPCs:
  - admin `fn_create_so` with no sales user → `E_INVALID_STATE`, naming a
    non-sales user → `E_NOT_FOUND`; executive create / confirm →
    `E_FORBIDDEN`
  - line 1 = 40 × 80 = 3,200; same allocation again → `E_INVALID_STATE`;
    admin cancelling an allocation the SO holds → `E_INVALID_STATE`
  - price moved to 85, then confirm → CONFIRMED, total 5,950;
    `PO-202611-0001` PLANNED with 2 lines / 70 kg; confirm twice →
    `E_ALREADY_PROCESSED`; direct UPDATE → `42501`
  - cancel → SO CANCELLED, PO CANCELLED, both allocations CANCELLED, pool
    held 70 → 0, available 30 → 100; 13 audit rows
- Not exercised on production: `fn_create_so` succeeding and any call made
  as a sales user, which need a real sales user. The local suite covers them
- Security advisor, before → after: `anon` SECURITY DEFINER 7 → 7;
  `authenticated` 36 → 41, the five new entries being exactly `fn_create_so`,
  `fn_add_so_line`, `fn_remove_so_line`, `fn_confirm_so`, `fn_cancel_so`. No
  new `search_path` or RLS findings

### Not yet done

- P6 must add issue / output / close, `v_so_for_production` and `/production`
- No signed-in walkthrough (SmartFishFlow is off for NSL; no real `sales`
  user)
- Vitest and Playwright still not set up

## SmartFishFlow P6 — Module 5.0 production — 2026-11-29

SRS section 9.2 phase P6: FR-5.1–5.4, BR-09, A-08. Applied to the
`inventory` project on 2026-11-29 (see "Applied to production" below). The D6
tables and PO creation (FR-5.1) came with P5.

### Database

`supabase/migration_v31.sql` — functions and one view, no new tables

- `v_so_for_production` (SRS 6.3): one row per production-order line of a
  live SO with lot, customer, planned / issued / output and the lot's on-hand;
  no price or cost. production, ho_sales, executive, admin, through
  `fn_so_for_production_rows()`
- `fn_issue_fish` (production, admin): `CONSUME` ledger row, `issued_kg` on
  the allocation and `issued_qty_kg` on the line; first issue moves the PO to
  IN_PROGRESS and the SO to IN_PRODUCTION. Locks lot, allocation, PO, line in
  that order (BR-09)
- `fn_record_output`: output kg and note, once something is issued,
  correctable until the order closes
- `fn_complete_production`: allocations CONSUMED, PO COMPLETED, SO
  READY_TO_SHIP, logistics notified (SRS 5.8)

Decisions agreed with the project owner:

1. **Closing** needs every line issued (> 0) and its output recorded; a line
   may be issued below plan, and the unissued rest returns to available
2. **SO amount** is not changed by a short issue; what was really issued
   stays on the production lines and in the ledger, for P8's cost
3. **Yield above 100 %** is allowed; the UI warns

### Frontend

- `/fish/production`: order cards with progress bar, search and status
  filter, open work first by delivery date, overdue in red
- `/fish/production/:id`: one card per line with large issue / output
  buttons, yield per line, close at the bottom when every line is ready;
  read-only for ho_sales and executive
- Sidebar entry unlocked; overview marks P6 done
- `src/hooks/useFishProduction.ts`, `ProdStatusBadge` in `FishUi.tsx`,
  strings in `src/i18n/th.ts`

### Verified

- `supabase/tests/fish/run.sh`: v27–v31 each apply twice cleanly;
  **404 passed, 0 failed** (343 P2–P5 + 61 P6), covering
  - FR-5.2 / BR-09: role checks, quantity limits, ledger row and its
    reference, PO / SO transitions, available unchanged by an issue, partial
    issues, `E_INSUFFICIENT_STOCK` when the lot itself is short
  - FR-5.3: output after issue only, correctable, above 100 % allowed
  - FR-5.4: not closable while a line is missing; closing returns the unissued
    2 kg to available, leaves the SO amount at 5,600, sets SO READY_TO_SHIP,
    notifies logistics; nothing changes afterwards
  - BR-11: an issued SO cannot be cancelled; a cancelled order cannot issue
  - view: no price / cost columns, hidden from sales, purchase, logistics and
    other tenants; production still cannot read `sales_orders`
  - **concurrency:** two sessions issue 25 kg each against a 40 kg line; the
    second waits, then fails with `E_QTY_INVALID`
- The test runner now prints every concurrency check, so a race that did not
  run is visible
- `tsc -b`, `eslint` on every new or changed file, `npm run build`: clean
- Dev server: both pages load, signed-out visits redirect to `/login`, no
  console errors

### Applied to production

v31 applied to `inventory` (`abhrghwszegwgkparkgb`) in one transaction.

- `v_so_for_production` is `security_invoker=on` with no price or cost
  column; `anon` holds nothing; `search_path` pinned on all four functions.
  Existing data and the 8 Fish roles untouched
- Rolled-back trial (200 ms; afterwards nothing remained and the NSL toggle
  was still off). With no real sales or production user, the SO and two
  CONFIRMED allocations (40 + 30 kg of a 100 kg lot) were written as the
  table owner, and admin drove the real RPCs:
  - view shows both lines, to executive too; executive issue → `E_FORBIDDEN`
  - output before issue → `E_INVALID_STATE`; 40.001 kg → `E_QTY_INVALID`
  - issue 38: on-hand / held / available 62 / 32 / 30, PO IN_PROGRESS, SO
    IN_PRODUCTION; cancelling the SO → `E_INVALID_STATE`; closing early →
    `E_INVALID_STATE`
  - after issuing 30 and recording 35 and 33: closed COMPLETED, 32 / 0 / 32,
    SO READY_TO_SHIP at 5,600, both allocations CONSUMED, ledger RECEIVE 100,
    CONSUME −38, CONSUME −30; issuing again → `E_ALREADY_PROCESSED`
- Not exercised on production: calls made as `production`, and the logistics
  notification reaching anyone (no user holds either role)
- Security advisor, before → after: `anon` SECURITY DEFINER 7 → 7;
  `authenticated` 41 → 45, the four new entries being exactly
  `fn_issue_fish`, `fn_record_output`, `fn_complete_production` and
  `fn_so_for_production_rows`. No new `search_path` or RLS findings

### Not yet done

- The tablet layout has not been seen signed in (SmartFishFlow is off for
  NSL; no real `production` user)
- Vitest and Playwright still not set up

## SmartFishFlow P7 — Module 6.0 deliveries — 2026-11-29

SRS section 9.2 phase P7: FR-6.1–6.4, BR-10. Applied to the `inventory`
project on 2026-11-29 (see "Applied to production" below).

### Database

`supabase/migration_v32.sql`

- `deliveries` and `delivery_events` (D7), RPC-only writes; one delivery that
  has not FAILED per SO (BR-10, partial unique index + SO row lock)
- `v_so_for_delivery`: customer, address, lines with ordered and output
  weight; no price or cost. logistics, ho_sales, executive, admin, and sales
  for its own SOs
- `fn_plan_delivery`, `fn_update_delivery_status` (PLANNED → DISPATCHED →
  IN_TRANSIT), `fn_confirm_delivery`, `fn_fail_delivery`, and the added
  `fn_update_delivery_plan`; every status change writes a `delivery_events`
  row; SO follows (IN_DELIVERY / DELIVERED / back to READY_TO_SHIP); the
  sales user is notified of success and failure (SRS 5.8)
- Private Storage bucket `delivery-proof` (JPG / PNG / WebP, 5 MB) with a
  SELECT and an INSERT policy on `storage.objects`, the first on this project.
  `fn_confirm_delivery` accepts a proof path only if that photo was really
  uploaded for that delivery
- `deliveries` joins the `supabase_realtime` publication (FR-6.3)

Decisions agreed with the project owner:

1. **Delivery note** shows the production output, with the ordered quantity
   beside it; the SO amount is untouched
2. **`fn_update_delivery_plan`** is added: logistics / admin correct a
   delivery while PLANNED. Without it a wrong plan would block the SO (BR-10)
3. **Proof photos** are visible to whoever can see the delivery; logistics
   and admin upload while IN_TRANSIT; nobody replaces or deletes

Known limit: a photo uploaded just before a failed confirmation stays in the
bucket unreferenced, because nobody may delete.

### Frontend

- `/fish/deliveries`: SOs waiting for a plan, then every delivery with search,
  status and date filters, sorting and paging; live through `postgres_changes`,
  60 s poll as fallback
- `/fish/deliveries/:id`: large next-step buttons, plan edit, confirm with
  receiver and photo, fail with reason, timeline, proof viewer
- `/fish/deliveries/:id/print`: fixed A4 sheets (794 × 1123, `@page` margin 0)
  outside the module shell, 14 lines a sheet
- Sidebar entry unlocked; overview marks P7 done

### Verified

- `supabase/tests/fish/run.sh`: v27–v32 each apply twice cleanly;
  **498 passed, 0 failed** (404 P2–P6 + 94 P7): planning, the full status
  chain and every skipped step refused, fail and re-plan, confirm, SO
  transitions, events, notifications, table / view / photo visibility for every
  role, photo upload rules, and a two-session planning race
- Delivery note rendered in the browser with sample data: both sheets
  794 × 1123 without overflow, no price or cost
- `tsc -b`, `eslint` on every new or changed file, `npm run build`: clean

### Applied to production

v32 applied to `inventory` (`abhrghwszegwgkparkgb`) in one transaction.

- Structure as designed: RLS and one SELECT policy on each table, four
  triggers, invoker view without price or cost, `anon` nothing,
  `fn_delivery_for_write` without a grant, `search_path` pinned on all seven
  functions; bucket `delivery-proof` private, 5 MB, three image types, with its
  two policies; `deliveries` the only table in `supabase_realtime`. Existing
  data untouched
- Rolled-back trial (217 ms; nothing remained and the NSL toggle was still
  off), admin driving the real RPCs and the real `storage.objects` policies,
  with the SO and allocation written as the table owner:
  - planning before production closes, a second live delivery and skipping a
    status → `E_INVALID_STATE`; view 40 ordered / 35 output; plan edited;
    failed → SO READY_TO_SHIP; re-planned as `DL-…-002`
  - photo row before IN_TRANSIT, or by executive → `42501`; confirming with a
    photo that is not there → `E_NOT_FOUND`; with it → DELIVERED, SO
    DELIVERED, 7 events; no photo row could be updated; executive sees the
    photo but cannot confirm; both notifications reached the SO owner
- Security advisor, before → after: `anon` SECURITY DEFINER 7 → 7;
  `authenticated` 45 → 51, the six new entries being exactly the P7 functions

### Not yet done

- Not exercised live: a real file upload through the Storage API (the trial
  wrote metadata rows), a Realtime event reaching a browser, and calls made as
  `logistics` or `sales` (no user holds either role)
- The list and detail pages have not been seen signed in
- Vitest and Playwright still not set up

## SmartFishFlow P8 — Module 7.0 dashboard and close-out — 2026-11-29

SRS section 9.2 phase P8: FR-7.1–7.5, NFR section 8, UAT section 10. Applied to
the `inventory` project on 2026-11-30 (see "Applied to production" below).

### Database

`supabase/migration_v33.sql`

- `rpt_pool_summary`, `rpt_pipeline_summary`, `rpt_margin`,
  `rpt_delivery_status`, and the added `rpt_pipeline_documents` (the documents
  behind a pipeline figure). Each checks executive / ho_sales / admin itself
  and raises `E_FORBIDDEN` otherwise
- **Performance fix.** At 10,000 lots every list took 1.0–2.1 s in the database
  because `app_in_scope(company_id)` ran per row. `app_visible_companies()`
  applies it once per company; the v27–v32 SELECT policies and row functions
  are rewritten in place to use it. Same rows: all 498 earlier checks,
  including every per-role count, pass on the rewritten policies

| 10,000 of each document, local Postgres 17 | before | after |
|---|---|---|
| lists (tables and views) | 1,014–2,102 ms | 3–28 ms |
| reports | – | 10–65 ms |

Decisions agreed with the project owner:

1. **Sales and gross profit** count an SO once DELIVERED, on the delivery date
   (Asia/Bangkok); cost = `cost_per_kg` × issued kg
2. **Pipeline** range uses every document's creation date (Asia/Bangkok)
3. **E2E** runs for real on local Postgres + PostgREST with a test login service

### Frontend

- `/fish/dashboard` (executive, ho_sales, admin; read-only): sales against cost
  with a bar chart and its table, pipeline with drill-down, delivery status and
  late SOs, stock by species and lot; day / week / month / custom range
- **Fixed:** the Fish sidebar left 134 px of content on a 390 px phone. Below
  1,024 px it is now a drawer
- **Fixed:** the pool page still said held stock would start in P4

### Tests

- `supabase/tests/fish/run.sh`: **575 passed, 0 failed** (498 + 77), with the SRS
  section 10 golden path on a clean copy, report access for every role, and the
  close-out audit: no non-SELECT policy and no API write privilege on any
  transaction table, every view invoker, `anon` reaches no Fish function,
  `search_path` pinned everywhere
- `npm test`: 11 Vitest tests. `npm run test:e2e`: 3 Playwright tests — the
  golden path through the real pages with seven roles, what `sales` and `anon`
  cannot reach, and tablet / phone layout. Both tools are new; tests that need a
  real Supabase project are not among them
- `tsc -b`, `eslint` on every new or changed file, `npm run build`: clean

### Found, not changed

- Right after sign-in `/home` can decide before the module list has loaded, so
  a user with one module lands on the launcher (`ModuleGate.tsx`)

### Applied to production

`migration_v33.sql`, in one transaction, on `abhrghwszegwgkparkgb`, 2026-11-30:

- Before: 11 SELECT policies and 6 row functions, all in the expected form.
  After: none of them calls `app_in_scope` per row
- `anon` can run none of the 7 new functions; `authenticated` can run
  `app_visible_companies` and the five `rpt_*`, not `fn_pipeline_docs`
- No non-SELECT policy on the 10 transaction tables checked; every public view
  is still invoker. Items (2,012) and inventory lots (24,416) unchanged
- Rolled-back trial as real admin and executive users, module enabled only
  inside it: 98 kg at 5,200, 50 kg sold at 80, delivered → margin
  4,000 / 2,653.06 / 1,346.94 in all five groupings (nothing before delivery),
  stock 48 kg / 2,546.94, every pipeline figure equals its documents. A
  supervisor got `E_FORBIDDEN` from all five reports and 0 rows elsewhere;
  `anon` was refused. Nothing was left behind
- Security advisor: `anon` SECURITY DEFINER 7 → 7, `authenticated` 51 → 57 (the
  six above, intended); no other kind of warning is new
- The `sales`, `production`, `logistics`, `purchase` and `ho_sales` roles have
  no users in production yet; they are covered by the local tests only

### Not yet done

- The Fish module is still off for NSL; a super_admin turns it on at
  `/superadmin/modules`
- Performance measured in the database, not over the network: the lot list at
  10,000 lots is about 9 MB of JSON before compression
- Live Storage upload, live Realtime delivery, and UAT by real users
- No CI workflow runs these suites yet

## SmartFishFlow — review fixes on the P2–P8 pull request — 2026-11-30

- **Fixed:** lists and reports stopped at 1,000 rows (the PostgREST cap), with no
  error. Every Fish list that grows, and every `rpt_*`, now reads all pages
  (`src/lib/fetchAllRows.ts`), and a production order's page asks for that order
  only
- **Fixed:** issuing fish and closing the same order at once could deadlock, as
  could issuing and cancelling the SO. `supabase/migration_v34.sql` gives
  `fn_issue_fish` and `fn_complete_production` the lock order of `fn_cancel_so`.
  Applied to production on 2026-11-30: both live bodies match the file, a
  rolled-back trial as admin and executive gave the expected states and errors
  and left nothing behind, and the security advisor is unchanged (7 / 57)
- **Changed (agreed with the project owner):** settings offer only `ho_sales` and
  `purchase` as allocators. The other roles could be chosen but could not open
  the allocation page or read what it needs. UI only; the database is unchanged

Tests: `run.sh` 577 passed, 0 failed (the new race deadlocks without v34);
13 Vitest; 3 Playwright.

## SmartFishFlow — user manual in the side menu — 2026-11-30

- `/fish/manual` (คู่มือการใช้งาน, every Fish role): the eight-step flow, one worked
  case from auction to delivery with the SRS section 10 figures, eight common
  exceptions, work by role, and what statuses and messages mean. Text in
  `src/i18n/fishManual.ts`; menu, button and status names come from `th.ts`
- No database change. Smart Inventory keeps its Word manual
- Tests: 16 Vitest, 4 Playwright (the manual for all seven roles, every link, and
  no sideways scroll at 1,280 and 390 px)

## Smart Inventory — flow manual in the side menu — 2026-11-30

- `/manual` (คู่มือการใช้งาน, everyone in the module): the eight-step flow with links
  by permission, a worked case from import to turnover, eleven common problems,
  work by role, formulas and statuses. Text in `src/i18n/inventoryManual.ts`
- The Word manual stays in the menu, renamed คู่มือฉบับเต็ม (Word)
- `src/components/manual/` holds what both manuals share. No database change
- Tests: 19 Vitest (the case figures are recomputed with the live views' formulas),
  5 Playwright

## Smart Inventory — import and threshold writes follow permission settings — 2026-11-30

`supabase/migration_v35.sql`. Applied to production on 2026-11-30: the live helper
matches the file, a rolled-back trial as admin, supervisor, executive and super_admin
gave the expected answers and left every row in place, and the security advisor
shows only the new helper (7 / 58).

- `inventory_transactions` and `stock_thresholds` now take their write rules from
  `/admin/permissions` and the company's feature switches, as the app does:
  importing needs `action.import.execute`; editing a threshold needs
  `action.thresholds.edit`, or `action.import.execute` for the Thresholds sheet;
  deleting also accepts `action.import.clear`
- `user_has_permission(key)` resolves a permission with the same order and defaults
  as `authStore`; a test fails when the defaults in SQL and TypeScript differ
- Reading, tenant scope, admin, super_admin, `clear_all_data`, `receive_po_line`
  and the seeds are unchanged. Inactive users cannot write either table
- Low Stock Alerts shows a threshold save or delete that was refused (it was silent)
  and keeps what was typed. An import without the permission stops before the first
  write, so Replace All cannot delete and then fail
- After v35, do not re-run v10 or v24: they expect the earlier policies

Tests: `supabase/tests/inventory/run.sh` 274 passed (`npm run test:db:inventory`);
21 Vitest; 6 Playwright.

## Platform — who may write and read user profiles — 2026-11-30

`supabase/migration_v36.sql`. Applied to production 2026-11-30.
Stand-alone: the order relative to v35 and v37 does not matter.

- `user_profiles` has one policy per command, plus a guard trigger on columns:
  - super_admin: as before
  - admin: updates executive / supervisor / staff of their own company (role among
    those three, active, must-change-password, name)
  - everyone: their own name only. An inactive account writes nothing
  - creating and deleting a user goes through the `admin-users` edge function
- Profiles are readable within the reader's own company; super_admin reads all
- Unchanged: sign-up, `admin-users`, `clear_must_change_password`,
  `fn_set_module_role`, and the SQL Editor and service role
- `/admin/users`: bulk Activate / Deactivate by an admin covers executive,
  supervisor and staff only; admin accounts are managed by super_admin. Accounts
  left out are counted in the result
- After v36, do not re-run v9 or v25. Rollback steps are in the migration header

Tests: `supabase/tests/inventory/run.sh`, 1086 passed; also checked through
PostgREST as each kind of caller.

## Access helpers — qualify table names; search pg_temp last — 2026-11-30

`supabase/migration_v38.sql`. Applied to production 2026-11-30. Needs v36; the order
relative to v37 does not matter.

- `my_active_role()` names its table as `public.user_profiles`
- `my_active_role`, `app_visible_companies`, `app_is_super_admin`, `can_access_module`,
  `get_my_module_role` and `user_has_permission` use `search_path = public, pg_temp`.
  Bodies and grants of the last five are unchanged, and no answer changes
- Re-run v38 after any re-run of v12, v13, v33, v35 or v36
- The Fish suite now also loads v36 and v38

Tests: inventory 1915 passed, Fish 601 passed.

## Smart Inventory — remaining tables follow permission settings; Clear All — 2026-11-30

`supabase/migration_v37.sql` (needs v35; the order relative to v36 and v38 does not
matter). Applied to production 2026-11-30; the frontend was deployed the same day.

- `items`, `item_groups`, `warehouses`, `inventory_lots`, `import_logs` and
  `system_config` take their write rules from `/admin/permissions` and the company's
  feature switches: importing needs `action.import.execute`, Settings needs
  `action.settings.edit` (`last_sync_at` accepts either), deleting master data needs
  `action.import.clear`. Import history is append-only for users
- Reading and tenant scope are unchanged
- `clear_all_data()` follows the same permission, feature switches included, and
  resets `last_sync_at` only on the caller's own company's row
- Settings shows Clear All only to holders of `action.import.clear`. It and Import →
  Clear All now share `clearCompanyData()`: one transaction in the database, errors
  shown in Thai, and the audit log records success only when every step succeeded
- Clear All from Settings also clears the import history, as from Import, and stops
  without deleting anything while purchase orders still refer to the items
- Deletes from Import, the importer, Settings and Low Stock Alerts name the company
- Settings reports a refused save; a refused shelf-life change used to look saved
- `clear_all_data()` qualifies names and searches pg_temp last, as v38 does
- Audit rows carry the user's role and company; without a company no row is written
- After v37, do not re-run v10, v15, v17 or v24

Tests: `supabase/tests/inventory/run.sh` runs v37 in both orders: 2842 passed after
v36 and v38, 3732 passed before them. Fish 601; 33 Vitest; 14 Playwright.

## Importer looks up codes in its own company — 2026-11-30

- The warehouse and item lookups that decide which codes to add before importing
  transactions or lots name the company, so an import by a super_admin adds the codes
  its own company is missing. Other roles see no change. No database change

Tests: 37 Vitest, 14 Playwright.

## Smart Inventory — procurement tables follow permission settings — 2026-11-30

`supabase/migration_v39.sql` (needs v35 and v37). Applied to production 2026-11-30; the frontend change below is
not deployed yet.

- `suppliers`, `purchase_orders` and `purchase_order_lines` take their write rules from
  the company's permissions and feature switches: `menu.procurement.suppliers` or
  `menu.procurement.orders`, together with `action.procurement.create` / `edit` /
  `delete`. Neither is a default, and the procurement menus are not part of the app, so
  in practice only admin and super_admin write; a company with the menus switched off
  leaves super_admin
- Reading and tenant scope are unchanged
- `clear_all_data()` also deletes the company's purchase order lines, then its orders
  left without lines, so they no longer stop Clear All. Suppliers are kept, and so is
  an order that holds another company's line
- The Clear All confirmation and help text in Settings and Import name purchase orders,
  and the audit record counts orders and lines (orders: what is gone, not what there was)
- `receive_po_line()` is unchanged
- After v39, do not re-run v10, v15, v17 or v24; re-run v39 after any re-run of v37

Tests: `supabase/tests/inventory/run.sh`, 4046 passed with v37 after v36 and v38,
4936 passed with it before them. Fish 601; 37 Vitest; 17 Playwright.

## Importer checks before it deletes — 2026-11-30

- An import whose transactions carry a Tx Type the system does not have is refused
  before anything is written or deleted, with a Thai message naming the codes.
  `transaction_types` is shared between companies and read-only for users, so adding
  the missing type always failed, and in Replace All it failed after the delete
- Replace All adds missing warehouses and items before it deletes the old
  transactions. The lot snapshot replace already worked in that order
- The delete and the batches after it are still separate requests: a row the database
  refuses, or a lost connection, can still leave a Replace All half done. No database
  change

Tests: 54 Vitest, 14 Playwright.

## super_admin adds transaction types — 2026-11-30

`supabase/migration_v41.sql` (needs v36; independent of v37 to v40). Applied to
production 2026-11-30; the frontend was deployed the same day.

- A super_admin adds a Tx Type at `/superadmin/transaction-types`. The table is shared,
  so the new type is available to every company
- Adding only: changing or removing a type still has no policy and stays a SQL Editor
  task. An existing code is refused, never overwritten
- The importer's unknown Tx Type message now says to ask a super_admin

Tests: inventory 2922 and 3812 passed; Fish 601; 54 Vitest; 16 Playwright.

## Form checks, visible save errors, settings per company — 2026-12-01

`supabase/migration_v43.sql` and `supabase/migration_v44.sql` (need v39). Not applied yet.
Order: apply v43, deploy the frontend, apply v44. The frontend that is live works with
v43; the new one needs it to save Settings. After v44, an old browser tab cannot save
Settings until it is reloaded.

- A refused save is shown, and the form stays open, on Role Permissions, both Users
  pages, Companies, Features and Modules. Before, nothing was shown
- Switching a company off, all features off, and removing a threshold ask first
- Low Stock Alerts lists the company's own warehouses from the database, refuses negative
  or contradicting levels, says what is missing, and hides its buttons from roles that may
  not edit thresholds
- Shelf life takes whole days from 1 to 36500, per group and global, and the global save
  confirms. v43 also stops a bad stored value from failing every item write
- A duplicate species, customer or company slug is named; a new slug takes a-z, 0-9 and
  hyphens. An allocation is held at most 8760 hours
- system_config: one row per company and key (v43 adds the key, v44 makes it the primary
  key and points clear_all_data at it), so a second company can save Settings
- Never re-run v8 or v20 after v43, nor v15, v37 or v39 after v44

Tests: inventory 4250 and 5140 passed; Fish 601; 108 Vitest; 25 Playwright.

## All-or-nothing import — 2026-12-01

`supabase/migration_v42.sql` (needs v35; independent of v39 to v44). Applied to
production 2026-12-02; the frontend is not deployed yet and needs v42 to import.

- Transactions and lots are uploaded to a staging table, checked as a whole, and written by
  one database call, in Replace All and in Append. A bad row, a lost connection or a closed
  tab leaves the old rows as they were; before, they were already deleted
- The check runs before anything is written, master sheets included, and lists the bad rows
  with their Excel row (first 100, and the total). Master sheets and placeholder warehouses
  and items are still saved separately, before the commit
- Replace writes the difference only: equal rows keep their id
- When the answer to the commit is lost, the page asks the database until it knows. If it
  cannot, it says the result is unknown instead of failed
- One open import per company; one silent for 10 minutes can be taken over. Staged rows go
  on commit and cancel, abandoned ones after 24 hours
- Check and commit have their own 300 s statement timeout

No row is left out silently:

- A row without its key (Transaction No or Item Code; lot Item Code or Warehouse; the code of
  a master sheet; a threshold's Item or Warehouse) is listed with its Excel row and refuses
  the import, master sheets included. A blank first column alone no longer drops a row. Only
  rows with no content, and threshold rows that set no threshold, are skipped
- Transactions that repeat Transaction No + Item Code + Line Num are not refused as lots are:
  NSL's master file is known to repeat keys. The last one is still kept, but the page counts
  the repeats, names the ones whose content differs (and how many are for another warehouse),
  and does not start until the user accepts

Files are read more strictly. Refused now: a lot repeated in the file (before, its whole
batch was dropped and the import reported success); a date typed as text that is not
year-first with separators, such as 03/04/2026 or 20260331; a blank Tx Type (it became 0, Opening); text in a number
column (it became empty); a ToDate missing on some lot rows only.

An old browser tab still imports the old way until it is reloaded.

Tests: inventory 4706 and 5596 passed; Fish 601; 157 Vitest; 32 Playwright. With 288,715
rows on a local Postgres 17: check 0.8 s, commit 1.2 s for an unchanged file and 7.6 s when
every row differs.

## Smart Inventory — receiving goods follows permission settings — 2026-11-30

`supabase/migration_v40.sql` (needs v35 and v39). Applied to production 2026-12-01. No frontend
change.

- `receive_po_line()` needs `action.import.execute` and `menu.procurement.orders`, both
  resolved as in the rest of the app: role defaults and the company's feature switches
  count. In practice admin and super_admin receive goods, and other roles only when the
  company grants both keys
- Receipts of one company run one after another, so two at the same time both succeed
  and an order whose last lines arrive together is marked arrived
- Table names are qualified and pg_temp is searched last
- Signature, grants, quantity checks, error codes and tenant scope are unchanged
- After v40, do not re-run v3, v5 or v16
- Open: a receipt's `trans_num` is the company's highest plus one, so it could meet a
  SAP number imported later

Tests: `supabase/tests/inventory/run.sh`, 4828 passed with v37 after v36 and v38,
5718 passed with it before them. Fish 601; 157 Vitest; 34 Playwright.
