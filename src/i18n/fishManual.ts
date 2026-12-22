// ── SmartFishFlow user manual (Thai) ─────────────────────────────────────────
//
// Text of /fish/manual. Names of menus, buttons and statuses come from th.ts,
// so the manual cannot drift from the screens. **x** renders as bold.
// The worked example uses the figures of the SRS section 10 golden path, which
// e2e/golden-path.spec.ts and supabase/tests/fish/p8_dashboard.sql check.

import type { ErrorCode } from '@/lib/errors';
import type { FishRole } from '@/types/modules';
import { th } from '@/i18n/th';

const F = th.fish;
const b = (s: string) => `**${s}**`;

export const manualText = {
  title:    F.manual,
  subtitle: 'ขั้นตอนการทำงานจริงตั้งแต่ประมูลปลาจนส่งมอบลูกค้า พร้อมตัวอย่าง',
  tabs: {
    flow:   'ภาพรวม',
    case:   'ตัวอย่างใช้งานจริง',
    issues: 'กรณีที่พบบ่อย',
    role:   'งานตามบทบาท',
    ref:    'สถานะและข้อความแจ้ง',
  },
  tabsLabel:  'หัวข้อคู่มือ',
  yourStep:   'ขั้นของคุณ',
  open:       'เปิดหน้านี้',
  result:     'ผลลัพธ์',
  situation:  'เหตุการณ์',
  todo:       'วิธีทำ',
  after:      'ผลที่ได้',
  poolTitle:  'ยอดปลาของล็อตหลังขั้นนี้ (กก.)',
  adminAlso:  'ผู้ดูแลระบบทำแทนได้ทุกขั้น ยกเว้นบันทึกความต้องการ และยืนยันหรือปฏิเสธสิทธิการจอง ซึ่งเป็นของฝ่ายขายเท่านั้น',
  holdNote:   `${F.terms.available} = ${F.terms.onHand} − ${F.terms.held} ปลาถูกกันไว้ทันทีที่ Allocate แม้ฝ่ายขายยังไม่ยืนยัน จึงจัดสรรซ้ำไม่ได้ และสต๊อกติดลบไม่ได้`,
  allRoles:   'เลือกบทบาท',
  cannot:     'ทำไม่ได้',
  statusTitle: 'ความหมายของสถานะ',
  errorTitle:  'ข้อความแจ้งและวิธีแก้',
  errorMsg:    'ข้อความ',
  errorFix:    'สาเหตุและวิธีแก้',
} as const;

// ── 1. The flow ──────────────────────────────────────────────────────────────

export interface FlowStep {
  no:    number;
  title: string;
  roles: FishRole[];
  path:  string;
  /** Roles that can open `path`. */
  open:  FishRole[];
  short: string;
}

export const flowSteps: FlowStep[] = [
  { no: 1, title: 'บันทึกประมูลและรับเข้า Pool', roles: ['purchase'], path: '/fish/lots', open: ['purchase', 'ho_sales', 'executive', 'admin'],
    short: `บันทึกล็อต แล้ว ${b(F.lots.actReceive)} ด้วยน้ำหนักชั่งจริง ระบบคำนวณต้นทุน/กก.` },
  { no: 2, title: 'ตั้งราคาขาย', roles: ['purchase', 'ho_sales', 'executive'], path: '/fish/pricing', open: ['purchase', 'ho_sales', 'executive', 'admin'],
    short: `จัดซื้อ ${b(F.pricing.actRequest)} แล้ว HO Sales หรือผู้บริหาร ${b(F.pricing.actApprove)}` },
  { no: 3, title: 'แจ้งความต้องการ', roles: ['sales'], path: '/fish/demands', open: ['sales', 'purchase', 'ho_sales', 'executive', 'admin'],
    short: 'ฝ่ายขายบันทึกว่าลูกค้ารายไหนต้องการปลาอะไร กี่กิโล วันไหน แล้วจองล็อตได้เลย' },
  { no: 4, title: 'Allocate สิทธิการจอง', roles: ['ho_sales', 'purchase'], path: '/fish/allocations', open: ['sales', 'purchase', 'ho_sales', 'executive', 'admin'],
    short: 'แบ่งปลาจากล็อตให้พนักงานขาย ตามความต้องการของลูกค้ารายหนึ่ง ยอดถูกกันไว้ทันที' },
  { no: 5, title: 'ยืนยันสิทธิและออกใบสั่งขาย', roles: ['sales'], path: '/fish/orders', open: ['sales', 'ho_sales', 'executive', 'admin'],
    short: `${b(F.allocations.actConfirm)} แล้วสร้าง ${b(F.orders.title)} ระบุ${F.orders.splitTitle}ให้ครบทุก กก. แล้วยืนยัน ระบบสร้างใบสั่งผลิตให้อัตโนมัติ` },
  { no: 6, title: 'ผลิตและเบิกปลา', roles: ['production'], path: '/fish/production', open: ['production', 'ho_sales', 'executive', 'admin'],
    short: `${b(F.production.actIssue)} ${b(F.production.actOutput)} แล้ว ${b(F.production.actComplete)}` },
  { no: 7, title: 'จัดส่งและส่งมอบ', roles: ['logistics'], path: '/fish/deliveries', open: ['logistics', 'ho_sales', 'executive', 'admin', 'sales'],
    short: `${b(F.deliveries.actPlan)} ${b(F.deliveries.routeAuto)} ออกรถ แล้ว ${b(F.deliveries.actConfirm)} พร้อมชื่อผู้รับ` },
  { no: 8, title: 'ดูผลประกอบการ', roles: ['executive', 'ho_sales'], path: '/fish/dashboard', open: ['executive', 'ho_sales', 'admin'],
    short: 'ยอดขายเทียบต้นทุน งานค้าง สถานะขนส่ง และสต๊อกที่เหลือ' },
];

