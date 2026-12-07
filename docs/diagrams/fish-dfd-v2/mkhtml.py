import sys
D = sys.argv[1]
imgs = [
 ("00_context", "ภาพที่ 1 — Context Diagram", ["ลูกค้านำเข้าจากไฟล์ Excel ของ SAP (ไม่เชื่อม SAP ตรง)", "ฝ่ายผลิตเป็นผู้ชั่งน้ำหนักรายตัว และระบบคิดยอดเงินจริงหลังชั่ง", "ฝ่ายจัดซื้อเห็นยอดคงเหลือต่อกลุ่ม เพื่อตั้งราคารอบใหม่ (HO Sales/ผู้บริหารอนุมัติ)"]),
 ("01_level1", "ภาพที่ 2 — DFD Level 1", ["หน่วยนับเปลี่ยนจาก กก. ต่อ Lot เป็นปลารายตัวต่อกลุ่มน้ำหนัก (D2)", "ราคารอบใหม่แทนรอบเก่า (D3 เก็บประวัติ) การจองล็อกราคา/กก. ของรอบที่จอง", "ยอดเงินจริงเกิดที่ 5.0 เมื่อฝ่ายผลิตชั่ง: กก. × (ราคาจอง + ส่วนปรับตามสเปก)", "แผนส่ง (D9) แบ่งจำนวนตัวต่อวันที่และสถานที่ และ 6.0 หักยอดที่ส่งแล้ว"]),
 ("02_lifecycle", "ภาพที่ 3 — Lifecycle ปลารายตัว", ["ราคารอบใหม่ไม่กระทบตัวที่จองแล้ว", "ชั่งน้ำหนักหลังเปิด SO และออกใบสั่งผลิต ก่อนเบิกปลา", "ส่งมอบแล้วหักยอดในแผนส่ง จนครบทุกวันที่กำหนด"]),
 ("M1_auction", "ภาพที่ 4 — DFD โมดูล 1.0 รับปลาประมูลเข้า Pool", None),
 ("M2_pricing", "ภาพที่ 5 — DFD โมดูล 2.0 ตั้งราคาขาย", None),
 ("M3_booking", "ภาพที่ 6 — DFD โมดูล 3.0 จองปลา", None),
 ("M4_so", "ภาพที่ 7 — DFD โมดูล 4.0 ใบสั่งขาย → ใบสั่งผลิต", None),
 ("M5_production", "ภาพที่ 8 — DFD โมดูล 5.0 ชั่ง คิดราคา & ผลิต", None),
 ("M6_delivery", "ภาพที่ 9 — DFD โมดูล 6.0 ขนส่ง & Routing", ["6.4 พิมพ์ label จากรหัสต้นทาง (D12) ชื่อลูกค้า (D8) และวันที่ส่ง ขนาดสติกเกอร์ตาม master (D13)", "ไม่ระบุเวลาส่ง ลำดับและเวลาใช้ตามการจัดเส้นทางของฝ่ายขนส่ง", "6.5 ส่งมอบแล้วหักยอดในแผนส่ง (D9)"]),
 ("M7_dashboard", "ภาพที่ 10 — DFD โมดูล 7.0 Executive Dashboard", None),
]
ds = [("D1","Lot ประมูล & ต้นทุน","ฝ่ายจัดซื้อ","สูง (ต้นทุน)"),("D2","Pool ปลารายตัว (สต๊อก)","ฝ่ายจัดซื้อ","ปกติ"),
 ("D3","ราคาขายรายรอบ (บาท/กก.) + ประวัติ","ฝ่ายจัดซื้อ","ปกติ"),("D4","การจองปลา (รายตัว + ราคา/กก.)","ฝ่ายขาย","ปกติ"),
 ("D5","ใบสั่งขาย (SO) + สเปก + ยอดเงิน","ฝ่ายขาย","ปกติ"),("D6","ใบสั่งผลิต / น้ำหนัก / ผลผลิต","ฝ่ายผลิต","ปกติ"),
 ("D7","การขนส่ง / Tracking","ฝ่ายขนส่ง","ปกติ"),("D8","ลูกค้า (รหัส SAP, นำเข้า Excel) — ใหม่","admin","ปกติ"),
 ("D9","แผนส่ง (วันที่ × สถานที่ × จำนวนตัว) — ใหม่","ฝ่ายขาย","ปกติ"),("D10","Master สเปก Tier 1–3 & บรรจุ (+บาท/กก.) — ใหม่","admin","ปกติ"),
 ("D11","Master ชนิดปลา & กลุ่มน้ำหนัก — ใหม่","admin","ปกติ"),("D12","ต้นทาง (คลัง) + รหัสต้นทาง","admin","ปกติ"),
 ("D13","ตั้งค่า label (ขนาดสติกเกอร์) — ใหม่","admin","ปกติ")]
