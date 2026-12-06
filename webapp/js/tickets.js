// หน้าจัดการตั๋วจองสำหรับเจ้าหน้าที่/ผู้ดูแลระบบ: ดูทุกตั๋ว ยืนยัน ปิดงาน หรือยกเลิก
import { sb } from './supabase.js';
import { h, toast, fmtDate, fmtTime, friendlyError, ticketStatusLabel as statusLabel } from './ui.js';
import { bkkKey, newView, applyView, yearsOf, dateControls, pagerNode } from './pager.js';

const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled'];
const MODULES = [['spa', 'สปา'], ['car', 'รถหรู'], ['gym', 'ยิม']];
const keyOf = (t) => `${bkkKey(t.scheduled_date).slice(0, 10)} ${t.start_time ?? '00:00:00'}`;

export async function renderTickets(root) {
  root.replaceChildren(h('p', { class: 'muted' }, 'กำลังโหลดตั๋วจอง…'));
  const { data, error } = await sb.from('booking_tickets')
    .select('*, app_users(full_name, phone, email)')
    .order('scheduled_date', { ascending: true }).order('start_time', { ascending: true }).limit(1000);
  if (error) { root.replaceChildren(h('p', { class: 'form-error' }, `โหลดตั๋วไม่สำเร็จ: ${friendlyError(error)}`)); return; }

  const filter = { status: 'pending', module: '', term: '' };
  const view = newView('asc'); // งานที่ใกล้ถึงขึ้นก่อน
  const years = yearsOf(data, keyOf);
  const tbody = h('tbody');
  const count = h('span', { class: 'muted' });
  const reload = () => renderTickets(root);

  async function act(btn, fn, args, okMsg) {
    btn.disabled = true;
    const { error: e } = await sb.rpc(fn, args);
    if (e) { toast(friendlyError(e), 'err'); btn.disabled = false; return; }
    toast(okMsg);
    reload();
  }

  const actions = (t) => {
    const mk = (label, cls, fn, args, ok, confirmMsg) => h('button', {
      class: `btn btn-sm ${cls}`,
      onclick: (e) => { if (confirmMsg && !confirm(confirmMsg)) return; act(e.currentTarget, fn, args, ok); },
    }, label);
    const id = { p_ticket_id: t.ticket_id };
    if (t.status === 'pending') return [
      mk('ยืนยัน', 'btn-primary', 'set_ticket_status', { ...id, p_status: 'confirmed' }, 'ยืนยันตั๋วแล้ว'),
      mk('ยกเลิก', 'btn-danger', 'cancel_ticket', id, 'ยกเลิกตั๋วแล้ว', `ยกเลิกตั๋ว ${t.ticket_code} ใช่ไหม?`)];
    if (t.status === 'confirmed') return [
      mk('เสร็จสิ้น', 'btn-primary', 'set_ticket_status', { ...id, p_status: 'completed' }, 'ปิดงานแล้ว'),
      mk('ยกเลิก', 'btn-danger', 'cancel_ticket', id, 'ยกเลิกตั๋วแล้ว', `ยกเลิกตั๋ว ${t.ticket_code} ใช่ไหม?`)];
    return null;
  };

  const tableWrap = h('div', { class: 'tbl-wrap' });
  const pagerHost = h('div', { class: 'pager-host' });
  const dc = dateControls(view, years, () => draw());

  function draw() {
    const term = filter.term.trim().toLowerCase();
    const matched = data.filter((t) => (!filter.status || t.status === filter.status) && (!filter.module || t.module === filter.module)
      && (!term || [t.ticket_code, t.title, t.app_users?.full_name, t.app_users?.phone, t.branch_name].some((v) => String(v ?? '').toLowerCase().includes(term))));
    const res = applyView(matched, view, keyOf);
    count.textContent = `${res.all.length} ใบ`;
    tbody.replaceChildren(...(res.items.length ? res.items.map((t) => h('tr', {},
      h('td', {}, h('b', {}, t.ticket_code)),
      h('td', {}, h('span', { class: `chip chip-${t.module}` }, statusLabel[t.ticket_type] ?? t.module)),
      h('td', {}, t.title),
      h('td', {}, t.app_users?.full_name ?? '–', t.app_users?.phone ? h('div', { class: 'muted' }, t.app_users.phone) : null),
      h('td', {}, `${fmtDate(t.scheduled_date)}`, h('div', { class: 'muted' }, `${fmtTime(t.start_time)}–${fmtTime(t.end_time)} น.`)),
      h('td', {}, t.note ?? '–'),
      h('td', {}, h('span', { class: `chip chip-${t.status}` }, statusLabel[t.status])),
      h('td', { class: 'actions' }, actions(t))))
      : [h('tr', {}, h('td', { colspan: 8, class: 'empty' }, 'ไม่มีตั๋วที่ตรงกับตัวกรอง'))]));
    dc.sync();
    pagerHost.replaceChildren(pagerNode(view, res, draw, tableWrap));
  }

  const pendingCount = data.filter((t) => t.status === 'pending').length;
  const refilter = () => { view.page = 1; draw(); };
  const status = h('select', { 'aria-label': 'กรองตามสถานะ', onchange: (e) => { filter.status = e.target.value; refilter(); } },
    h('option', { value: '' }, 'ทุกสถานะ'), STATUSES.map((s) => h('option', { value: s, selected: s === filter.status }, statusLabel[s])));
  const mod = h('select', { 'aria-label': 'กรองตามบริการ', onchange: (e) => { filter.module = e.target.value; refilter(); } },
    h('option', { value: '' }, 'ทุกบริการ'), MODULES.map(([v, l]) => h('option', { value: v }, l)));
  const search = h('input', { type: 'search', class: 'search', placeholder: 'ค้นหารหัสตั๋ว ชื่อ หรือเบอร์โทร', 'aria-label': 'ค้นหา', oninput: (e) => { filter.term = e.target.value; refilter(); } });

  tableWrap.append(h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, ['รหัสตั๋ว', 'ประเภท', 'รายการ', 'ลูกค้า', 'วัน-เวลานัด', 'หมายเหตุ', 'สถานะ', ''].map((c) => h('th', {}, c)))), tbody));
  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'จัดการตั๋วจอง'),
      h('p', { class: 'muted' }, pendingCount ? `มี ${pendingCount} ใบที่รอยืนยัน` : 'ไม่มีตั๋วที่รอยืนยัน'))),
    h('div', { class: 'toolbar' }, search, status, mod, count),
    dc, tableWrap, pagerHost);
  draw();
}
