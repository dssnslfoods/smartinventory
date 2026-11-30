// ── Smart Inventory user manual (Thai) ───────────────────────────────────────
//
// Text of /manual. Formulas follow the live views: v_stock_onhand, v_item_wac,
// v_stock_alerts, v_lot_aging, v_slow_moving and v_inventory_turnover.
// **x** renders as bold. Figures are checked in src/lib/inventoryManual.test.ts.

import { PERMISSIONS, type PermissionKey, type UserRole } from '@/types/auth';

export const manualText = {
  title:     'คู่มือการใช้งาน',
  subtitle:  'การทำงานจริงตั้งแต่นำเข้าข้อมูลจนตัดสินใจสั่งซื้อและระบายสต็อก พร้อมตัวอย่าง',
  tabs: {
    flow:   'ภาพรวม',
    case:   'ตัวอย่างใช้งานจริง',
    issues: 'กรณีที่พบบ่อย',
    role:   'งานตามบทบาท',
    ref:    'สูตรและสถานะ',
  },
  tabsLabel: 'หัวข้อคู่มือ',
  open:      'เปิดหน้านี้',
  noAccess:  'บทบาทของคุณไม่มีสิทธิ์เปิดหน้านี้',
  result:    'ผลลัพธ์',
  situation: 'เหตุการณ์',
  cause:     'สาเหตุ',
  todo:      'วิธีทำ',
  pickRole:  'เลือกบทบาท',
  rhythm:    'งานประจำ',
  limits:    'ข้อจำกัด',
  roleNote:  'สิทธิ์ในตารางนี้เป็นค่าเริ่มต้น ผู้ดูแลระบบปรับได้ที่เมนู สิทธิ์การเข้าถึง เมนูที่คุณเห็นจริงจึงอาจต่างไป',
  keyFact:   'ยอดสต็อกในระบบนี้คือยอดนับจริงตาม Lot ของ snapshot ล่าสุดที่นำเข้า ระบบไม่ได้ตัดสต็อกเอง การรับ จ่าย โอน ทำใน SAP แล้วนำเข้าใหม่ ยอดจึงจะเปลี่ยน',
  loop:      'ทำวนทุกรอบ: นำเข้าใหม่ → ตรวจ → ลงมือใน SAP หรือหน้างาน → นำเข้ารอบถัดไปเพื่อดูผล',
  before:    'ยอดของสินค้าหลังขั้นนี้',
  wordNote:  'ต้องการรายละเอียดทุกหน้าจอ ดาวน์โหลดคู่มือฉบับเต็ม (Word) ได้ที่เมนูข้าง',
} as const;

// ── 1. The flow ──────────────────────────────────────────────────────────────

export interface FlowStep { no: number; title: string; path: string; permission: PermissionKey; short: string }

export const flowSteps: FlowStep[] = [
  { no: 1, title: 'นำเข้าข้อมูล', path: '/admin/import', permission: PERMISSIONS.MENU_IMPORT,
    short: 'ส่งออกจาก SAP ใส่ไฟล์ Excel แล้วนำเข้าที่ **Data Import** ยอดล่าสุดมาจาก Sheet **Lot Inventory**' },
  { no: 2, title: 'ดูภาพรวม', path: '/', permission: PERMISSIONS.MENU_DASHBOARD,
    short: 'เช็คมูลค่าสต็อก อายุ Lot ของค้าง และรายการวิกฤต ที่ **Dashboard**' },
  { no: 3, title: 'ตรวจยอดคงเหลือ', path: '/stock', permission: PERMISSIONS.MENU_STOCK,
    short: 'ค้นหาสินค้าที่ **Stock On-Hand** กดแถวเพื่อดูราย Lot กดตัวเลขคงเหลือเพื่อกระทบยอด' },
  { no: 4, title: 'ดูสินค้าที่ต้องสั่ง', path: '/alerts', permission: PERMISSIONS.MENU_ALERTS,
    short: '**Low Stock Alerts** แยก Critical / Warning / Overstock ตามเกณฑ์ที่ตั้งไว้' },
  { no: 5, title: 'จัดการ Lot ใกล้หมดอายุ', path: '/lots', permission: PERMISSIONS.MENU_LOTS,
    short: '**Lot Inventory** กดช่วงอายุเพื่อกรอง แล้วหยิบของตามลำดับ FEFO' },
  { no: 6, title: 'ตรวจการเคลื่อนไหว', path: '/movement', permission: PERMISSIONS.MENU_MOVEMENT,
    short: '**Movement History** ดูรับ จ่าย โอน รายเอกสาร หรือภาพรวมแบบ Waterfall' },
  { no: 7, title: 'ดูต้นทุนและมูลค่า', path: '/valuation', permission: PERMISSIONS.MENU_VALUATION,
    short: '**Cost & Valuation** มูลค่าแบบ Moving Avg เทียบ Std Cost และต้นทุนถือครอง' },
  { no: 8, title: 'วิเคราะห์และตัดสินใจ', path: '/reports', permission: PERMISSIONS.MENU_REPORTS,
    short: '**Management Reports** VV Matrix, Slow Moving, Turnover และ FEFO Pick List' },
];

