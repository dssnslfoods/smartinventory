// ── Thai UI strings ──────────────────────────────────────────────────────────
//
// SRS section 2: all user-facing text lives here. Code comments stay English.
// Scope so far: the module platform and Fish MRP P1 foundation. Later phases
// add their own sections.

export const th = {
  common: {
    loading:       'กำลังโหลด…',
    save:          'บันทึก',
    cancel:        'ยกเลิก',
    confirm:       'ยืนยัน',
    close:         'ปิด',
    search:        'ค้นหา',
    noData:        'ไม่มีข้อมูล',
    enableAll:     'เปิดทั้งหมด',
    disableAll:    'ปิดทั้งหมด',
    on:            'เปิด',
    off:           'ปิด',
    notSet:        'ยังไม่กำหนด',
    none:          'ไม่มี',
  },

  modules: {
    chooseTitle:    'เลือกโมดูลที่ต้องการใช้งาน',
    chooseSubtitle: 'คุณมีสิทธิ์เข้าถึงโมดูลด้านล่างนี้',
    open:           'เข้าใช้งาน',
    switch:         'สลับโมดูล',
    lastUsed:       'ใช้ล่าสุด',
    yourRole:       'บทบาทของคุณ',
    // Shown when the two-tier grant lets the user in but no module role is set.
    noModuleRole:   'คุณยังไม่ได้รับบทบาทในโมดูลนี้ ติดต่อผู้ดูแลระบบ',
    noAccessTitle:  'ยังไม่มีโมดูลที่เข้าใช้งานได้',
    noAccessBody:   'บัญชีของคุณยังไม่ได้รับสิทธิ์เข้าถึงโมดูลใด ติดต่อผู้ดูแลระบบเพื่อขอสิทธิ์',
    deniedTitle:    'ไม่มีสิทธิ์เข้าถึงโมดูลนี้',
    deniedBody:     'ติดต่อผู้ดูแลระบบหากคุณควรเข้าถึงโมดูลนี้ได้',
  },

  moduleAdmin: {
    // super_admin: company × module
    companyTitle:     'สิทธิ์โมดูลต่อบริษัท',
    companySubtitle:  'เลือกบริษัท แล้วเปิด/ปิดโมดูลที่บริษัทนั้นใช้ได้',
    pickCompany:      'เลือกบริษัททางซ้ายเพื่อจัดการโมดูล',
    grantedCount:     'เปิดใช้งาน',

    // admin: role × module and user × module role
    accessTitle:      'สิทธิ์เข้าถึงโมดูล',
    accessSubtitle:   'กำหนดว่าแต่ละบทบาทเข้าโมดูลไหนได้ และผู้ใช้แต่ละคนมีบทบาทอะไรในโมดูล',
    byRole:           'ตามบทบาทในระบบ',
    byUser:           'บทบาทในโมดูลของผู้ใช้',
    moduleRole:       'บทบาทในโมดูล',
    notGrantedToCompany: 'บริษัทของคุณยังไม่ได้รับสิทธิ์โมดูลนี้ ติดต่อ Super Admin',
    roleNeedsModuleRole: 'เปิดสิทธิ์บทบาทแล้ว แต่ผู้ใช้ยังต้องได้รับบทบาทในโมดูลด้วย',
    saved:            'บันทึกแล้ว',
  },

  fish: {
    moduleName: 'SmartFishFlow',

    // SRS 1.4 — app_role
    roles: {
      admin:      'ผู้ดูแลระบบ',
      purchase:   'ฝ่ายจัดซื้อ',
      ho_sales:   'HO Sales',
      sales:      'ฝ่ายขาย',
      production: 'ฝ่ายผลิต',
      logistics:  'ฝ่ายขนส่ง',
      executive:  'ผู้บริหาร',
    },

    // SRS 4.2 — status enums
    lotStatus: {
      AUCTIONED: 'ประมูลได้',
      IN_POOL:   'อยู่ใน Pool',
      CANCELLED: 'ยกเลิก',
    },
    allocStatus: {
      ALLOCATED: 'รอยืนยันสิทธิ',
      CONFIRMED: 'ยืนยันแล้ว',
      CONSUMED:  'ใช้แล้ว',
      CANCELLED: 'ยกเลิก',
      EXPIRED:   'หมดอายุ',
    },
    priceReqStatus: {
      PENDING:    'รออนุมัติ',
      APPROVED:   'อนุมัติแล้ว',
      REJECTED:   'ปฏิเสธ',
      SUPERSEDED: 'ถูกแทนที่',
    },
    demandStatus: {
      OPEN:      'รอจัดสรร',
      FULFILLED: 'จัดสรรครบ',
      CANCELLED: 'ยกเลิก',
    },
    soStatus: {
      DRAFT:         'ร่าง',
      CONFIRMED:     'ยืนยันแล้ว',
      IN_PRODUCTION: 'กำลังผลิต',
      READY_TO_SHIP: 'รอจัดส่ง',
      IN_DELIVERY:   'กำลังขนส่ง',
      DELIVERED:     'ส่งมอบแล้ว',
      CANCELLED:     'ยกเลิก',
    },
    prodStatus: {
      PLANNED:     'รอผลิต',
      IN_PROGRESS: 'กำลังผลิต',
      COMPLETED:   'ผลิตเสร็จ',
      CANCELLED:   'ยกเลิก',
    },
    deliveryStatus: {
      PLANNED:    'วางแผนแล้ว',
      DISPATCHED: 'ออกจากคลัง',
      IN_TRANSIT: 'กำลังเดินทาง',
      DELIVERED:  'ส่งมอบแล้ว',
      FAILED:     'ส่งไม่สำเร็จ',
    },
    poolMovement: {
      RECEIVE: 'รับเข้า',
      CONSUME: 'เบิกออก',
      ADJUST:  'ปรับปรุง',
    },
    priceMethod: {
      markup_pct:    'บวกเพิ่มเป็นเปอร์เซ็นต์',
      margin_per_kg: 'บวกเพิ่มต่อกิโลกรัม',
    },

    // Master data (FR-0.3)
    species:  'ชนิดปลา',
    customers:'ลูกค้า',
    settings: 'ตั้งค่าระบบ',

    // Terms (SRS 1.3)
    terms: {
      lot:       'ล็อต',
      pool:      'Pool ปลากลาง',
      onHand:    'คงคลัง',
      held:      'กันไว้',
      available: 'พร้อมจัดสรร',
    },
  },
} as const;

export type Th = typeof th;
