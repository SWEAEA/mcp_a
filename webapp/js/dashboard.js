// แดชบอร์ด: แสดงผลวิเคราะห์จาก Views ในฐานข้อมูล (ทุกการ์ดระบุชื่อวิวที่ใช้)
import { sb } from './supabase.js';
import { h, money, num, monthLabel, fmtDate, fmtTime, friendlyError, statusLabel } from './ui.js';

const MOD_NAME = { spa: 'สปา', car: 'รถหรู', gym: 'ยิม' };

// วิว v_* อ่านตรงไม่ได้ (ปิดสิทธิ์ไว้) ต้องผ่านฟังก์ชัน admin_view ซึ่งตรวจว่าเป็นผู้ดูแลระบบก่อน
async function view(name, { where, sort, limit } = {}) {
  const { data, error } = await sb.rpc('admin_view', { p_name: name });
  if (error) throw new Error(`${name}: ${error.message}`);
  let rows = data ?? [];
  if (where) rows = rows.filter(where);
  if (sort) rows = [...rows].sort(sort);
  return limit ? rows.slice(0, limit) : rows;
}
const byNumDesc = (k) => (a, b) => Number(b[k]) - Number(a[k]);

// แท่งแนวนอน: ชื่อ — แท่ง — ค่า
function hbars(items, colorVar, fmt = money) {
  const max = Math.max(...items.map((i) => Number(i.value)), 1);
  return h('ul', { class: 'hbars' }, items.map((i) => h('li', {},
    h('span', { class: 'hb-label', title: i.label }, i.label),
    h('span', { class: 'hb-track' }, h('span', { class: 'hb-fill', style: `width:${(Number(i.value) / max) * 100}%;background:${colorVar}` })),
    h('span', { class: 'hb-value' }, fmt(i.value)))));
}

// กราฟวงกลม: ใช้ conic-gradient วาดวง + คำอธิบายสี (ชื่อ / ยอด / เปอร์เซ็นต์)
function pie(items, fmt = money) {
  const total = items.reduce((s, i) => s + Number(i.value), 0);
  if (total <= 0) return h('p', { class: 'muted' }, 'ยังไม่มีข้อมูลรายได้');
  let acc = 0;
  const stops = items.map((i) => {
    const from = (acc / total) * 100; acc += Number(i.value);
    return `${i.color} ${from}% ${(acc / total) * 100}%`;
  });
  return h('div', { class: 'pie-wrap' },
    h('div', { class: 'pie', role: 'img', style: `background:conic-gradient(${stops.join(',')})`,
      'aria-label': items.map((i) => `${i.label} ${((Number(i.value) / total) * 100).toFixed(1)}%`).join(', ') }),
    h('ul', { class: 'pie-legend' }, items.map((i) => h('li', {},
      h('i', { class: 'pie-swatch', style: `background:${i.color}` }),
      h('span', { class: 'pie-name' }, i.label),
      h('span', { class: 'pie-val' }, fmt(i.value)),
      h('span', { class: 'pie-pct' }, `${((Number(i.value) / total) * 100).toFixed(1)}%`)))));
}

function lane(mod, rows) {
  const mine = rows.filter((r) => r.shop_type === mod).sort((a, b) => a.month.localeCompare(b.month));
  const total = mine.reduce((s, r) => s + Number(r.revenue), 0);
  const txns = mine.reduce((s, r) => s + Number(r.txn_count), 0);
  const max = Math.max(...mine.map((r) => Number(r.revenue)), 1);
  return h('section', { class: `lane mod-${mod}` },
    h('header', {}, h('h2', {}, MOD_NAME[mod]), h('p', { class: 'lane-total' }, money(total)), h('p', { class: 'muted' }, `ชำระเงิน ${num(txns)} รายการ`)),
    h('div', { class: 'lane-bars', role: 'img', 'aria-label': `รายได้รายเดือนของ${MOD_NAME[mod]}` },
      mine.map((r) => h('div', { class: 'lane-bar', title: `${monthLabel(r.month)}: ${money(r.revenue)}` },
        h('span', { class: 'lane-bar-fill', style: `height:${Math.max((Number(r.revenue) / max) * 100, 3)}%` }),
        h('span', { class: 'lane-bar-label' }, monthLabel(r.month))))));
}

function card(title, source, body, wide = false) {
  return h('section', { class: `card${wide ? ' card-wide' : ''}` },
    h('h3', {}, title), body, h('p', { class: 'source' }, `แหล่งข้อมูล: ${source}`));
}