// ── 2. Worked example ────────────────────────────────────────────────────────

export const caseIntro = {
  title: 'เคส: แป้งทอดกรอบ คลัง FG01',
  body:  'ติดตามสินค้าตัวเดียวตั้งแต่นำเข้า ตรวจ สั่งซื้อ หยิบของ จนรับของใหม่ ตัวเลขและชื่อเป็นข้อมูลสมมติ แต่คำนวณด้วยสูตรเดียวกับระบบ',
};

export interface Lot { lot: string; qty: number; cost: number; days: number }
export interface CaseStep {
  no:      number;
  who:     string;
  title:   string;
  actions: string[];
  result:  string;
  lots?:   Lot[];
}

export const caseThreshold = { min: 150, reorder: 250, max: 500 };
/** Units out per day over the last 90 days (900 ÷ 90). */
export const caseDailyOut = 10;
/** Cost of goods out in the last 365 days. */
export const caseAnnualOut = 404_000;

const L1 = { lot: 'L1', qty: 40, cost: 100, days: 20 };
const L2 = { lot: 'L2', qty: 100, cost: 110, days: 75 };
const L3 = { lot: 'L3', qty: 60, cost: 120, days: 200 };
const L4 = { lot: 'L4', qty: 300, cost: 115, days: 300 };

export const caseSteps: CaseStep[] = [
  { no: 1, who: 'Supervisor', title: 'นำเข้า snapshot วันแรก',
    actions: [
      'เมนู **Data Import** → **โหลด All-in-One Template** → วางข้อมูลจาก SAP',
      'ลากไฟล์มาวาง → ตรวจจำนวนแถวและแถวไม่สมบูรณ์ → Transactions เลือก **Append Only** → **เริ่ม Import**',
    ],
    result: 'ทุก Sheet ขึ้น "สำเร็จ — บันทึกแล้ว" ได้ 3 Lot รวม 200 กก. มูลค่า 40×100 + 100×110 + 60×120 = 22,200 บาท',
    lots: [L1, L2, L3] },
  { no: 3, who: 'Supervisor', title: 'ตรวจยอดและต้นทุนเฉลี่ย',
    actions: ['เมนู **Stock On-Hand** → ค้นหารหัสสินค้า → กดตัวเลขคงเหลือเพื่อดูที่มาและกระทบยอด'],
    result: 'คงเหลือ 200 กก. ต้นทุนเฉลี่ย (Moving Avg) 22,200 ÷ 200 = 111.00 บาท/กก.' },
  { no: 4, who: 'Supervisor', title: 'ตั้งเกณฑ์แจ้งเตือนครั้งแรก',
    actions: ['เมนู **Low Stock Alerts** → **Set Threshold** → รหัสสินค้า คลัง → Min 150, Reorder 250, Max 500 → บันทึก'],
    result: '200 ต่ำกว่า Reorder 250 จึงเป็น Warning ใช้เฉลี่ยวันละ 900 ÷ 90 = 10 กก. จึงเหลือพอใช้ 200 ÷ 10 = 20 วัน' },
  { no: 4, who: 'Supervisor', title: 'คำนวณจำนวนสั่งซื้อ',
    actions: ['คิดเอง: Max − คงเหลือ − ของที่สั่งไว้แล้ว แล้วเปิด PO ใน SAP'],
    result: '500 − 200 − 0 = 300 กก. ประมาณ 300 × 111 = 33,300 บาท' },
  { no: 5, who: 'Supervisor', title: 'หยิบของให้ลูกค้า 60 กก. ตาม FEFO',
    actions: ['เมนู **Management Reports** → แท็บ **FEFO Pick List** → หยิบ Lot ที่หมดอายุก่อน'],
    result: 'หยิบ L1 ทั้งหมด 40 กก. (เหลืออายุ 20 วัน) แล้วหยิบ L2 อีก 20 กก. บันทึกจ่ายใน SAP' },
  { no: 1, who: 'Supervisor', title: 'นำเข้า snapshot หลังจ่ายของ',
    actions: ['ส่งออกจาก SAP ใหม่ให้ครบทุกคลัง → นำเข้าเหมือนเดิม'],
    result: 'คงเหลือ 140 กก. มูลค่า 16,000 บาท ต้นทุนเฉลี่ย 114.29 บาท/กก. ต่ำกว่า Min 150 จึงเป็น Critical ให้ตามของที่สั่ง',
    lots: [{ ...L2, qty: 80 }, L3] },
  { no: 1, who: 'Supervisor', title: 'รับของ 300 กก. แล้วนำเข้าอีกครั้ง',
    actions: ['รับของใน SAP (L4 ราคา 115 บาท/กก.) → นำเข้า snapshot ใหม่'],
    result: 'คงเหลือ 440 กก. มูลค่า 50,500 บาท ต้นทุนเฉลี่ย 114.77 บาท/กก. อยู่ระหว่าง Reorder กับ Max จึงกลับเป็น Normal',
    lots: [{ ...L2, qty: 80 }, L3, L4] },
  { no: 8, who: 'Executive', title: 'ดูผลรอบเดือน',
    actions: ['เมนู **Management Reports** → แท็บ **Inventory Turnover** และ **VV Matrix**'],
    result: 'ต้นทุนของที่จ่ายออก 365 วัน 404,000 ÷ มูลค่าคงเหลือ 50,500 = 8.00 รอบ/ปี คงคลังเฉลี่ย 365 ÷ 8 = 46 วัน อยู่ในช่วง "ปานกลาง" (3–10×)' },
];