// ── 2. Worked example ────────────────────────────────────────────────────────

export const caseIntro = {
  title: 'เคส: ร้านครัวทะเลสั่งปลากะพง 50 กก.',
  body:  'บริษัทประมูลปลากะพงได้ 100 กก. ราคา 50 บาท/กก. มีค่าใช้จ่ายอื่น 200 บาท ต่อมาร้านครัวทะเลสั่ง 50 กก. ติดตามเคสนี้ตั้งแต่ต้นจนปิดงาน ชื่อร้านเป็นชื่อสมมติ',
};

export interface CaseStep {
  no:      number;
  roles:   FishRole[];
  title:   string;
  actions: string[];
  result:  string;
  pool?:   { onHand: string; held: string; available: string };
}

export const caseSteps: CaseStep[] = [
  { no: 1, roles: ['purchase'], title: 'บันทึกล็อตที่ประมูลได้',
    actions: [
      `เมนู ${b(F.lots.title)} → ${b(F.lots.newLot)}`,
      'เลือกปลากะพง น้ำหนักประมูล 100 ราคา/กก. 50 ค่าใช้จ่ายอื่น 200 แล้วบันทึก',
    ],
    result: `ต้นทุนรวม 100 × 50 + 200 = 5,200 บาท ได้เลขที่ล็อต LOT-… สถานะ "${F.lotStatus.AUCTIONED}" ยังไม่นับเป็นสต๊อก` },
  { no: 1, roles: ['purchase'], title: 'ปลาถึงโรงงาน ชั่งได้จริง 98 กก.',
    actions: [`เปิดล็อต → ${b(F.lots.actReceive)} → กรอก 98 → ยืนยัน (ทำได้ครั้งเดียว ตรวจน้ำหนักก่อน)`],
    result: `ต้นทุน/กก. = 5,200 ÷ 98 = 53.06 บาท (คิดจากน้ำหนักชั่งจริง) สถานะเป็น "${F.lotStatus.IN_POOL}" ล็อตขึ้นในเมนู ${F.pool.title} คลิกที่ล็อตเพื่อดูแดชบอร์ดของล็อต`,
    pool: { onHand: '98', held: '0', available: '98' } },
  { no: 2, roles: ['purchase'], title: 'ขอราคาขาย',
    actions: [`เมนู ${b(F.pricing.title)} → แท็บ ${b(F.pricing.tabLots)} → ${b(F.pricing.actRequest)}`],
    result: 'ถ้ามีหลักเกณฑ์บวกเพิ่ม 50% ระบบแนะนำ 79.59 บาท และแจ้งเตือน HO Sales กับผู้บริหาร' },
  { no: 2, roles: ['ho_sales'], title: 'อนุมัติราคา 80 บาท',
    actions: [`เมนู ${b(F.pricing.title)} → แท็บ ${b(F.pricing.tabPending)} → ${b(F.pricing.actApprove)} → แก้ราคาเป็น 80 → ${b(F.pricing.actApprove)}`],
    result: `ฝ่ายขายเห็นล็อตนี้ใน "${F.sellable.title}" ราคา 80 บาท/กก. โดยไม่เห็นต้นทุน` },
  { no: 3, roles: ['sales'], title: 'ร้านครัวทะเลโทรสั่ง 50 กก. — บันทึกและจองล็อต',
    actions: [
      `ถ้ายังไม่มีลูกค้ารายนี้ ให้เพิ่มที่เมนู ${b(F.customers)} ก่อน`,
      `เมนู ${b(F.demands.title)} → ${b(F.demands.newDemand)} → ปลากะพง 50 กก. เลือกลูกค้าและวันที่ต้องการ`,
      `ระบบเสนอล็อตราคาขายต่ำสุดก่อน คลิกเลขล็อตเพื่อดูรายละเอียด แก้จำนวนต่อล็อตได้ → ${b(F.demands.book.submitBook('50.000'))}`,
    ],
    result: `ได้เลขที่ DMD-… และ ALC-… สถานะ "${F.allocStatus.CONFIRMED}" ทันที ความต้องการเป็น "${F.demandStatus.FULFILLED}" ถ้ามีคนจองตัดหน้า ระบบจองเท่าที่ว่างจริง ส่วนที่ขาดค้างให้ฝ่ายจัดสรรเห็น`,
    pool: { onHand: '98', held: '50', available: '48' } },
  { no: 4, roles: ['ho_sales'], title: 'ถ้าฝ่ายขายจองเองได้ไม่ครบ: Allocate ส่วนที่ขาด',
    actions: [`เมนู ${b(F.demands.title)} → รายการที่ยัง "${F.demandStatus.OPEN}" → ${b(F.demands.actAllocate)} → เลือกล็อต พนักงานขาย จำนวน → ${b(F.allocations.newAllocation)}`,
      'ต้องเลือกความต้องการเสมอ เพราะลูกค้าของความต้องการคือคนที่ใบสั่งขายใช้ค้นสิทธินี้เจอ'],
    result: `ได้ ALC-… สถานะ "${F.allocStatus.ALLOCATED}" และแจ้งเตือนพนักงานขายให้ ${b(F.allocations.actConfirm)}` },
  { no: 5, roles: ['sales'], title: 'ออกใบสั่งขาย',
    actions: [
      `เมนู ${b(F.orders.title)} → ${b(F.orders.newOrder)} ตาราง "${F.orders.openTitle}" ด้านขวา (จอมือถืออยู่ใต้ฟอร์ม) แสดงปลาที่คุณจองไว้แยกตามลูกค้า → กด ${b(F.orders.openPick)} ที่ร้านครัวทะเล แล้วใส่วันที่ต้องส่ง`,
      `${b(F.orders.flowLink)} → ติ๊กสิทธิของร้านนี้ แก้จำนวนได้ไม่เกินที่ว่าง → ${b(F.orders.flowModalPickQty)} หน้านี้แสดงเฉพาะสิทธิของลูกค้ารายที่เลือก หลายล็อตราคาต่างกันจะเห็นราคาขายเฉลี่ย`,
      `${b(F.orders.splitTitle)} → ${b(F.orders.splitAdd)} เช่น แล่ฟิเล่ 30 กก. + ทั้งตัว (ไม่แปรรูป) 20 กก. รวมต้องเท่ากับ 50 กก. ที่สั่งพอดี ขายทั้งตัวทั้งหมดให้เลือกทั้งตัว 50 กก.`,
      `${b(F.orders.createWithLines(1))} → ได้ใบร่าง ตรวจยอด → ${b(F.orders.actConfirm)}`,
    ],
    result: `ยอดขาย 50 × 80 = 4,000 บาท ได้ SO-… และระบบสร้างใบสั่งผลิต PO-… พร้อมแจ้งฝ่ายผลิตทันที แก้รายการไม่ได้อีก ถ้ารูปแบบการแปรรูปยังไม่ครบ ปุ่มยืนยันจะกดไม่ได้และบอกว่ายังขาดกี่ กก.` },
  { no: 6, roles: ['production'], title: 'เบิกปลา 50 กก. และบันทึกผลผลิต',
    actions: [
      `เมนู ${b(F.production.title)} → เปิดใบสั่งผลิต → ดู${F.orders.splitTitle}ที่ฝ่ายขายระบุ (แล่ฟิเล่ 30 ทั้งตัว 20)`,
      `${b(F.production.actIssue)} 50 (แบ่งเบิกหลายครั้งได้)`,
      `${b(F.production.actOutput)} → ได้จริง 45`,
    ],
    result: 'Yield = 45 ÷ 50 = 90% สต๊อกของล็อตถูกตัดตอนเบิก',
    pool: { onHand: '48', held: '0', available: '48' } },
  { no: 6, roles: ['production'], title: 'ปิดใบสั่งผลิต',
    actions: [`${b(F.production.actComplete)} → ยืนยัน`],
    result: `ใบสั่งขายเป็น "${F.soStatus.READY_TO_SHIP}" และแจ้งฝ่ายขนส่ง` },
  { no: 7, roles: ['logistics'], title: 'วางแผนและออกรถ',
    actions: [
      `เมนู ${b(F.deliveries.title)} → ${b(F.deliveries.queue)} → ${b(F.deliveries.actPlan)} → วันที่ส่งตั้งไว้เป็นวันที่ต้องส่งของใบสั่งขายให้แล้ว (ถ้าวันนั้นผ่านไปแล้วจะเป็นวันนี้) → ใส่${F.deliveries.route} ทะเบียนรถ คนขับ`,
      `ส่วน ${b(F.deliveries.routeTitle)} → เลือกวันที่ส่งและสาย → ${b(F.deliveries.routeAuto)} ระบบเรียงจุดส่งจากต้นทางไปจุดที่ใกล้ที่สุดทีละจุด พร้อมแผนที่และระยะทาง`,
      `${b(F.deliveries.actPrint)} (เปิดในแท็บเดิม กด ${b(F.deliveries.backToNote)} เพื่อกลับ) → ${b(F.deliveries.actDispatch)} → เมื่อรถวิ่งกด ${b(F.deliveries.actInTransit)}`,
    ],
    result: `ได้ DL-… พร้อมลำดับจุดส่ง ฝ่ายขายติดตามสถานะได้ที่เมนู ${F.deliveries.title}` },
  { no: 7, roles: ['logistics'], title: 'ส่งถึงร้าน',
    actions: [`${b(F.deliveries.actConfirm)} → ชื่อผู้รับ → แนบรูปหลักฐานถ้ามี → ยืนยัน`],
    result: `ใบสั่งขายเป็น "${F.soStatus.DELIVERED}" และแจ้งพนักงานขาย ย้อนกลับไม่ได้` },
  { no: 8, roles: ['executive', 'ho_sales'], title: 'ดูผลของเคสนี้',
    actions: [`เมนู ${b(F.dashboard.title)} → เลือกช่วงวันที่ที่มีการส่งมอบ`],
    result: 'ยอดขาย 4,000.00 − ต้นทุนปลาที่เบิก 50 × 53.0612 = 2,653.06 → กำไรขั้นต้น 1,346.94 บาท เหลือสต๊อก 48 กก. มูลค่าต้นทุน 2,546.94 บาท' },
];