export async function renderDashboard(root) {
  root.replaceChildren(h('p', { class: 'muted' }, 'กำลังโหลดภาพรวมธุรกิจ…'));
  let rev, top, models, spaBookings, branches, recent, orders;
  try {
    [rev, top, models, spaBookings, branches, recent, orders] = await Promise.all([
      view('v_revenue_by_shop_month'),
      view('v_user_360', { sort: byNumDesc('total_spend'), limit: 8 }),
      view('v_car_options_revenue_by_model', { sort: byNumDesc('total_options_revenue') }),
      view('v_spa_booking_detail', { where: (r) => r.booking_status === 'completed' }),
      view('v_gym_branch_checkins', { sort: byNumDesc('total_check_ins') }),
      view('v_spa_booking_detail', {
        sort: (a, b) => `${b.booking_date} ${b.start_time}`.localeCompare(`${a.booking_date} ${a.start_time}`), limit: 8,
      }),
      view('v_order_overview'),
    ]);
  } catch (e) {
    root.replaceChildren(h('p', { class: 'form-error' }, `โหลดภาพรวมไม่สำเร็จ: ${friendlyError(e)}`));
    return;
  }

  // รายได้แต่ละบริการสปา = รวมยอดที่ชำระจริงของการจองที่เสร็จสิ้นแล้ว จัดกลุ่มตามชื่อบริการ
  const bySvc = new Map();
  for (const r of spaBookings) bySvc.set(r.service_name, (bySvc.get(r.service_name) ?? 0) + Number(r.paid_amount ?? 0));
  const spaServices = [...bySvc].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);

  // สัดส่วนรายได้ของแต่ละธุรกิจ (รวมทุกเดือนจาก v_revenue_by_shop_month)
  const shopShare = ['spa', 'car', 'gym'].map((m) => ({
    label: MOD_NAME[m], color: `var(--${m})`,
    value: rev.filter((r) => r.shop_type === m).reduce((t, r) => t + Number(r.revenue), 0),
  }));

  // อัตราการยกเลิกและหมดอายุของออเดอร์แต่ละธุรกิจ = (cancelled + expired) / ออเดอร์ทั้งหมด จาก v_order_overview
  const lossByShop = ['spa', 'car', 'gym'].map((m) => {
    const mine = orders.filter((r) => r.shop_type === m);
    const lost = mine.filter((r) => r.status === 'cancelled' || r.status === 'expired').length;
    return { label: `${MOD_NAME[m]} (${num(lost)}/${num(mine.length)})`, value: mine.length ? (lost / mine.length) * 100 : 0 };
  });

  const used = (r) => h('span', { class: 'used' },
    [['spa', r.spa_bookings], ['car', r.car_orders], ['gym', r.gym_subscriptions]].map(([m, n]) =>
      h('i', { class: `dot mod-${m}${Number(n) > 0 ? ' on' : ''}`, title: `${MOD_NAME[m]}: ${num(n)} รายการ` })));

  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'ภาพรวมทั้ง 3 ธุรกิจ'),
      h('p', { class: 'muted' }, 'รายได้รายเดือนนับจากตาราง payments (ยอดสุทธิหลังส่วนลดตามระดับสมาชิก) ของทุกธุรกิจ'))),
    h('div', { class: 'lanes' }, ['spa', 'car', 'gym'].map((m) => lane(m, rev))),
    h('div', { class: 'grid' },
      card('สัดส่วนรายได้แต่ละธุรกิจ', 'v_revenue_by_shop_month', pie(shopShare), true),
      card('สมาชิกที่ใช้จ่ายสูงสุด', 'v_user_360', h('table', { class: 'tbl tbl-tight' },
        h('thead', {}, h('tr', {}, h('th', {}, 'ลูกค้า'), h('th', {}, 'ใช้ระบบ'), h('th', { class: 'num' }, 'ใช้จ่ายรวม'))),
        h('tbody', {}, top.map((r) => h('tr', {}, h('td', {}, r.full_name), h('td', {}, used(r)), h('td', { class: 'num' }, money(r.total_spend)))))), true),
      card('รายได้ค่าตกแต่งแยกตามรุ่นรถ', 'v_car_options_revenue_by_model',
        hbars(models.map((m) => ({ label: m.model_name, value: m.total_options_revenue })), 'var(--car)')),
      card('รายได้จากแต่ละบริการของสปา (เฉพาะการจองที่เสร็จสิ้น)', 'v_spa_booking_detail',
        hbars(spaServices, 'var(--spa)')),
      card('จำนวนการเข้าใช้ยิมแต่ละสาขา', 'v_gym_branch_checkins',
        hbars(branches.map((b) => ({ label: b.branch_name, value: b.total_check_ins })), 'var(--gym)', (v) => `${num(v)} ครั้ง`)),
      card('อัตราการยกเลิกและหมดอายุของออเดอร์แต่ละธุรกิจ', 'v_order_overview',
        h('div', {},
          hbars(lossByShop, 'var(--ink)', (v) => `${Number(v).toFixed(1)}%`),
          h('p', { class: 'muted' }, 'ตัวเลขในวงเล็บ = (ยกเลิก + หมดอายุ) / ออเดอร์ทั้งหมด'))),
      card('การจองสปาล่าสุด', 'v_spa_booking_detail', h('table', { class: 'tbl tbl-tight' },
        h('thead', {}, h('tr', {}, h('th', {}, 'วันที่'), h('th', {}, 'ลูกค้า'), h('th', {}, 'บริการ'), h('th', {}, 'สถานะ'))),
        h('tbody', {}, recent.map((r) => h('tr', {},
          h('td', {}, `${fmtDate(r.booking_date)} ${fmtTime(r.start_time)}`), h('td', {}, r.customer_name), h('td', {}, r.service_name),
          h('td', {}, h('span', { class: `chip chip-${r.booking_status}` }, statusLabel[r.booking_status])))))), true)));
}
