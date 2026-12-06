// หน้าเฉพาะผู้ดูแลระบบ: จัดการผู้ใช้และสิทธิ์ + บันทึกกิจกรรม
import { sb } from './supabase.js';
import { h, toast, friendlyError, ROLE_LABEL } from './ui.js';
import { bkkKey, newView, applyView, yearsOf, dateControls, pagerNode } from './pager.js';

const ROLE_HELP = [
  ['customer', 'ลูกค้า', 'จองบริการและดูข้อมูลของตัวเองเท่านั้น'],
  ['staff', 'เจ้าหน้าที่', 'จัดการตั๋วจอง คำสั่งซื้อ สมาชิก และการเข้าใช้ยิม แต่ลบข้อมูลไม่ได้ และไม่เห็นข้อมูลการเงิน'],
  ['admin', 'ผู้ดูแลระบบ', 'เห็นและจัดการได้ทุกอย่าง รวมถึงการชำระเงิน ผู้ใช้ ภาพรวมธุรกิจ และผู้ช่วยตอบข้อมูล'],
];

export async function renderUsers(root, ctx) {
  root.replaceChildren(h('p', { class: 'muted' }, 'กำลังโหลดรายชื่อผู้ใช้…'));
  const { data, error } = await sb.from('app_users').select('user_id,full_name,email,phone,role').order('full_name').limit(1000);
  if (error) { root.replaceChildren(h('p', { class: 'form-error' }, `โหลดรายชื่อไม่สำเร็จ: ${friendlyError(error)}`)); return; }

  const tbody = h('tbody');
  const count = h('span', { class: 'muted' });
  const view = newView('asc');
  const pagerHost = h('div', { class: 'pager-host' });
  const tableWrap = h('div', { class: 'tbl-wrap' });
  let term = '';

  const row = (u) => {
    const self = String(u.user_id) === String(ctx.profile.user_id);
    const sel = h('select', { 'aria-label': `บทบาทของ ${u.full_name}`, disabled: self },
      Object.entries(ROLE_LABEL).map(([v, l]) => h('option', { value: v, selected: v === u.role }, l)));
    const save = h('button', {
      class: 'btn btn-primary btn-sm', hidden: true,
      onclick: async () => {
        if (sel.value === 'admin' && !confirm(`ให้ ${u.full_name} เป็นผู้ดูแลระบบ? จะเห็นข้อมูลทุกอย่างรวมถึงการเงิน`)) return;
        save.disabled = true;
        const { data: out, error: e } = await sb.from('app_users').update({ role: sel.value }).eq('user_id', u.user_id).select('role');
        if (e || !out?.length) { toast(e ? friendlyError(e) : 'เปลี่ยนบทบาทไม่สำเร็จ', 'err'); save.disabled = false; return; }
        u.role = out[0].role; save.hidden = true; save.disabled = false;
        toast(`เปลี่ยนบทบาทของ ${u.full_name} เป็น${ROLE_LABEL[u.role]}แล้ว`);
        draw();
      },
    }, 'บันทึก');
    sel.addEventListener('change', () => { save.hidden = sel.value === u.role; });
    return h('tr', {},
      h('td', {}, u.full_name, self ? h('span', { class: 'chip' }, 'คุณ') : null),
      h('td', {}, u.email ?? '–'), h('td', {}, u.phone ?? '–'),
      h('td', {}, sel), h('td', { class: 'actions' }, save));
  };

  function draw() {
    const t = term.trim().toLowerCase();
    const matched = data.filter((u) => !t || [u.full_name, u.email, u.phone].some((v) => String(v ?? '').toLowerCase().includes(t)));
    const res = applyView(matched, view, null);
    count.textContent = `${res.all.length} คน`;
    tbody.replaceChildren(...(res.items.length ? res.items.map(row) : [h('tr', {}, h('td', { colspan: 5, class: 'empty' }, 'ไม่พบผู้ใช้ที่ตรงกับคำค้น'))]));
    pagerHost.replaceChildren(pagerNode(view, res, draw, tableWrap));
  }

  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'ผู้ใช้และสิทธิ์'),
      h('p', { class: 'muted' }, 'กำหนดว่าใครเป็นลูกค้า เจ้าหน้าที่ หรือผู้ดูแลระบบ ผู้ที่สมัครใหม่จะเป็นลูกค้าเสมอ เปลี่ยนบทบาทของตัวเองไม่ได้'))),
    h('dl', { class: 'role-help' }, ROLE_HELP.map(([k, l, d]) => h('div', {}, h('dt', {}, h('span', { class: 'chip' }, l)), h('dd', {}, d)))),
    h('div', { class: 'toolbar' },
      h('input', { type: 'search', class: 'search', placeholder: 'ค้นหาชื่อ อีเมล หรือเบอร์โทร', 'aria-label': 'ค้นหาผู้ใช้', oninput: (e) => { term = e.target.value; view.page = 1; draw(); } }), count),
    tableWrap, pagerHost);
  tableWrap.append(h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, ['ชื่อ', 'อีเมล', 'โทรศัพท์', 'บทบาท', ''].map((c) => h('th', {}, c)))), tbody));
  draw();
}

