// ตัวแบ่งหน้าแบบหน้าอ่านมังงะ (« ‹ 1 2 3 4 5 … 12 › ») + ตัวเรียง/กรองตามวัน เดือน ปี ใช้ร่วมกันทุกตาราง
import { h } from './ui.js';

export const MONTHS_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
export const PAGE_SIZES = [10, 20, 50];

// ค่าวันที่จาก DB -> 'YYYY-MM-DD HH:MM:SS' ตามเวลาไทย (ใช้เรียงและกรอง)
//  - date ล้วน ('2026-12-05')            -> '2026-12-05 00:00:00'
//  - timestamp ไม่มีเขตเวลา (naive)       -> ตัดตามที่เก็บไว้
//  - timestamptz ('...Z' / '+00:00')       -> แปลงเป็นเวลาไทย
export function bkkKey(v, naive = false) {
  if (!v) return null;
  const s = String(v);
  if (s.length <= 10) return `${s} 00:00:00`;
  if (naive || !/(Z|[+-]\d\d(:?\d\d)?)$/.test(s)) return s.replace('T', ' ').slice(0, 19).padEnd(19, ':00').slice(0, 19);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' });
}

export const newView = (sort = 'desc', pageSize = PAGE_SIZES[0]) => ({ sort, year: '', month: '', day: '', page: 1, pageSize });

export const isFiltered = (v) => !!(v.year || v.month || v.day);

// รายชื่อปีที่มีข้อมูล (มาก -> น้อย)
export const yearsOf = (rows, key) => [...new Set(rows.map(key).filter(Boolean).map((k) => k.slice(0, 4)))].sort().reverse();

// กรองตามปี/เดือน/วัน + เรียงตามวันที่ (key) แล้วตัดหน้า; ไม่มี key = คงลำดับเดิม
export function applyView(rows, view, key) {
  let out = rows;
  if (key) {
    out = rows.filter((r) => {
      const k = key(r);
      if (!k) return !isFiltered(view);
      return (!view.year || k.slice(0, 4) === view.year) && (!view.month || k.slice(5, 7) === view.month) && (!view.day || k.slice(8, 10) === view.day);
    });
    const dir = view.sort === 'asc' ? 1 : -1;
    out = [...out].sort((a, b) => {
      const ka = key(a), kb = key(b);
      if (!ka || !kb) return ka ? -1 : kb ? 1 : 0; // ไม่มีวันที่ไว้ท้ายสุดเสมอ
      return (ka < kb ? -1 : ka > kb ? 1 : 0) * dir;
    });
  }
  const pages = Math.max(1, Math.ceil(out.length / view.pageSize));
  view.page = Math.min(Math.max(1, view.page), pages);
  const start = (view.page - 1) * view.pageSize;
  return { all: out, items: out.slice(start, start + view.pageSize), pages, start };
}

// เลขหน้าที่แสดง เช่น 1 2 3 4 5 … 12 | 1 … 5 6 7 … 12 | 1 … 8 9 10 11 12
export function pageList(cur, n) {
  if (n <= 7) return Array.from({ length: n }, (_, i) => i + 1);
  const set = new Set([1, n, cur - 1, cur, cur + 1]);
  if (cur <= 4) [2, 3, 4, 5].forEach((x) => set.add(x));
  if (cur >= n - 3) [n - 4, n - 3, n - 2, n - 1].forEach((x) => set.add(x));
  const arr = [...set].filter((x) => x >= 1 && x <= n).sort((a, b) => a - b);
  const out = [];
  arr.forEach((x, i) => { if (i && x - arr[i - 1] > 1) out.push('…'); out.push(x); });
  return out;
}

