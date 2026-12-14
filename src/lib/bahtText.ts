// An amount in Thai words, as printed under an invoice total:
// 892.24 → "แปดร้อยเก้าสิบสองบาทยี่สิบสี่สตางค์", 100 → "หนึ่งร้อยบาทถ้วน".
// Rounds to satang first. Handles amounts up to many millions (ล้าน repeats).

const DIGITS = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const PLACES = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

/** Words for 1–999,999 (a group under one ล้าน). */
function group(n: number): string {
  const s = String(n);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[i]);
    const place = s.length - i - 1;
    if (d === 0) continue;
    if (place === 0 && d === 1 && s.length > 1) out += 'เอ็ด';
    else if (place === 1 && d === 1) out += 'สิบ';
    else if (place === 1 && d === 2) out += 'ยี่สิบ';
    else out += DIGITS[d] + PLACES[place];
  }
  return out;
}

/** Words for a whole number ≥ 0. */
function words(n: number): string {
  if (n === 0) return DIGITS[0];
  const parts: string[] = [];
  let rest = n;
  while (rest > 0) {
    parts.unshift(group(rest % 1_000_000));
    rest = Math.floor(rest / 1_000_000);
  }
  // Join groups with ล้าน; an empty lower group just leaves the ล้าน.
  return parts.reduce((acc, p, i) => (i === 0 ? p : acc + 'ล้าน' + p), '');
}

export function bahtText(amount: number): string {
  if (!Number.isFinite(amount)) return '';
  const neg = amount < 0;
  const satangAll = Math.round(Math.abs(amount) * 100);
  const baht = Math.floor(satangAll / 100);
  const satang = satangAll % 100;
  let out = '';
  if (baht > 0 || satang === 0) out += words(baht) + 'บาท';
  out += satang === 0 ? 'ถ้วน' : words(satang) + 'สตางค์';
  return (neg ? 'ลบ' : '') + out;
}
