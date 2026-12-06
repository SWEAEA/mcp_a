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
  let rev, top, models, therapists, branches, recent, tiers;
  try {
    [rev, top, models, therapists, branches, recent, tiers] = await Promise.all([
      view('v_revenue_by_shop_month'),
      view('v_user_360', { sort: byNumDesc('total_spend'), limit: 8 }),
      view('v_car_options_revenue_by_model', { sort: byNumDesc('total_options_revenue') }),
      view('v_spa_therapist_performance', { where: (r) => r.status === 'active', sort: byNumDesc('revenue') }),
      view('v_gym_branch_checkins', { sort: byNumDesc('total_check_ins') }),
      view('v_spa_booking_detail', {
        sort: (a, b) => `${b.booking_date} ${b.start_time}`.localeCompare(`${a.booking_date} ${a.start_time}`), limit: 8,
      }),
      view('v_member_tier_summary', { sort: (a, b) => Number(a.sort_order) - Number(b.sort_order) }),
    ]);
  } catch (e) {
    root.replaceChildren(h('p', { class: 'form-error' }, `โหลดภาพรวมไม่สำเร็จ: ${friendlyError(e)}`));
    return;
  }

  const used = (r) => h('span', { class: 'used' },
    [['spa', r.spa_bookings], ['car', r.car_orders], ['gym', r.gym_subscriptions]].map(([m, n]) =>
      h('i', { class: `dot mod-${m}${Number(n) > 0 ? ' on' : ''}`, title: `${MOD_NAME[m]}: ${num(n)} รายการ` })));

  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'ภาพรวมทั้ง 3 ธุรกิจ'),
      h('p', { class: 'muted' }, 'รายได้รายเดือนนับจากตาราง payments (ยอดสุทธิหลังส่วนลดตามระดับสมาชิก) ของทุกธุรกิจ'))),
    h('div', { class: 'lanes' }, ['spa', 'car', 'gym'].map((m) => lane(m, rev))),
    h('div', { class: 'grid' },
      card('สมาชิกที่ใช้จ่ายสูงสุด', 'v_user_360', h('table', { class: 'tbl tbl-tight' },
        h('thead', {}, h('tr', {}, h('th', {}, 'ลูกค้า'), h('th', {}, 'ใช้ระบบ'), h('th', { class: 'num' }, 'ใช้จ่ายรวม'))),
        h('tbody', {}, top.map((r) => h('tr', {}, h('td', {}, r.full_name), h('td', {}, used(r)), h('td', { class: 'num' }, money(r.total_spend)))))), true),
      card('รายได้ค่าตกแต่งแยกตามรุ่นรถ', 'v_car_options_revenue_by_model',
        hbars(models.map((m) => ({ label: m.model_name, value: m.total_options_revenue })), 'var(--car)')),
      card('รายได้ของพนักงานนวด (เฉพาะคนที่ยังทำงาน)', 'v_spa_therapist_performance',
        hbars(therapists.map((t) => ({ label: t.therapist_name.replace(/^พนักงานนวด /, ''), value: t.revenue })), 'var(--spa)')),
      card('จำนวนการเข้าใช้ยิมแต่ละสาขา', 'v_gym_branch_checkins',
        hbars(branches.map((b) => ({ label: b.branch_name, value: b.total_check_ins })), 'var(--gym)', (v) => `${num(v)} ครั้ง`)),
      card('ยอดใช้จ่ายรวมตามระดับสมาชิก', 'v_member_tier_summary',
        hbars(tiers.map((t) => ({ label: `${t.tier_name} (${num(t.members)} คน)`, value: t.total_spend })), 'var(--ink)')),
      card('การจองสปาล่าสุด', 'v_spa_booking_detail', h('table', { class: 'tbl tbl-tight' },
        h('thead', {}, h('tr', {}, h('th', {}, 'วันที่'), h('th', {}, 'ลูกค้า'), h('th', {}, 'บริการ'), h('th', {}, 'สถานะ'))),
        h('tbody', {}, recent.map((r) => h('tr', {},
          h('td', {}, `${fmtDate(r.booking_date)} ${fmtTime(r.start_time)}`), h('td', {}, r.customer_name), h('td', {}, r.service_name),
          h('td', {}, h('span', { class: `chip chip-${r.booking_status}` }, statusLabel[r.booking_status])))))), true)));
}
