// ตัวแปลความข้อความภาษาไทยของแชทบอทจอง (ไม่แตะ DOM / ฐานข้อมูล ทดสอบด้วย Node ได้)
// หลักการ: ตีความเฉพาะสิ่งที่ชัดเจน ถ้าไม่แน่ใจคืนค่า null แล้วให้บอทถามต่อ ไม่เดา

const pad = (n) => String(n).padStart(2, '0');

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dow = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

// สร้างวันที่ ISO ถ้าวันที่มีอยู่จริง (เช่น 31/02 -> null)
function mkDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? iso : null;
}

const WEEKDAYS = [['พฤหัสบดี', 4], ['พฤหัส', 4], ['อาทิตย์', 0], ['อังคาร', 2], ['จันทร์', 1], ['ศุกร์', 5], ['เสาร์', 6], ['พุธ', 3]];

// ข้อความ -> วันที่ 'YYYY-MM-DD' (อิงวันนี้ today) หรือ null
export function parseDate(text, today) {
  const t = String(text).normalize('NFKC').toLowerCase();
  const [ty, tm, td] = today.split('-').map(Number);
  let m;
  if ((m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) return mkDate(+m[1], +m[2], +m[3]);
  if (/มะรืน/.test(t)) return addDays(today, 2);
  if (/พรุ่งนี้/.test(t)) return addDays(today, 1);
  if (/วันนี้/.test(t)) return today;
  if ((m = t.match(/อีก\s*(\d{1,3})\s*วัน/))) return addDays(today, +m[1]);
  if ((m = t.match(/(?<!\d)(\d{1,2})\s*[\/\-]\s*(\d{1,2})(?:\s*[\/\-]\s*(\d{2,4}))?(?!\d)/))) {
    const d = +m[1], mo = +m[2];
    let y = m[3] ? +m[3] : ty;
    if (y > 2400) y -= 543; // พ.ศ.
    else if (y < 100) y += 2000;
    let iso = mkDate(y, mo, d);
    if (iso && !m[3] && iso < today) iso = mkDate(y + 1, mo, d); // ไม่ระบุปี และผ่านมาแล้ว = ปีหน้า
    return iso;
  }
  if ((m = t.match(/วันที่\s*(\d{1,2})(?!\d)/))) {
    const d = +m[1];
    let iso = mkDate(ty, tm, d);
    if (!iso || iso < today) { // เดือนนี้ผ่านแล้ว/ไม่มีวันนี้ -> เดือนถัดไป
      const ny = tm === 12 ? ty + 1 : ty, nm = tm === 12 ? 1 : tm + 1;
      iso = mkDate(ny, nm, d);
    }
    return iso;
  }
  for (const [name, idx] of WEEKDAYS) {
    if (t.includes(name)) return addDays(today, ((idx - dow(today) + 7) % 7) || 7); // วันนั้นของสัปดาห์ถัดไปที่ใกล้ที่สุด (ไม่นับวันนี้)
  }
  return null;
}

// เลขไทยแบบคำ -> ตัวเลข เฉพาะที่ใช้บอกเวลา เช่น "บ่ายสอง" "สิบโมง" "สองทุ่ม"
const NUM_WORDS = [['สิบเอ็ด', 11], ['สิบสอง', 12], ['สิบ', 10], ['เก้า', 9], ['แปด', 8], ['เจ็ด', 7], ['หก', 6], ['ห้า', 5], ['สี่', 4], ['สาม', 3], ['สอง', 2], ['หนึ่ง', 1]];
const wordsToDigits = (t) => t.replace(/(บ่าย|เช้า)?\s*(สิบเอ็ด|สิบสอง|สิบ|เก้า|แปด|เจ็ด|หก|ห้า|สี่|สาม|สอง|หนึ่ง)\s*(โมง|ทุ่ม)?/g, (all, pre, w, post) => {
  if (!pre && !post) return all; // ต้องมีบริบทเวลา (บ่าย.../...โมง/...ทุ่ม) ไม่งั้นปล่อยตามเดิม
  const n = NUM_WORDS.find(([k]) => k === w)[1];
  return `${pre ?? ''} ${n} ${post ?? ''}`;
});

// ข้อความ -> เวลา 'HH:MM' หรือ null (กำกวมเช่น "6 โมง" ที่ไม่บอกเช้า/เย็น -> null)
export function parseTime(text) {
  const r = parseTimeBase(text);
  return r && /ครึ่ง/.test(String(text)) && !/\d\s*[:.]\s*\d\d/.test(String(text)) && r.endsWith(':00') ? `${r.slice(0, 3)}30` : r; // "สามโมงครึ่ง" = :30
}
function parseTimeBase(text) {
  const t = wordsToDigits(String(text).normalize('NFKC'));
  let m;
  if ((m = t.match(/(?<!\d)([01]?\d|2[0-3])\s*[:.]\s*([0-5]\d)(?!\d)/))) return `${pad(+m[1])}:${m[2]}`;
  if (/เที่ยง/.test(t)) return '12:00';
  if ((m = t.match(/บ่าย\s*(\d{1,2})?\s*(?:โมง)?/)) && (m[1] || /บ่ายโมง/.test(t))) {
    const n = m[1] ? +m[1] : 1;
    return n >= 1 && n <= 6 ? `${pad(n + 12)}:00` : null;
  }
  if ((m = t.match(/(\d{1,2})\s*ทุ่ม/))) { const n = +m[1]; return n >= 1 && n <= 5 ? `${pad(n + 18)}:00` : null; }
  if ((m = t.match(/(\d{1,2})\s*โมง\s*(เช้า|เย็น)?/))) {
    const n = +m[1], q = m[2];
    if (q === 'เช้า') return n >= 6 && n <= 11 ? `${pad(n)}:00` : null;
    if (q === 'เย็น') return n >= 4 && n <= 6 ? `${pad(n + 12)}:00` : null;
    if (n >= 7 && n <= 11) return `${pad(n)}:00`;
    if (n === 12) return '12:00';
    if (n >= 1 && n <= 5) return `${pad(n + 12)}:00`;
    return null; // 6 โมง ฯลฯ กำกวม
  }
  if ((m = t.match(/(?<!\d)(\d{1,2})\s*น\./)) && +m[1] <= 23) return `${pad(+m[1])}:00`;
  return null;
}

// ตรวจเจตนาจากคำสำคัญ (ลำดับสำคัญ: ยกเลิก > ตั๋ว > บริการ)
export function detectIntent(text) {
  const t = String(text).toLowerCase();
  if (/ยกเลิก|cancel/.test(t)) return 'cancel';
  if (/ตั๋วของฉัน|ตั๋ว|ประวัติ|ดูการจอง|การจองของ|my\s*booking/.test(t)) return 'tickets';
  if (/สปา|นวด|อโรมา|spa|massage/.test(t)) return 'spa';
  if (/ยิม|ฟิตเนส|ออกกำลัง|เทรน|gym|fitness/.test(t)) return 'gym';
  if (/ทดลองขับ|ขับรถ|รถ|test\s*drive|ferrari|lambo|porsche/.test(t)) return 'car';
  return null;
}

export const isYes = (t) => /^\s*(ยืนยัน|ตกลง|ใช่|โอเค|โอเคร|ok|okay|yes|y|จองเลย|จองได้เลย|เอาเลย)\s*[!.]*\s*$/i.test(t);
export const isNo = (t) => /^\s*(ไม่|ไม่ใช่|ไม่เอา|no|n|แก้ไข|เปลี่ยน)\s*[!.]*\s*$/i.test(t);
export const isReset = (t) => /เริ่มใหม่|เริ่มต้นใหม่|ล้างค่า|reset|ยกเลิกการจอง(นี้)?$/i.test(t);
export const isHelp = (t) => /ช่วย|ทำอะไรได้|help|เมนู|สวัสดี|หวัดดี|hello|hi\b/i.test(t);

// เลือกรายการจากข้อความ: พิมพ์ชื่อบางส่วน หรือเลขลำดับ (1..n) ได้ ถ้าตรงมากกว่า 1 รายการคืน null
export function matchItem(text, items, nameOf) {
  const t = String(text).trim().toLowerCase();
  if (!t) return null;
  if (/^\d{1,2}$/.test(t)) { const i = Number(t) - 1; return items[i] ?? null; }
  const hits = items.filter((it) => {
    const n = String(nameOf(it)).toLowerCase();
    return n.includes(t) || (n.length >= 2 && t.includes(n));
  });
  return hits.length === 1 ? hits[0] : null;
}

// ตั๋วในข้อความ เช่น "ยกเลิก TK-AB12CD34"
export const findTicketCode = (text) => (String(text).toUpperCase().match(/TK-[A-Z0-9]{8}/) || [null])[0];

// หาชื่อรายการที่ถูกพูดถึงในประโยคยาว ๆ เช่น "ทดลองขับ ferrari วันศุกร์" -> Ferrari Roma
// จับทีละคำของชื่อ (ยาว >= 3 ตัวอักษร) และต้องตรงรายการเดียวเท่านั้น ถ้ากำกวมคืน null
export function hintMatch(text, items, nameOf) {
  const t = String(text).toLowerCase();
  const hits = items.filter((it) => String(nameOf(it)).toLowerCase().split(/\s+/).some((tok) => tok.length >= 3 && t.includes(tok)));
  return hits.length === 1 ? hits[0] : null;
}