// ── 3. When it does not go to plan ───────────────────────────────────────────

export interface Issue { title: string; roles: FishRole[]; situation: string; todo: string[]; after: string }

export const issues: Issue[] = [
  { title: 'น้ำหนักรับจริงต่างจากที่ประมูลมาก', roles: ['purchase'],
    situation: 'ประมูล 100 กก. แต่ชั่งได้ 85 กก. ระบบเตือนเพราะต่างเกิน 10%',
    todo: ['ชั่งซ้ำก่อน ถ้าถูกต้องให้ยืนยันได้ตามปกติ'],
    after: 'ต้นทุน/กก. สูงขึ้นเป็น 5,200 ÷ 85 = 61.18 บาท จึงควรตรวจราคาขายให้เหมาะ' },
  { title: 'มีปลาเสียหรือชั่งซ้ำแล้วยอดไม่ตรง', roles: ['admin'],
    situation: 'ปลาในล็อตเสีย 2.5 กก. หลังรับเข้า Pool แล้ว',
    todo: [`แจ้งผู้ดูแลระบบ → เปิดล็อต → ${b(F.lots.actAdjust)} → กรอก -2.5 พร้อมเหตุผล`],
    after: 'ยอดลดลง 2.5 กก. และมีบันทึกในความเคลื่อนไหวของล็อต ต้นทุน/กก. เดิมไม่เปลี่ยน' },
  { title: 'ต้องการปลามากกว่าที่เหลือ', roles: ['ho_sales', 'purchase'],
    situation: 'ล็อตพร้อมจัดสรร 48 กก. แต่ต้องการ Allocate 60 กก.',
    todo: ['Allocate 48 กก. จากล็อตนี้ และอีก 12 กก. จากล็อตอื่น โดยอ้างอิงความต้องการเดียวกัน'],
    after: `ระบบไม่ยอมให้เกินยอดพร้อมจัดสรร ความต้องการจะเป็น "${F.demandStatus.FULFILLED}" เมื่อจัดสรรครบ` },
  { title: 'ฝ่ายขายไม่ต้องการสิทธิที่ได้รับ', roles: ['sales'],
    situation: 'ได้รับสิทธิ 30 กก. แต่ลูกค้ายกเลิกก่อนกดยืนยัน',
    todo: [`เมนู ${b(F.allocations.title)} → ${b(F.allocations.actReject)} → ระบุเหตุผล`,
           `ถ้ายืนยันไปแล้วและยังไม่ได้ลงใบสั่งขาย กด ${b(F.allocations.actRelease)} ในแถวของสิทธินั้นได้เอง`],
    after: '30 กก. กลับเป็นยอดพร้อมจัดสรรทันที และแจ้งผู้ Allocate' },
  { title: 'ราคาเปลี่ยนก่อนยืนยันใบสั่งขาย', roles: ['sales', 'executive'],
    situation: 'ใบสั่งขายร่างไว้ที่ 80 บาท แล้วผู้บริหารกำหนดราคาใหม่เป็น 85 บาท',
    todo: ['ระบบแสดงราคาปัจจุบันในใบร่าง แจ้งลูกค้าก่อนกดยืนยัน'],
    after: `ยืนยันแล้วใช้ราคาใหม่ 50 × 85 = 4,250 บาท ใบที่ยืนยันไปก่อนหน้าไม่เปลี่ยน` },
  { title: 'ลูกค้ายกเลิกใบสั่งขาย', roles: ['sales'],
    situation: 'ยืนยันใบสั่งขาย 50 กก. แล้ว แต่ฝ่ายผลิตยังไม่เบิกปลา',
    todo: [`เปิดใบสั่งขาย → ${b(F.orders.actCancel)} → ระบุเหตุผล`],
    after: `ใบสั่งผลิตถูกยกเลิก ปลา 50 กก. ยังเป็นสิทธิของคุณ นำไปออกใบสั่งขายใบใหม่ได้เลย ถ้าไม่ขายแล้วกด ${b(F.allocations.actReleaseAll)} ที่เมนู${F.allocations.title} หากเบิกปลาแล้วจะยกเลิกไม่ได้` },
  { title: 'ลูกค้าเอาไม่ครบตามที่จองไว้', roles: ['sales'],
    situation: 'จองไว้ 50 กก. แต่ลูกค้าสั่งรอบนี้ 30 กก.',
    todo: [`${b(F.orders.addLine)} → แก้จำนวนเป็น 30 → ${b(F.orders.addSelected(1))}`],
    after: 'อีก 20 กก. กลับเข้า Pool ทันทีให้คนอื่นขายได้ สิทธิของคุณเหลือ 30 กก. เท่าที่ขายจริง ถ้ายังอยากเก็บไว้ขายรอบหน้า อย่าลดจำนวนในใบสั่งขาย ให้เปิดใบใหม่ทีหลังแทน' },
  { title: 'อยากลดจำนวนที่จองไว้ โดยยังไม่ออกใบสั่งขาย', roles: ['sales'],
    situation: 'จองไว้ 50 กก. แต่ลูกค้าขอลดเหลือ 30 กก.',
    todo: [`เมนู${F.allocations.title} → ${b(F.allocations.actEditQty)} → ใส่ 30 → ${b(th.common.save)}`],
    after: `20 กก. กลับเข้า Pool ทันที ถ้าไม่เอาทั้งหมดแล้วให้กด ${b(F.allocations.actReleaseAll)} แทน` },
  { title: 'ฝ่ายผลิตเบิกปลาไม่ครบ', roles: ['production'],
    situation: 'จองไว้ 50 กก. แต่เบิกใช้จริง 45 กก. ก็พอ',
    todo: ['เบิก 45 บันทึกผลผลิต แล้วปิดใบสั่งผลิตได้เลย'],
    after: '5 กก. คืนเป็นยอดพร้อมจัดสรร (48 + 5 = 53 กก.) ยอดขายยังเป็น 4,000 บาทตามใบสั่งขาย ต้นทุนคิดจากที่เบิกจริง 45 × 53.0612 = 2,387.75 กำไร 1,612.25 บาท' },
  { title: 'กดยืนยันใบสั่งขายไม่ได้', roles: ['sales'],
    situation: 'ใบสั่งขาย 50 กก. ระบุแล่ฟิเล่ไว้ 30 กก. ปุ่มยืนยันเป็นสีเทาและขึ้นว่ายังขาด 20 กก.',
    todo: [`เปิดใบ → ${b(F.orders.splitTitle)} → ${b(F.orders.splitAdd)} หรือแก้ กก. ให้รวมเท่ากับที่สั่งพอดี → ${b(F.orders.splitSave)}`,
           'ส่วนที่ไม่แปรรูปให้เลือก "ทั้งตัว (ไม่แปรรูป)" ถ้ายังไม่มีรูปแบบที่ต้องการ ให้ผู้ดูแลระบบเพิ่มที่เมนูรูปแบบการแปรรูป'],
    after: `เมื่อรวมครบ 50 กก. และบันทึกแล้ว ${b(F.orders.actConfirm)} ได้ ระหว่างเป็นร่างบันทึกไว้ไม่ครบก่อนได้` },
  { title: 'จุดส่งไปอยู่ท้ายลำดับเส้นทาง', roles: ['logistics', 'admin'],
    situation: `กด ${F.deliveries.routeAuto} แล้วร้านหนึ่งขึ้นว่า "${F.deliveries.routeNoPoint}" และอยู่ลำดับสุดท้าย`,
    todo: [`ผู้ดูแลระบบเปิดเมนู ${b(F.customers)} → แก้ไขลูกค้า → คลิกบนแผนที่เพื่อปักหมุดร้าน หรือพิมพ์ละติจูด/ลองจิจูด`, `กลับมากด ${b(F.deliveries.routeAuto)} อีกครั้ง`],
    after: 'ร้านถูกเรียงตามระยะทางเหมือนจุดอื่น ถ้าขึ้นว่ายังไม่ได้กำหนดต้นทางหลัก ให้ผู้ดูแลระบบเพิ่มที่เมนูต้นทางจัดส่งก่อน' },
  { title: 'ใบจัดส่งไม่ขึ้นในเส้นทางของวันที่ต้องส่ง', roles: ['logistics'],
    situation: 'วางแผนส่งแล้ว แต่เลือกวันที่ต้องส่งในส่วนเส้นทางจัดส่งแล้วไม่เจอใบนั้น',
    todo: [`ตรวจ "${F.deliveries.plannedDate}" ของใบจัดส่ง → ${b(F.deliveries.actEditPlan)} → แก้ให้ตรงวันที่จะส่งจริง`],
    after: `ใบขึ้นในเส้นทางของวันนั้น เส้นทางจัดเฉพาะใบที่ยังเป็น "${F.deliveryStatus.PLANNED}" ใบที่ออกจากคลังแล้วไม่ถูกจัดลำดับใหม่` },
  { title: 'จัดเส้นทางแล้วขึ้นว่าติดต่อ Google ไม่ได้', roles: ['logistics'],
    situation: F.deliveries.routeFellBack,
    todo: ['ใช้ลำดับที่ได้ไปก่อนได้เลย หรือรอสักครู่แล้วกดจัดเส้นทางใหม่'],
    after: 'ลำดับคิดจากระยะเส้นตรงแทนระยะขับรถตามถนน ซึ่งมักใกล้เคียงกันในเขตเมือง ถ้าเป็นทุกครั้งแจ้งผู้ดูแลระบบให้ตรวจการตั้งค่า Google Maps' },
  { title: 'ไปส่งแล้วลูกค้าไม่อยู่', roles: ['logistics'],
    situation: 'รถออกแล้วแต่ร้านปิด ส่งไม่ได้',
    todo: [`เปิดใบจัดส่ง → ${b(F.deliveries.actFail)} → ระบุเหตุผล`, `กลับไปที่ ${b(F.deliveries.queue)} แล้ววางแผนส่งใหม่`],
    after: `ใบเดิมเป็น "${F.deliveryStatus.FAILED}" ใบสั่งขายกลับเป็น "${F.soStatus.READY_TO_SHIP}" และได้เลข DL ใหม่ ฝ่ายขายได้รับแจ้ง` },
];