// ── 3. When it does not go to plan ───────────────────────────────────────────

export interface Issue { title: string; situation: string; cause: string; todo: string[] }

export const issues: Issue[] = [
  { title: 'นำเข้าแล้วสต็อกหายไปหลายรายการ',
    situation: 'เมื่อวานมี 900 รายการ วันนี้เหลือ 200',
    cause: 'ไฟล์ Lot มีไม่ครบทุกคลัง ระบบใช้เฉพาะ snapshot วันที่ล่าสุด และการนำเข้าวันที่เดิมจะแทนที่ข้อมูลวันนั้นทั้งหมด ถ้าไม่ใส่วันที่ (ToDate) ระบบใช้วันที่นำเข้า',
    todo: ['ส่งออก Lot จาก SAP ใหม่ให้ครบทุกคลัง', 'ใส่ ToDate เป็นวันเดิม แล้วนำเข้าซ้ำเฉพาะ Sheet **Lot Inventory**'] },
  { title: 'Import ค้างหรือล้มเหลวกลางทาง',
    situation: 'บาง Sheet ขึ้น ✅ บาง Sheet ขึ้น ❌',
    cause: 'ข้อมูลผิดรูปแบบหรือเน็ตหลุดระหว่าง Sheet นั้น',
    todo: ['อ่านข้อความ error แล้วแก้ในไฟล์', 'ปิด Sheet ที่ ✅ แล้ว แล้วนำเข้าเฉพาะ Sheet ที่เหลือ'] },
  { title: 'มีแถวไม่สมบูรณ์',
    situation: 'หน้า Import แจ้งว่าพบแถวไม่สมบูรณ์',
    cause: 'ช่องบังคับว่าง เช่น รหัสสินค้าหรือคลัง',
    todo: ['ดูตัวอย่างแถว แก้ในไฟล์แล้วอัปโหลดใหม่ หรือกดตัดออกเฉพาะแถวขยะ'] },
  { title: 'กด Replace All ผิด',
    situation: 'ประวัติการเคลื่อนไหวเหลือเฉพาะช่วงในไฟล์ล่าสุด',
    cause: '**Replace All** ลบ Transactions เดิมทั้งหมดก่อนนำเข้า ย้อนกลับไม่ได้',
    todo: ['ส่งออก Transactions จาก SAP ย้อนหลังทั้งหมดแล้วนำเข้าใหม่', 'งานประจำให้ใช้ **Append Only** เสมอ เอกสารซ้ำจะถูกอัปเดต ไม่เพิ่มซ้ำ'] },
  { title: 'สินค้าใกล้หมดแต่ไม่ขึ้นแจ้งเตือน',
    situation: 'ของเหลือน้อยมากแต่ไม่อยู่ใน Low Stock Alerts',
    cause: 'ยังไม่ได้ตั้ง Threshold ของสินค้า × คลังนั้น หรือสินค้าเป็น Inactive',
    todo: ['เพิ่ม Threshold ที่ **Low Stock Alerts** หรือนำเข้าผ่าน Sheet **Thresholds**'] },
  { title: 'สินค้าหมดเกลี้ยงแล้วหายจากแจ้งเตือน',
    situation: 'เมื่อวาน Critical วันนี้ไม่มีรายการเลย',
    cause: 'ไม่มี Lot เหลือใน snapshot ล่าสุด ระบบจึงไม่มีแถวให้เทียบเกณฑ์',
    todo: ['เทียบกับไฟล์ที่ส่งออกไว้รอบก่อน (ปุ่ม Export) และรายการสั่งซื้อใน SAP'] },
  { title: 'ยอดนับจริงไม่ตรงกับยอดเคลื่อนไหว',
    situation: 'หน้ากระทบยอดแสดงส่วนต่าง',
    cause: 'มักเกิดจากขาโอนใน SAP หรือ Transactions นำเข้าไม่ครบช่วง',
    todo: ['ยึดยอดนับจริงจาก Lot ซึ่งเป็นยอดที่ระบบใช้', 'ตรวจรายการโอนใน **Movement History** แล้วแก้ต้นทางใน SAP'] },
  { title: 'มี Lot หมดอายุค้าง',
    situation: 'กล่อง "หมดอายุแล้ว" ใน Lot Inventory มีรายการ',
    cause: 'ของยังไม่ถูกตัดออกใน SAP หรือวันหมดอายุในไฟล์ผิด',
    todo: ['กดกล่องเพื่อกรอง แล้วตรวจของจริง', 'ตัดจำหน่ายหรือแก้วันที่ใน SAP แล้วนำเข้าใหม่'] },
  { title: 'ขึ้น FEFO Violation',
    situation: 'แท็บ Slow Moving แจ้ง FEFO Violation',
    cause: 'มี Lot รับเข้ามาเกิน 180 วันค้างอยู่ ทั้งที่มี Lot รับเข้าใหม่กว่า',
    todo: ['หยิบ Lot เก่าก่อนตาม **FEFO Pick List**', 'ตรวจตำแหน่งวางของในคลัง'] },
  { title: 'ของค้าง ไม่เคลื่อนไหว',
    situation: 'สินค้าไม่มีการจ่ายออก 90 วันขึ้นไป',
    cause: '90–179 วันเป็น Slow Moving ตั้งแต่ 180 วันหรือไม่เคยจ่ายเลยเป็น Dead Stock',
    todo: ['ดูแท็บ **Slow Moving** เรียงตามมูลค่า', 'หยุดสั่งเพิ่ม แล้ววางแผนระบายหรือตัดจำหน่าย'] },
  { title: 'ไม่เห็นเมนูที่ต้องใช้',
    situation: 'เมนูข้างไม่มีหน้าที่เพื่อนร่วมงานเห็น',
    cause: 'บทบาทของคุณไม่มีสิทธิ์ หรือบริษัทปิดฟีเจอร์นั้น',
    todo: ['แจ้งผู้ดูแลระบบให้ปรับที่เมนู **สิทธิ์การเข้าถึง**'] },
];