// ตัวเลือกวันที่: เรียงใหม่→เก่า/เก่า→ใหม่ + ปี/เดือน/วัน (สร้างครั้งเดียว แล้วเรียก .sync() เพื่ออัปเดตค่า)
export function dateControls(view, years, onChange) {
  const p2 = (n) => String(n).padStart(2, '0');
  const defs = [
    ['sort', 'เรียงวันที่', [['desc', 'ใหม่ → เก่า'], ['asc', 'เก่า → ใหม่']]],
    ['year', 'ปี', [['', 'ทุกปี'], ...years.map((y) => [y, y])]],
    ['month', 'เดือน', [['', 'ทุกเดือน'], ...MONTHS_TH.map((m, i) => [p2(i + 1), m])]],
    ['day', 'วัน', [['', 'ทุกวัน'], ...Array.from({ length: 31 }, (_, i) => [p2(i + 1), String(i + 1)])]],
  ];
  const selects = {};
  const fields = defs.map(([k, label, opts]) => {
    selects[k] = h('select', { onchange: (e) => { view[k] = e.target.value; view.page = 1; onChange(); } },
      opts.map(([v, t]) => h('option', { value: v }, t)));
    return h('label', { class: 'dc-field' }, h('span', {}, label), selects[k]);
  });
  const reset = h('button', { type: 'button', class: 'btn btn-quiet btn-sm', hidden: true,
    onclick: () => { Object.assign(view, { year: '', month: '', day: '', page: 1 }); onChange(); } }, 'ล้างตัวกรอง');
  const root = h('div', { class: 'date-controls', role: 'group', 'aria-label': 'เรียงและกรองตามวันที่' }, fields, reset);
  root.sync = () => { for (const k of Object.keys(selects)) selects[k].value = view[k]; reset.hidden = !isFiltered(view); };
  root.sync();
  return root;
}

// แถบเลือกหน้าด้านล่าง; scrollTo = element ที่จะเลื่อนกลับไปดูเมื่อเปลี่ยนหน้า
export function pagerNode(view, res, onChange, scrollTo) {
  const total = res.all.length;
  const go = (p) => { view.page = p; onChange(); scrollTo?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const btn = (label, page, { aria, disabled, current } = {}) => h('button', {
    type: 'button', class: `pg${current ? ' on' : ''}`, 'aria-label': aria, 'aria-current': current ? 'page' : null,
    disabled: disabled || current, onclick: () => go(page) }, label);
  const from = total ? res.start + 1 : 0;
  const info = h('p', { class: 'pager-info muted' }, total ? `แสดง ${from}–${res.start + res.items.length} จาก ${total} รายการ` : 'ไม่มีรายการ');
  const size = h('label', { class: 'dc-field pager-size' }, h('span', {}, 'ต่อหน้า'),
    h('select', { 'aria-label': 'จำนวนรายการต่อหน้า', onchange: (e) => { view.pageSize = Number(e.target.value); view.page = 1; onChange(); } },
      [...new Set([view.pageSize, ...PAGE_SIZES])].sort((x, y) => x - y).map((n) => h('option', { value: n, selected: n === view.pageSize }, n))));
  if (res.pages <= 1) return h('div', { class: 'pager-wrap' }, info, total > Math.min(view.pageSize, PAGE_SIZES[0]) ? size : null);
  const cur = view.page;
  return h('div', { class: 'pager-wrap' }, info,
    h('nav', { class: 'pager', 'aria-label': 'เลือกหน้า' },
      btn('«', 1, { aria: 'หน้าแรก', disabled: cur === 1 }),
      btn('‹', cur - 1, { aria: 'หน้าก่อนหน้า', disabled: cur === 1 }),
      pageList(cur, res.pages).map((p) => (p === '…' ? h('span', { class: 'pg-gap', 'aria-hidden': 'true' }, '…') : btn(String(p), p, { aria: `หน้า ${p}`, current: p === cur }))),
      btn('›', cur + 1, { aria: 'หน้าถัดไป', disabled: cur === res.pages }),
      btn('»', res.pages, { aria: 'หน้าสุดท้าย', disabled: cur === res.pages })),
    size);
}