// ── 4. Work by role ──────────────────────────────────────────────────────────

export interface RoleGuide { duty: string; daily: string[]; cannot: string }

export const roleGuides: Record<FishRole, RoleGuide> = {
  purchase: { duty: 'นำปลาเข้าระบบและดูแลต้นทุน',
    daily: [`บันทึกล็อตหลังประมูลทุกครั้งที่เมนู ${b(F.lots.title)}`, `${b(F.lots.actReceive)} เมื่อชั่งน้ำหนักจริงแล้ว`,
            `ดูยอดคงเหลือและอายุของปลาที่ ${b(F.pool.title)} คลิกล็อตเพื่อดูแดชบอร์ดของล็อต`,
            `${b(F.pricing.actRequest)} สำหรับล็อตที่ยังไม่มีราคา`, `Allocate ปลาให้ฝ่ายขายได้ ถ้าผู้ดูแลระบบเปิดไว้ในเมนู ${b(F.settings)}`],
    cannot: 'อนุมัติราคา และแก้ล็อตที่รับเข้า Pool แล้ว (ผู้ดูแลระบบทำได้)' },
  ho_sales: { duty: 'อนุมัติราคา จัดสรรปลา และติดตามงานทั้งสาย',
    daily: [`ตรวจแท็บ ${b(F.pricing.tabPending)} แล้วอนุมัติหรือปฏิเสธ`, `ดู ${b(F.demands.title)} ที่ยังขาด แล้ว ${b(F.demands.actAllocate)}`,
            `ดูแล ${b(F.rules.title)}`, `ดูล็อตที่ค้างนานหรือถูกกันไว้มากที่แดชบอร์ดล็อตใน ${b(F.pool.title)}`,
            `ติดตามงานค้างและของส่งล่าช้าที่ ${b(F.dashboard.title)}`],
    cannot: 'กำหนดราคาโดยตรงโดยไม่มีคำขอ และทำงานแทนฝ่ายผลิตหรือขนส่ง' },
  sales: { duty: 'รับความต้องการลูกค้า ยืนยันสิทธิ และออกใบสั่งขาย',
    daily: [`ดูราคาและปลาที่ขายได้ที่ ${b(F.sellable.title)}`, `บันทึก ${b(F.demands.title)}`,
            `ยืนยันหรือปฏิเสธสิทธิที่เมนู ${b(F.allocations.title)}`, `ดูปลาที่จองไว้แต่ยังไม่ขายในตาราง "${F.orders.openTitle}" ตอนสร้างใบสั่งขาย`,
            `สร้าง ${b(F.orders.title)} ระบุ${F.orders.splitTitle}ให้ครบทุก กก. แล้วยืนยัน`, `ติดตามของที่เมนู ${b(F.deliveries.title)}`],
    cannot: 'เห็นต้นทุน แก้ราคาขาย หรือเห็นงานของพนักงานขายคนอื่น' },
  production: { duty: 'เบิกปลา ผลิต และปิดใบสั่งผลิต',
    daily: [`เปิด ${b(F.production.title)} ดูงานที่ยังไม่ปิด เรียงตามวันที่ต้องส่ง`, `ดู${F.orders.splitTitle}และ กก. ของแต่ละแบบในใบสั่งผลิต`,
            `${b(F.production.actIssue)} ตามล็อตที่ระบุ`,
            `${b(F.production.actOutput)} ให้ครบทุกรายการ`, `${b(F.production.actComplete)} เพื่อส่งต่อฝ่ายขนส่ง`],
    cannot: 'เห็นราคาและต้นทุน เปลี่ยนล็อตที่จองไว้ หรือแก้รูปแบบการแปรรูป (ฝ่ายขายแก้ได้ขณะใบสั่งขายยังเป็นร่าง)' },
  logistics: { duty: 'วางแผนส่ง อัปเดตสถานะ และยืนยันส่งมอบ',
    daily: [`ดู ${b(F.deliveries.queue)} แล้ว ${b(F.deliveries.actPlan)}`, `${b(F.deliveries.routeAuto)} ของแต่ละวันและสาย เพื่อได้ลำดับจุดส่งบนแผนที่`,
            `${b(F.deliveries.actPrint)} ก่อนออกรถ`,
            'อัปเดตสถานะจากมือถือระหว่างทาง', `${b(F.deliveries.actConfirm)} หรือ ${b(F.deliveries.actFail)} ทุกใบก่อนจบวัน`],
    cannot: 'เห็นราคาและต้นทุน หรือย้อนสถานะที่ส่งมอบแล้ว' },
  executive: { duty: 'ดูภาพรวมและตัดสินใจเรื่องราคา',
    daily: [`ดู ${b(F.dashboard.title)} ยอดขายนับเมื่อส่งมอบแล้ว ตามวันที่ส่งมอบ`, 'กดตัวเลขใน Pipeline เพื่อดูเอกสารที่อยู่เบื้องหลัง',
            `อนุมัติราคา หรือ ${b(F.pricing.actSetPrice)} ซึ่งมีผลทันที ใส่เหตุผลหรือเว้นว่างก็ได้`],
    cannot: 'ทำรายการปฏิบัติงาน เช่น รับปลา เบิกปลา หรือจัดส่ง' },
  admin: { duty: 'ตั้งค่าระบบ ข้อมูลหลัก และแก้รายการที่ผิด',
    daily: [`เพิ่ม ${b(F.species)} และ ${b(F.customers)} ก่อนเริ่มใช้งาน ปักหมุดร้านลูกค้าบนแผนที่เพื่อใช้จัดเส้นทาง`,
            `ดูแล ${b(F.processingMethods)} ที่ฝ่ายขายเลือกในใบสั่งขาย (แก้ชื่อหรือปิดใช้ได้ รูปแบบที่มีใบใช้อยู่ลบไม่ได้)`,
            `กำหนด ${b(F.depots)} และตั้งต้นทางหลักหนึ่งแห่ง ระบบจัดเส้นทางเริ่มจากจุดนี้`,
            `กำหนดอายุสิทธิการจองและผู้ Allocate ที่เมนู ${b(F.settings)}`,
            `${b(F.lots.actAdjust)} และ ${b(F.allocations.actCancel)} เมื่อจำเป็น`, 'ตรวจ **Audit Log** ว่าใครเปลี่ยนอะไรเมื่อไร',
            `กำหนดบทบาทผู้ใช้ในโมดูลนี้ที่ ${b(th.moduleAdmin.accessTitle)} (ฝั่ง Smart Inventory)`],
    cannot: 'บันทึกความต้องการ หรือยืนยันหรือปฏิเสธสิทธิแทนฝ่ายขาย' },
};

