// ── Thai UI strings ──────────────────────────────────────────────────────────
//
// SRS section 2: all user-facing text lives here. Code comments stay English.
// Scope so far: the module platform, Fish MRP P1 foundation, P2 lots/pool and
// P3 pricing.
// Later phases add their own sections.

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

    // P2 — Module 1.0 lots (FR-1.1–1.5)
    lots: {
      title:          'ล็อตปลาประมูล',
      subtitle:       'บันทึกผลประมูล ต้นทุนแยกตามล็อต และการรับปลาเข้า Pool',
      newLot:         'บันทึกล็อตใหม่',
      editLot:        'แก้ไขล็อต',
      lotNo:          'เลขที่ล็อต',
      auctionDate:    'วันที่ประมูล',
      species:        'ชนิดปลา',
      source:         'แหล่งประมูล / ผู้ขาย',
      auctionedQty:   'น้ำหนักประมูล (กก.)',
      unitPrice:      'ราคา/กก. (บาท)',
      otherCost:      'ค่าใช้จ่ายอื่น (บาท)',
      totalCost:      'ต้นทุนรวม (บาท)',
      receivedQty:    'น้ำหนักรับจริง (กก.)',
      receivedAt:     'วันที่รับเข้า Pool',
      costPerKg:      'ต้นทุน/กก. (บาท)',
      balance:        'คงเหลือ (กก.)',
      status:         'สถานะ',
      note:           'หมายเหตุ',
      cancelReason:   'เหตุผลที่ยกเลิก',
      createdAt:      'บันทึกเมื่อ',
      allSpecies:     'ทุกชนิดปลา',
      allStatus:      'ทุกสถานะ',
      dateFrom:       'ตั้งแต่วันที่',
      dateTo:         'ถึงวันที่',
      searchHint:     'ค้นหาเลขที่ล็อตหรือแหล่งประมูล',
      exportCsv:      'ส่งออก CSV',
      empty:          'ยังไม่มีล็อต — กดบันทึกล็อตใหม่เพื่อเริ่มต้น',
      notFound:       'ไม่พบล็อตนี้ หรือคุณไม่มีสิทธิ์ดู',
      back:           'กลับไปรายการล็อต',
      totalPreview:   'ต้นทุนรวมโดยประมาณ',
      noSpecies:      'ยังไม่มีชนิดปลาที่ใช้งาน ให้ผู้ดูแลระบบเพิ่มที่เมนูชนิดปลาก่อน',
      requiredFields: 'กรอกวันที่ประมูล ชนิดปลา น้ำหนัก และราคาให้ครบ',
      qtyPositive:    'น้ำหนักต้องมากกว่า 0',
      priceNonNeg:    'ราคาและค่าใช้จ่ายต้องไม่ติดลบ',
      editAfterPool:  'ล็อตนี้รับเข้า Pool แล้ว การแก้ไขจะคำนวณต้นทุน/กก. ใหม่และบันทึกใน Audit log',
      saved:          'บันทึกแล้ว',

      // Actions
      actReceive:     'รับเข้า Pool',
      actCancel:      'ยกเลิกล็อต',
      actEdit:        'แก้ไข',
      actAdjust:      'ปรับยอด Pool',

      receiveTitle:   'รับปลาเข้า Pool',
      receiveBody:    'ระบุน้ำหนักที่รับจริง ระบบจะคำนวณต้นทุน/กก. และเพิ่มปลาเข้า Pool ทำซ้ำไม่ได้',
      receiveWarn:    'น้ำหนักรับจริงต่างจากน้ำหนักประมูลเกิน 10% กรุณาตรวจสอบก่อนยืนยัน',
      costPreview:    'ต้นทุน/กก. ที่จะบันทึก',

      cancelTitle:    'ยกเลิกล็อต',
      cancelBody:     'ยกเลิกได้เฉพาะล็อตที่ยังไม่รับเข้า Pool และย้อนกลับไม่ได้',
      reasonRequired: 'กรุณาระบุเหตุผล',

      adjustTitle:    'ปรับยอด Pool',
      adjustBody:     'ใช้แก้ยอดของล็อตที่อยู่ใน Pool แล้ว (เช่น ชั่งซ้ำ ปลาเสีย) ระบุค่าบวกเพื่อเพิ่ม ค่าลบเพื่อลด ยอดคงเหลือติดลบไม่ได้',
      adjustQty:      'ปรับ (กก.) เช่น -2.5 หรือ 1',
      adjustReason:   'เหตุผลการปรับยอด',
      adjustNonZero:  'จำนวนที่ปรับต้องไม่เป็น 0',

      ledgerTitle:    'ความเคลื่อนไหวใน Pool',
      ledgerEmpty:    'ยังไม่มีความเคลื่อนไหว',
      ledgerAt:       'วันเวลา',
      ledgerMovement: 'ประเภท',
      ledgerQty:      'จำนวน (กก.)',
      ledgerNote:     'หมายเหตุ',
      cardAuction:    'ข้อมูลการประมูล',
      cardCost:       'ต้นทุน',
      cardPool:       'ยอดใน Pool',
      pageOf:         (page: number, pages: number) => `หน้า ${page} จาก ${pages}`,
      rows:           (n: number) => `${n} รายการ`,
    },

    // P2 — D2 pool balance (FR-3.4 basis, FR-7.1 basis)
    pool: {
      title:       'Pool ปลากลาง',
      subtitle:    'ยอดปลาคงเหลือทุกล็อตที่รับเข้าแล้ว (ไม่แสดงต้นทุน)',
      bySpecies:   'สรุปตามชนิดปลา',
      byLot:       'รายล็อต',
      lots:        'ล็อต',
      ageDays:     'อายุใน Pool (วัน)',
      empty:       'ยังไม่มีปลาใน Pool',
      heldNote:    'ยอด "กันไว้" จะเริ่มมีค่าเมื่อเปิดใช้สิทธิการจอง (เฟส P4)',
      total:       'รวม',
      unitKg:      'กก.',
    },

    // P3 — Module 2.0 pricing (FR-2.1–2.6)
    pricing: {
      title:           'ราคาขาย',
      subtitle:        'คำขอราคา การอนุมัติ และราคาขายปัจจุบันของแต่ละล็อต',
      tabPending:      'รออนุมัติ',
      tabLots:         'ราคาต่อล็อต',
      tabHistory:      'ประวัติทั้งหมด',
      rulesLink:       'หลักเกณฑ์ราคา',
      emptyPending:    'ไม่มีคำขอที่รออนุมัติ',
      emptyLots:       'ยังไม่มีล็อตใน Pool',
      emptyHistory:    'ยังไม่มีประวัติราคา',
      lot:             'ล็อต',
      species:         'ชนิดปลา',
      costSnapshot:    'ต้นทุน/กก. ขณะขอ',
      suggested:       'ราคาแนะนำ/กก.',
      rule:            'หลักเกณฑ์',
      noRule:          'ไม่มีหลักเกณฑ์ที่ตรง',
      requestedAt:     'ขอเมื่อ',
      currentPrice:    'ราคาปัจจุบัน/กก.',
      noPrice:         'ยังไม่มีราคา',
      available:       'พร้อมจัดสรร (กก.)',
      status:          'สถานะ',
      source:          'ที่มา',
      sourceRequest:   'คำขอ',
      sourceDirect:    'กำหนดโดยตรง',
      price:           'ราคา/กก. (บาท)',
      decidedAt:       'ตัดสินเมื่อ',
      note:            'หมายเหตุ/เหตุผล',
      margin:          'ส่วนต่างจากต้นทุน',
      pendingBadge:    'มีคำขอรออนุมัติ',

      actRequest:      'ขอราคา',
      actApprove:      'อนุมัติ',
      actReject:       'ปฏิเสธ',
      actSetPrice:     'กำหนดราคา',
      actHistory:      'ประวัติ',

      requestTitle:    'ส่งคำขอราคา',
      requestBody:     'ระบบจะดึงต้นทุน/กก. ของล็อตและคำนวณราคาแนะนำจากหลักเกณฑ์ที่ใช้งานอยู่ แล้วแจ้ง HO Sales และผู้บริหาร',
      approveTitle:    'อนุมัติราคา',
      approveNote:     'หมายเหตุ (ไม่บังคับ)',
      rejectTitle:     'ปฏิเสธคำขอราคา',
      rejectReason:    'เหตุผลที่ปฏิเสธ',
      setTitle:        'กำหนดราคาขายโดยตรง',
      setBody:         'ราคามีผลทันที คำขอที่รออนุมัติและราคาเดิมของล็อตนี้จะถูกแทนที่ และแจ้งฝ่ายจัดซื้อกับ HO Sales',
      setReason:       'เหตุผล',
      priceNonNeg:     'ราคาต้องไม่ติดลบ',
      priceRequired:   'กรุณาระบุราคา',
      historyTitle:    'ประวัติราคา',
    },

    // P3 — FR-2.2 price rules
    rules: {
      title:       'หลักเกณฑ์ราคา',
      subtitle:    'ใช้คำนวณราคาแนะนำเมื่อมีคำขอราคา หลักเกณฑ์ของชนิดปลาใช้ก่อนหลักเกณฑ์ทุกชนิด',
      newRule:     'เพิ่มหลักเกณฑ์',
      editRule:    'แก้ไขหลักเกณฑ์',
      name:        'ชื่อหลักเกณฑ์',
      species:     'ชนิดปลา',
      allSpecies:  'ทุกชนิดปลา',
      method:      'วิธีคำนวณ',
      value:       'ค่า',
      valuePct:    'เปอร์เซ็นต์ที่บวกเพิ่ม',
      valueKg:     'บาทที่บวกเพิ่มต่อกก.',
      validFrom:   'ใช้ได้ตั้งแต่',
      validTo:     'ถึง (ว่าง = ไม่มีกำหนด)',
      active:      'ใช้งาน',
      inactive:    'ปิดใช้งาน',
      example:     (cost: string, price: string) => `ตัวอย่าง: ต้นทุน ${cost} → ราคาแนะนำ ${price}`,
      empty:       'ยังไม่มีหลักเกณฑ์ราคา',
      readOnly:    'คุณดูหลักเกณฑ์ได้อย่างเดียว การแก้ไขทำได้โดย HO Sales ผู้บริหาร หรือผู้ดูแลระบบ',
      required:    'กรอกชื่อ ค่า และวันที่เริ่มใช้ให้ครบ',
      valueNonNeg: 'ค่าต้องไม่ติดลบ',
      datesOrder:  'วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่ม',
      deleteTitle: 'ลบหลักเกณฑ์',
      deleteBody:  'คำขอราคาเดิมที่อ้างอิงหลักเกณฑ์นี้จะยังอยู่ แต่จะไม่แสดงชื่อหลักเกณฑ์ หากต้องการเก็บไว้ให้ปิดใช้งานแทน',
      delete:      'ลบ',
      saveFailed:  'บันทึกไม่สำเร็จ ตรวจสอบสิทธิ์และข้อมูลอีกครั้ง',
      noEnd:       'ไม่มีกำหนด',
    },

    // P3 — FR-2.4 sellable lots (sales view, no cost)
    sellable: {
      title:     'ล็อตที่ขายได้',
      subtitle:  'ล็อตที่มีราคาอนุมัติแล้วและยังมีปลาพร้อมจัดสรร อัปเดตทันทีเมื่อราคาเปลี่ยน',
      empty:     'ยังไม่มีล็อตที่ขายได้',
      price:     'ราคาขาย/กก. (บาท)',
      approvedAt:'ราคามีผลเมื่อ',
      updatedAt: (t: string) => `อัปเดตล่าสุด ${t}`,
    },
  },
} as const;

export type Th = typeof th;