qs = ["<b>การอนุมัติราคา</b> — ใช่ ทุกรอบต้องให้ HO Sales/ผู้บริหารอนุมัติ",
 "<b>ราคาหลายรอบ</b> — รอบใหม่แทนรอบเก่า การจองที่ทำแล้วคงราคาเดิม และเก็บประวัติราคาทุกรอบ",
 "<b>การชั่ง</b> — ชั่งเมื่อ Sales ออกใบสั่งผลิต ฝ่ายผลิตชั่งรายตัวเพื่อคิดราคา แล้วเบิกปลาไปผลิต",
 "<b>กลุ่มน้ำหนัก</b> — เป็น master ต่อชนิดปลา (ช่วงน้ำหนักเดียวกัน)",
 "<b>ลูกค้า SAP</b> — นำเข้าด้วยไฟล์ Excel",
 "<b>ส่งหลายวัน/หลายที่</b> — แบ่งจำนวนตัวต่อวันที่และสถานที่ และหักยอดที่ส่งไปแล้ว",
 "<b>สเปกกับราคา</b> — คิดเป็น บาท/กก.",
 "<b>Tier 2 การแบ่งชิ้น</b> — เลือกจาก master",
 "<b>Label หน้ากล่อง</b> — ขนาดสติกเกอร์ตั้งใน master data โดย admin",
 "<b>เวลาส่ง</b> — ไม่ระบุเวลา ใช้วันที่ ลำดับและเวลาตามการจัด route ของฝ่ายขนส่ง"]
qs_open = ["ข้อมูล Fish MRP บน production เป็นข้อมูลทดสอบ — ไม่แปลง ล้างก่อนสลับเป็น v2",
 "ยืนยัน flow v2 คู่ขนาน ไม่แปลงข้อมูลเก่า และเลิก Allocate โดย HO Sales",
 "label ใช้รหัสต้นทาง ชื่อลูกค้า วันที่ส่ง ข้อมูลอื่นเพิ่มภายหลัง",
 "ส่วนปรับราคาตามสเปกคิดจากน้ำหนักปลาก่อนแล่ที่ฝ่ายผลิตชั่ง",
 "ทุกตัวเลือกสเปก (รวม Tier 3) ใส่หรือไม่ใส่ส่วนปรับราคาก็ได้"]
legend = [("#DDF0E2","#2F7D4A","solid","8px","Process"),("#E8ECEF","#5B6770","solid","0","บุคคล / หน่วยงานภายใน"),
 ("#EEF3FB","#3D6CB3","dashed","0","ระบบ / หน่วยงานภายนอก"),("#FFF6DC","#B08A2E","solid","0","Data store (D-code)")]