// ── 5. Statuses and messages ─────────────────────────────────────────────────

export const statusGroups: { title: string; rows: [string, string][] }[] = [
  { title: F.lots.title, rows: [
    [F.lotStatus.AUCTIONED, 'บันทึกแล้ว รอชั่งรับเข้า'], [F.lotStatus.IN_POOL, 'รับเข้าแล้ว นับเป็นสต๊อก'], [F.lotStatus.CANCELLED, 'ยกเลิกก่อนรับเข้า'],
    [F.lots.depleted, 'ป้ายหน้ายอดคงเหลือ: ปลาในล็อตถูกเบิกหรือปรับลดจนหมดแล้ว']] },
  { title: F.allocations.title, rows: [
    [F.allocStatus.ALLOCATED, 'กันปลาไว้แล้ว รอฝ่ายขายยืนยัน'], [F.allocStatus.CONFIRMED, 'ใช้ออกใบสั่งขายได้'],
    [F.allocStatus.CONSUMED, 'ปิดใบสั่งผลิตแล้ว'], [F.allocStatus.CANCELLED, 'ถูกปฏิเสธหรือยกเลิก ปลาคืนแล้ว'], [F.allocStatus.EXPIRED, 'ไม่ยืนยันภายในเวลา ปลาคืนแล้ว']] },
  { title: F.orders.title, rows: [
    [F.soStatus.DRAFT, 'แก้ไขได้ ยืนยันได้เมื่อรูปแบบการแปรรูปครบทุก กก.'], [F.soStatus.CONFIRMED, 'มีใบสั่งผลิตแล้ว รอเบิกปลา'], [F.soStatus.IN_PRODUCTION, 'เริ่มเบิกปลาแล้ว ยกเลิกไม่ได้'],
    [F.soStatus.READY_TO_SHIP, 'ผลิตเสร็จ รอวางแผนส่ง'], [F.soStatus.IN_DELIVERY, 'รถออกแล้ว'], [F.soStatus.DELIVERED, 'จบงาน นับเป็นยอดขาย']] },
  { title: F.deliveries.title, rows: [
    [F.deliveryStatus.PLANNED, 'แก้แผนได้ และจัดลำดับเส้นทางได้'], [F.deliveryStatus.DISPATCHED, 'ออกจากคลังแล้ว'], [F.deliveryStatus.IN_TRANSIT, 'กำลังเดินทาง ยืนยันส่งมอบได้'],
    [F.deliveryStatus.DELIVERED, 'ส่งมอบแล้ว'], [F.deliveryStatus.FAILED, 'ส่งไม่สำเร็จ วางแผนใหม่ได้']] },
];

