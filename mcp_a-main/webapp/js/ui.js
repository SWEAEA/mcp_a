// ตัวช่วยสร้าง DOM และจัดรูปแบบข้อมูล
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(message, kind = 'ok') {
  const box = document.getElementById('toasts');
  const t = h('div', { class: `toast toast-${kind}` }, message);
  box.append(t);
  setTimeout(() => t.remove(), 4200);
}

const LOCALE = 'th-TH-u-ca-gregory';
export const money = (n) =>
  n == null ? '–' : '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
export const num = (n) => (n == null ? '–' : Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 }));

export function fmtDate(v) {
  if (!v) return '–';
  const d = new Date(String(v).length <= 10 ? v + 'T00:00:00' : v);
  return d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
}
export function fmtTime(v) {
  return v ? String(v).slice(0, 5) : '–';
}
// naive = คอลัมน์ timestamp without time zone (ไม่แปลงเขตเวลา)
export function fmtDateTime(v, naive = false) {
  if (!v) return '–';
  const s = String(v);
  if (naive) {
    const [d, t = ''] = s.replace(' ', 'T').split('T');
    return `${fmtDate(d)} ${t.slice(0, 5)}`;
  }
  return new Date(s).toLocaleString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function monthLabel(v) {
  return new Date(v + 'T00:00:00').toLocaleDateString(LOCALE, { month: 'short', year: '2-digit' });
}

// แปลงค่าจาก DB -> ค่าของ <input type="datetime-local">
export function toLocalInput(v, naive = false) {
  if (!v) return '';
  if (naive) return String(v).replace(' ', 'T').slice(0, 16);
  const d = new Date(v);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// แปลงข้อความ error จาก Postgres/PostgREST ให้อ่านเข้าใจ
export function friendlyError(err) {
  const code = err?.code;
  const msg = err?.message || String(err);
  // ข้อความภาษาไทยที่ฟังก์ชันในฐานข้อมูลส่งมา (เช่น จองซ้อน, เวลาผ่านไปแล้ว) แสดงตามนั้น
  if (['P0001', '23P01', '23514', '42501'].includes(code) && /[\u0E00-\u0E7F]/.test(msg)) return msg;
  if (code === '23P01') return 'พนักงานคนนี้มีคิวซ้อนเวลากับการจองอื่น เลือกเวลาหรือพนักงานใหม่';
  if (code === '23503') return 'ทำรายการไม่ได้ เพราะมีข้อมูลอื่นอ้างอิงรายการนี้อยู่ หรือค่าที่เลือกไม่มีอยู่จริง';
  if (code === '23505') return 'ข้อมูลซ้ำกับรายการที่มีอยู่แล้ว';
  if (code === '23514') return 'ค่าที่กรอกไม่ผ่านเงื่อนไข เช่น เวลาสิ้นสุดต้องหลังเวลาเริ่ม หรือวันสิ้นสุดต้องไม่ก่อนวันเริ่ม';
  if (code === '42501') return 'คุณไม่มีสิทธิ์ทำรายการนี้';
  if (/Failed to fetch|NetworkError/i.test(msg)) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่';
  return msg;
}

export const statusLabel = {
  pending: 'รอดำเนินการ', confirmed: 'ยืนยันแล้ว', completed: 'เสร็จสิ้น', cancelled: 'ยกเลิก',
  delivered: 'ส่งมอบแล้ว', active: 'ใช้งานอยู่', expired: 'หมดอายุ', inactive: 'ไม่ใช้งาน', on_leave: 'ลา',
  available: 'พร้อมขาย', ordered: 'ถูกสั่งแล้ว', sold: 'ขายแล้ว',
  spa: 'สปา', car: 'รถหรู', gym: 'ยิม',
  therapist: 'พนักงานนวด', trainer: 'เทรนเนอร์', consultant: 'ที่ปรึกษาขาย',
  customer: 'ลูกค้า', staff: 'เจ้าหน้าที่', admin: 'ผู้ดูแลระบบ',
  spa_booking: 'จองสปา', car_test_drive: 'ทดลองขับ', gym_trial: 'ทดลองเข้ายิม',
  cash: 'เงินสด', credit_card: 'บัตรเครดิต', promptpay: 'พร้อมเพย์', transfer: 'โอนเงิน',
  suspended: 'ระงับ',
  workout: 'ออกกำลังกาย', spa_visit: 'มาใช้สปา', test_drive: 'ทดลองขับ',
  earn: 'ได้แต้ม', redeem: 'ใช้แต้ม', bonus: 'โบนัส', expire: 'หมดอายุ'
};
// ตั๋วจอง: เรียก "รอยืนยัน" ให้ตรงกับขั้นตอนจริง (เจ้าหน้าที่กดยืนยัน)
export const ticketStatusLabel = { ...statusLabel, pending: 'รอยืนยัน' };
export const ROLE_LABEL = { customer: 'ลูกค้า', staff: 'เจ้าหน้าที่', admin: 'ผู้ดูแลระบบ' };

// ---------- วันที่/เวลาตามเขตเวลาไทย (ใช้กับระบบจอง) ----------
export const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
export function addDaysISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// เวลานัดอยู่ในอนาคตหรือยัง (date = 'YYYY-MM-DD', time = 'HH:MM[:SS]')
export const isFutureBkk = (date, time) => new Date(`${date}T${String(time).slice(0, 5)}:00+07:00`) > new Date();
// ตัวเลือกเวลา เช่น timeOptions(10, 17, 60) -> ['10:00', '11:00', ...]
export function timeOptions(fromHour, toHour, stepMin) {
  const out = [];
  for (let m = fromHour * 60; m <= toHour * 60; m += stepMin) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}