// ── 4. Work by role ──────────────────────────────────────────────────────────

export type ManualRole = Exclude<UserRole, 'super_admin'>;
export interface RoleGuide { duty: string; rhythm: string[]; limits: string }

export const roleGuides: Record<ManualRole, RoleGuide> = {
  staff: { duty: 'ตรวจยอดและแจ้งของใกล้หมด',
    rhythm: ['ทุกวัน: เปิด **Low Stock Alerts** ดู Critical และ Warning', 'ก่อนหยิบของ: ค้นหาใน **Stock On-Hand** แล้วกดแถวดูราย Lot หยิบ Lot ที่หมดอายุก่อน'],
    limits: 'เห็นเฉพาะ Dashboard, Stock On-Hand และ Low Stock Alerts' },
  supervisor: { duty: 'นำเข้าข้อมูล ดูแลเกณฑ์ และจัดการ Lot',
    rhythm: ['ทุกรอบนำเข้า: **Data Import** แล้วตรวจยอดรวมที่ **Dashboard**', 'ทุกวัน: ไล่ Critical และ Lot ที่เหลืออายุไม่เกิน 30 วัน',
             'ทุกสัปดาห์: ตรวจ FEFO Violation และสุ่มกระทบยอด', 'ทุกเดือน: ทบทวน Min / Reorder / Max'],
    limits: 'จัดการผู้ใช้และดู Audit Log ไม่ได้' },
  executive: { duty: 'ดูภาพรวมและตัดสินใจเรื่องเงินจมในสต็อก',
    rhythm: ['ทุกสัปดาห์: **Dashboard** และ **Smart Report (AI)**', 'ทุกเดือน: **Cost & Valuation** และ **Management Reports** (Turnover, Slow Moving, VV Matrix)',
             'มีคำถาม: ถาม **Ask Me (AI)** แล้วตรวจตัวเลขกับหน้ารายงานก่อนใช้ตัดสินใจ'],
    limits: 'ดูอย่างเดียว นำเข้าหรือแก้ตั้งค่าไม่ได้' },
  admin: { duty: 'ดูแลผู้ใช้ สิทธิ์ และตั้งค่าระบบของบริษัท',
    rhythm: ['เพิ่มผู้ใช้ที่ **ผู้ใช้งาน** ส่งรหัสชั่วคราวให้ ผู้ใช้ต้องเปลี่ยนรหัสเมื่อเข้าครั้งแรก', 'กำหนดเมนูของแต่ละบทบาทที่ **สิทธิ์การเข้าถึง**',
             'ตั้ง Shelf Life และเกณฑ์ VV Matrix ที่ **Settings**', 'ตรวจ **Audit Log** เมื่อมีการลบข้อมูลหรือรีเซ็ตรหัส'],
    limits: 'ปุ่มล้างฐานข้อมูลลบทุกอย่างและย้อนคืนไม่ได้ ห้ามใช้ระหว่างปฏิบัติงาน' },
};