h = ["""<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><style>
@page { size: A4; margin: 16mm 15mm; }
body { font-family: 'Sarabun', sans-serif; font-size: 11pt; color: #1F2A30; line-height: 1.4; }
h1 { font-size: 22pt; margin: 0 0 4px; } h2 { font-size: 14pt; margin: 12px 0 6px; }
.sub { color: #586F7E; margin: 0 0 14px; }
table { border-collapse: collapse; width: 100%; font-size: 10.5pt; }
th, td { border: 1px solid #C9D3D8; padding: 2px 8px; text-align: left; } th { background: #0E2A3B; color: #fff; }
.fig { page-break-before: always; text-align: center; }
.fig img { max-width: 100%; max-height: 205mm; }
.fig.tall img { max-height: 240mm; }
.cap { font-style: italic; color: #586F7E; margin: 6px 0; }
.note { text-align: left; background: #F3F6F7; border-radius: 6px; padding: 6px 14px; font-size: 10.5pt; }
.note ul { margin: 4px 0; padding-left: 18px; }
.sw { display: inline-block; width: 26px; height: 14px; vertical-align: middle; border-width: 1.5px; margin-right: 8px; }
ol li { margin-bottom: 4px; }
</style></head><body>
<h1>SmartFishFlow — DFD ชุดปรับปรุง SRS</h1>
<p class="sub">v2.1 · 7 ธันวาคม 2026 · ประกอบ SRS v2 (docs/SRS_Fish_MRP_v2.md)</p>
<h2>สิ่งที่เปลี่ยนจาก requirement ใหม่</h2><ul>
<li>ประมูลปลาเข้ามาเป็นตัว แบ่งกลุ่มตามชนิดและช่วงน้ำหนัก</li>
<li>ตั้งราคาขายเป็นบาท/กก. ได้หลายรอบ เพื่อจูงใจให้ขายหมด Pool (จัดซื้อตั้ง, Sales จอง)</li>
<li>การจองระบุลูกค้า (รหัส SAP แบบ text clue, นำเข้าจาก Excel) จำนวนตัว และแผนส่งแบ่งจำนวนตัวต่อวันที่และสถานที่ (อย่างน้อย 1 วัน)</li>
<li>SO เลือกจากการจอง ระบุสเปกการแล่ 3 ระดับและการบรรจุจาก master สเปกบวกราคาเป็น บาท/กก. ยืนยันแล้วออกใบสั่งผลิต</li>
<li>ฝ่ายผลิตชั่งรายตัวเพื่อคิดยอดเงินจริง แล้วเบิกปลาผลิตตามสเปก และส่งต่อฝ่ายขนส่งจัด routing</li>
<li>ฝ่ายขนส่งพิมพ์ label แปะหน้ากล่อง (รหัสต้นทาง ชื่อลูกค้า วันที่ส่ง) ขนาดตาม master และหักยอดแผนส่งเมื่อส่งมอบ</li></ul>
<h2>สัญลักษณ์</h2><table><tr><th>รูป</th><th>ความหมาย</th></tr>"""]
for f,c,st,r,t in legend:
    h.append(f'<tr><td><span class="sw" style="background:{f};border:1.5px {st} {c};border-radius:{r}"></span></td><td>{t}</td></tr>')
h.append('</table><h2>Data store (รหัสเดียวกันทุกภาพ)</h2><table><tr><th>รหัส</th><th>ชื่อ</th><th>เจ้าของ</th><th>ความลับ</th></tr>')
h += [f"<tr><td>{a}</td><td>{b}</td><td>{c}</td><td>{d}</td></tr>" for a,b,c,d in ds]
h.append("</table>")
for f,cap,notes in imgs:
    tall = " tall" if not notes else ""
    h.append(f'<div class="fig{tall}"><img src="file://{D}/{f}.png"><p class="cap">{cap}</p>')
    if notes: h.append('<div class="note"><b>วิธีอ่าน</b><ul>' + "".join(f"<li>{n}</li>" for n in notes) + "</ul></div>")
    h.append("</div>")
h.append('<div class="fig" style="text-align:left"><h2>ข้อตกลงรอบที่ 1 (7 ธ.ค. 2026)</h2><ol>' + "".join(f"<li>{q}</li>" for q in qs) + "</ol><h2>ข้อตกลงรอบที่ 2 (7 ธ.ค. 2026)</h2><ol>" + "".join(f"<li>{q}</li>" for q in qs_open) + "</ol></div></body></html>")
open(f"{D}/_print.html","w").write("\n".join(h))