export const errorFixes: Record<ErrorCode, string> = {
  E_FORBIDDEN:              'บทบาทของคุณทำรายการนี้ไม่ได้ ติดต่อผู้ดูแลระบบ',
  E_NOT_FOUND:              'รายการไม่มีอยู่หรืออยู่นอกสิทธิ์ของคุณ รีเฟรชหน้าแล้วลองใหม่',
  E_INVALID_STATE:          'มีคนเปลี่ยนสถานะไปแล้วหรือยังทำขั้นก่อนหน้าไม่ครบ รีเฟรชแล้วตรวจสถานะ',
  E_QTY_INVALID:            'ใส่จำนวนมากกว่า 0 และไม่เกินยอดที่เหลือของรายการ ถ้าขึ้นตอนยืนยันใบสั่งขาย ให้แก้รูปแบบการแปรรูปให้รวมเท่ากับที่สั่งพอดี',
  E_INSUFFICIENT_STOCK:     'ลดจำนวนหรือเลือกล็อตอื่น อาจมีคนจองไปก่อน',
  E_NO_APPROVED_PRICE:      'ให้จัดซื้อขอราคาและ HO Sales อนุมัติก่อน',
  E_NOT_OWNER:              'รายการนี้เป็นของพนักงานขายคนอื่น',
  E_EXPIRED:                'สิทธิหมดเวลา ขอ Allocate ใหม่',
  E_ALREADY_PROCESSED:      'รายการนี้ทำเสร็จไปแล้ว ไม่ต้องทำซ้ำ',
  E_DUPLICATE_OPEN_REQUEST: 'รอผลคำขอเดิมก่อน หนึ่งล็อตมีคำขอค้างได้ครั้งละหนึ่งรายการ',
  E_CUSTOMER_REQUIRED:      'เลือกลูกค้าก่อนจองปลา ใบสั่งขายจะดึงสิทธิการจองตามลูกค้ารายนั้น',
  E_FLOW_VERSION:           'บริษัทยังใช้ flow เดิมอยู่ ผู้ดูแลระบบเป็นผู้สลับ flow ในหน้าตั้งค่าระบบ',
  E_NOT_WEIGHED:            'ชั่งน้ำหนักปลาทุกตัวในรายการให้ครบก่อนเบิก',
  E_INVALID_DATE:           'เลือกวันที่ส่งตั้งแต่วันนี้เป็นต้นไป',
  E_DUPLICATE:              'ใช้รหัสอื่น หรือค้นหารายการเดิมแล้วแก้ไขแทนการเพิ่มใหม่',
  E_IMPORT_INVALID:         'เปิดไฟล์ แก้แถวที่หน้าตัวอย่างแสดงว่าผิด แล้วนำเข้าใหม่ ระบบบันทึกเมื่อทุกแถวถูกต้องเท่านั้น',
  E_SALE_PRICE_INVALID:     'ตอนจอง ใส่ราคาขาย/กก. ไม่ต่ำกว่าราคาฝ่ายจัดซื้อที่แสดงไว้ ในใบสั่งขาย กด "กำหนดราคาขาย" ของรายการ แล้วใส่ราคาไม่ต่ำกว่าราคาตอนจอง',
};