// ── 5. Formulas and statuses ─────────────────────────────────────────────────

export const refGroups: { title: string; rows: [string, string][] }[] = [
  { title: 'สถานะแจ้งเตือน', rows: [
    ['Critical', 'คงเหลือ < Min'], ['Warning', 'คงเหลือ < Reorder Point'],
    ['Overstock', 'คงเหลือ > Max (ถ้าตั้ง Max ไว้)'], ['Normal', 'นอกเหนือจากข้างต้น']] },
  { title: 'อายุ Lot (วันก่อนหมดอายุ)', rows: [
    ['หมดอายุแล้ว', 'ต่ำกว่า 0 วัน'], ['≤ 30 วัน', 'เร่งระบายด่วน'], ['31–60 วัน', 'ทำโปรโมชั่น'],
    ['61–90 วัน', 'วางแผนระบาย'], ['91–180 วัน', 'ปลอดภัย'], ['> 180 วัน', 'สดเต็มที่']] },
  { title: 'การเคลื่อนไหว', rows: [
    ['Normal', 'จ่ายออกครั้งล่าสุดไม่ถึง 90 วัน'], ['Slow Moving', '90–179 วัน'], ['Dead Stock', 'ตั้งแต่ 180 วัน หรือไม่เคยจ่าย']] },
  { title: 'รอบหมุนเวียน (ต่อปี)', rows: [
    ['หมุนช้ามาก', '0–1.5×'], ['ค่อนข้างช้า', '1.5–3×'], ['ปานกลาง', '3–10×'], ['หมุนเร็ว', '10× ขึ้นไป']] },
  { title: 'สูตรหลัก', rows: [
    ['คงเหลือ', 'ผลรวม Lot ของ snapshot ล่าสุด'], ['Moving Avg', 'มูลค่า Lot รวม ÷ จำนวนรวมทุกคลัง'], ['มูลค่าสต็อก', 'คงเหลือ × Moving Avg'],
    ['Days Left', 'คงเหลือ ÷ จ่ายออกเฉลี่ยต่อวันใน 90 วัน'], ['Turnover', 'ต้นทุนของที่จ่ายออก 365 วัน ÷ มูลค่าคงเหลือปัจจุบัน'], ['Days on Hand', '365 ÷ Turnover']] },
  { title: 'VV Matrix (ค่าเริ่มต้น)', rows: [
    ['สูตร', 'ValueScore × (ValidityScore ÷ 5)^α'], ['Class A', 'มูลค่าสูงและสด รักษาให้มีของ'],
    ['Class B', 'ติดตามและปรับให้เหมาะ'], ['Class C', 'ลดการสั่งและเร่งระบาย'], ['Critical', 'มูลค่าสูงแต่ใกล้หมดอายุ ขายด่วน']] },
];