const ACTION = { create_ticket: 'สร้างตั๋วจอง', cancel_ticket: 'ยกเลิกตั๋ว', ticket_status: 'เปลี่ยนสถานะตั๋ว', change_role: 'เปลี่ยนบทบาทผู้ใช้' };
const SHOP_TH = { spa: 'สปา', car: 'รถหรู', gym: 'ยิม' };
const STATUS_TH = { pending: 'รอยืนยัน', confirmed: 'ยืนยันแล้ว', completed: 'เสร็จสิ้น', cancelled: 'ยกเลิก' };
const TYPE_TH = { spa_booking: 'จองสปา', car_test_drive: 'ทดลองขับ', gym_trial: 'ทดลองเข้ายิม' };

// audit_logs.details เป็นข้อความ: ที่เว็บเขียนเป็น JSON ส่วนข้อมูลตัวอย่างของระบบเป็นข้อความธรรมดา
function parseDetails(v) {
  if (v == null) return {};
  try { const o = JSON.parse(v); return o && typeof o === 'object' ? o : { text: String(v) }; } catch { return { text: String(v) }; }
}

function describe(l) {
  const d = parseDetails(l.details);
  const shop = l.shop_type ? `[${SHOP_TH[l.shop_type] ?? l.shop_type}] ` : '';
  if (d.text !== undefined) return `${shop}${d.text}${l.target_table ? ` (${l.target_table})` : ''}`;
  switch (l.action) {
    case 'create_ticket': return `ตั๋ว ${d.code} (${TYPE_TH[d.type] ?? d.type})`;
    case 'cancel_ticket': return `ตั๋ว ${d.code}`;
    case 'ticket_status': return `ตั๋ว ${d.code}: ${STATUS_TH[d.from] ?? d.from} → ${STATUS_TH[d.to] ?? d.to}`;
    case 'change_role': return `${d.email ?? ''}: ${ROLE_LABEL[d.from] ?? d.from} → ${ROLE_LABEL[d.to] ?? d.to}`;
    default: return `${shop}${JSON.stringify(d)}`;
  }
}

export async function renderAudit(root) {
  root.replaceChildren(h('p', { class: 'muted' }, 'กำลังโหลดบันทึกกิจกรรม…'));
  const { data, error } = await sb.from('audit_logs').select('*, app_users(full_name)').order('created_at', { ascending: false }).limit(1000);
  if (error) { root.replaceChildren(h('p', { class: 'form-error' }, `โหลดไม่สำเร็จ: ${friendlyError(error)}`)); return; }

  const keyOf = (l) => bkkKey(l.created_at);
  const view = newView('desc');
  const tbody = h('tbody');
  const tableWrap = h('div', { class: 'tbl-wrap' });
  const pagerHost = h('div', { class: 'pager-host' });
  const dc = dateControls(view, yearsOf(data, keyOf), () => draw());
  const draw = () => {
    const res = applyView(data, view, keyOf);
    tbody.replaceChildren(...(res.items.length ? res.items.map((l) => h('tr', {},
      h('td', {}, new Date(l.created_at).toLocaleString('th-TH-u-ca-gregory', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })),
      h('td', {}, l.app_users?.full_name ?? 'ระบบ'), h('td', {}, ACTION[l.action] ?? l.action), h('td', {}, describe(l))))
      : [h('tr', {}, h('td', { colspan: 4, class: 'empty' }, 'ไม่พบบันทึกกิจกรรมตามตัวกรองนี้'))]));
    dc.sync();
    pagerHost.replaceChildren(pagerNode(view, res, draw, tableWrap));
  };
  tableWrap.append(h('table', { class: 'tbl tbl-tight' },
    h('thead', {}, h('tr', {}, ['เวลา', 'ผู้ทำรายการ', 'การกระทำ', 'รายละเอียด'].map((c) => h('th', {}, c)))), tbody));
  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'บันทึกกิจกรรม'),
      h('p', { class: 'muted' }, 'ประวัติการจอง ยกเลิก เปลี่ยนสถานะตั๋ว และเปลี่ยนบทบาทผู้ใช้ (แก้ไขหรือลบไม่ได้)'))),
    dc, tableWrap, pagerHost);
  draw();
}
