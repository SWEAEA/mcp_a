// หน้าจองบริการ (สปา / ทดลองขับรถ / ทดลองเข้ายิม) และหน้า "ตั๋วและประวัติของฉัน"
// การตรวจเงื่อนไขทั้งหมดทำที่ฐานข้อมูล (ฟังก์ชัน book_spa / book_car_test_drive / book_gym_trial / cancel_ticket)
import { sb } from './supabase.js';
import { h, toast, money, fmtDate, fmtTime, friendlyError, ticketStatusLabel as statusLabel, todayISO, addDaysISO, isFutureBkk, timeOptions } from './ui.js';
import { loadServices, loadAvailableCars, loadGymBranches } from './catalog.js';
import { bkkKey, newView, applyView, yearsOf, dateControls, pagerNode } from './pager.js';

const MOD_NAME = { spa: 'สปา', car: 'รถหรู', gym: 'ยิม' };
const MAX_DAYS = 90;

function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', {}, label), control, hint ? h('small', { class: 'muted' }, hint) : null);
}
const dateInput = (value) => h('input', { type: 'date', required: true, min: todayISO(), max: addDaysISO(todayISO(), MAX_DAYS), value });
const noteInput = () => h('textarea', { rows: 2, maxlength: 500, placeholder: 'เช่น แพ้น้ำมันบางชนิด หรืออยากให้โทรยืนยันก่อน (ไม่บังคับ)' });
const selectOf = (opts, placeholder) => h('select', { required: true },
  placeholder ? h('option', { value: '' }, placeholder) : null,
  opts.map((o) => h('option', { value: o.value }, o.label)));

// ---------- การ์ดตั๋ว ----------
function canCancel(t) {
  return ['pending', 'confirmed'].includes(t.status) && isFutureBkk(t.scheduled_date, t.start_time);
}

function ticketCard(t, onChanged) {
  const cancel = canCancel(t)
    ? h('button', {
        class: 'btn btn-danger btn-sm',
        onclick: async (e) => {
          if (!confirm(`ยกเลิกตั๋ว ${t.ticket_code} ใช่ไหม?`)) return;
          e.target.disabled = true;
          const { error } = await sb.rpc('cancel_ticket', { p_ticket_id: t.ticket_id });
          if (error) { toast(friendlyError(error), 'err'); e.target.disabled = false; return; }
          toast('ยกเลิกตั๋วเรียบร้อย');
          onChanged();
        },
      }, 'ยกเลิกตั๋ว')
    : null;
  return h('article', { class: `ticket mod-${t.module}${t.status === 'cancelled' ? ' ticket-off' : ''}` },
    h('div', { class: 'ticket-main' },
      h('p', { class: 'ticket-code' }, t.ticket_code),
      h('h3', {}, t.title),
      h('p', { class: 'ticket-when' }, `${fmtDate(t.scheduled_date)} · ${fmtTime(t.start_time)}–${fmtTime(t.end_time)} น.`),
      t.note ? h('p', { class: 'muted' }, `หมายเหตุ: ${t.note}`) : null),
    h('div', { class: 'ticket-side' },
      h('span', { class: `chip chip-${t.module}` }, MOD_NAME[t.module]),
      h('span', { class: `chip chip-${t.status}` }, statusLabel[t.status]),
      cancel));
}

function successCard(t, again) {
  return h('section', { class: 'success', role: 'status' },
    h('h2', {}, 'จองสำเร็จ'),
    h('p', {}, 'เก็บรหัสตั๋วนี้ไว้แสดงกับเจ้าหน้าที่ เมื่อเจ้าหน้าที่ยืนยันแล้ว สถานะจะเปลี่ยนเป็น “ยืนยันแล้ว”'),
    ticketCard(t, () => {}),
    h('div', { class: 'form-actions' },
      h('button', { class: 'btn btn-quiet', onclick: again }, 'จองเพิ่ม'),
      h('a', { class: 'btn btn-primary', href: '#/my' }, 'ดูตั๋วของฉัน')));
}

// ---------- แท็บจอง ----------
function submitButton(label) { return h('button', { type: 'submit', class: 'btn btn-primary' }, label); }
function errorBox() { return h('p', { class: 'form-error', role: 'alert', hidden: true }); }
function showErr(box, msg) { box.textContent = msg; box.hidden = !msg; }

async function spaPanel(done) {
  const services = await loadServices();
  if (!services.length) return h('p', { class: 'muted' }, 'ยังไม่มีบริการสปาให้จอง');

  const svc = selectOf(services.map((s) => ({ value: s.service_id, label: `${s.service_name} · ${s.duration_minutes} นาที · ${money(s.price)}` })), 'เลือกบริการ');
  const date = dateInput(addDaysISO(todayISO(), 1));
  const note = noteInput();
  const err = errorBox();
  const slotsBox = h('div', { class: 'slots', 'aria-live': 'polite' });
  const confirmBtn = h('button', { type: 'submit', class: 'btn btn-primary', disabled: true }, 'ยืนยันการจอง');
  const picked = h('p', { class: 'picked muted' }, 'ยังไม่ได้เลือกเวลา');
  let pick = null;

  async function search(keepError = false) {
    if (!keepError) showErr(err, '');
    pick = null; confirmBtn.disabled = true; picked.textContent = 'ยังไม่ได้เลือกเวลา';
    if (!svc.value || !date.value) { showErr(err, 'กรุณาเลือกบริการและวันที่'); return; }
    slotsBox.replaceChildren(h('p', { class: 'muted' }, 'กำลังค้นหาเวลาว่าง…'));
    const { data, error: e } = await sb.rpc('spa_available_slots', { p_service_id: svc.value, p_date: date.value });
    if (e) { slotsBox.replaceChildren(); showErr(err, friendlyError(e)); return; }
    if (!data.length) { slotsBox.replaceChildren(h('p', { class: 'muted' }, 'วันนี้ไม่มีเวลาว่างสำหรับบริการนี้ ลองเลือกวันอื่น')); return; }
    const groups = new Map();
    data.forEach((r) => {
      if (!groups.has(r.therapist_id)) groups.set(r.therapist_id, { name: r.therapist_name, slots: [] });
      groups.get(r.therapist_id).slots.push(r);
    });
    slotsBox.replaceChildren(...[...groups].map(([id, g]) => h('div', { class: 'slot-group' },
      h('h3', {}, g.name),
      h('div', { class: 'slot-list' }, g.slots.map((r) => h('button', {
        type: 'button', class: 'slot', 'aria-pressed': 'false',
        onclick: (e2) => {
          slotsBox.querySelectorAll('.slot').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
          e2.currentTarget.classList.add('on'); e2.currentTarget.setAttribute('aria-pressed', 'true');
          pick = { id, start: r.slot_start };
          picked.textContent = `เลือกแล้ว: ${g.name} · ${fmtDate(date.value)} · ${fmtTime(r.slot_start)}–${fmtTime(r.slot_end)} น.`;
          confirmBtn.disabled = false;
        },
      }, fmtTime(r.slot_start)))))));
  }

  const form = h('form', { class: 'book-form', onsubmit: async (e) => {
    e.preventDefault();
    if (!pick) return;
    confirmBtn.disabled = true; showErr(err, '');
    const { data, error: e2 } = await sb.rpc('book_spa', {
      p_service_id: svc.value, p_therapist_id: pick.id, p_date: date.value, p_start: pick.start, p_note: note.value || null });
    if (e2) { showErr(err, friendlyError(e2)); search(true); return; } // รีเฟรชเวลาว่างแต่คงข้อความผิดพลาดไว้
    done(data);
  } },
    h('div', { class: 'row2' }, field('บริการ', svc), field('วันที่', date)),
    h('button', { type: 'button', class: 'btn', onclick: () => search() }, 'ดูเวลาว่าง'),
    slotsBox, picked, field('หมายเหตุถึงร้าน', note), err, h('div', { class: 'form-actions' }, confirmBtn));
  return form;
}

async function carPanel(done) {
  const cars = await loadAvailableCars();
  if (!cars.length) return h('p', { class: 'muted' }, 'ตอนนี้ยังไม่มีรถพร้อมให้ทดลองขับ');

  let vin = null;
  const date = dateInput(addDaysISO(todayISO(), 1));
  const time = selectOf(timeOptions(10, 17, 60).map((t) => ({ value: t, label: `${t} น.` })));
  const note = noteInput();
  const err = errorBox();
  const btn = h('button', { type: 'submit', class: 'btn btn-primary', disabled: true }, 'ยืนยันการจองทดลองขับ');
  const list = h('div', { class: 'pick-grid', role: 'radiogroup', 'aria-label': 'เลือกรถ' }, cars.map((c) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': 'false', class: 'pick',
    onclick: (e) => {
      list.querySelectorAll('.pick').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-checked', 'false'); });
      e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-checked', 'true');
      vin = c.vin; btn.disabled = false;
    },
  }, h('b', {}, c.model_name), h('span', { class: 'muted' }, `${c.engine_type} · …${c.vin.slice(-4)}`))));

  return h('form', { class: 'book-form', onsubmit: async (e) => {
    e.preventDefault();
    if (!vin) return;
    btn.disabled = true; showErr(err, '');
    const { data, error: e2 } = await sb.rpc('book_car_test_drive', { p_vin: vin, p_date: date.value, p_start: time.value, p_note: note.value || null });
    if (e2) { showErr(err, friendlyError(e2)); btn.disabled = false; return; }
    done(data);
  } },
    h('p', { class: 'muted' }, 'ทดลองขับรอบละ 1 ชั่วโมง เริ่มได้ตั้งแต่ 10:00 ถึง 17:00 น. เลือกรถที่สนใจ แล้วเลือกวันและรอบ'),
    list, h('div', { class: 'row2' }, field('วันที่', date), field('รอบเวลา', time)),
    field('หมายเหตุถึงที่ปรึกษาขาย', note), err, h('div', { class: 'form-actions' }, btn));
}

async function gymPanel(done) {
  const branches = await loadGymBranches();
  if (!branches.length) return h('p', { class: 'muted' }, 'ยังไม่มีสาขายิมให้จอง');
  const branch = selectOf(branches, 'เลือกสาขา');
  const date = dateInput(addDaysISO(todayISO(), 1));
  const time = selectOf(timeOptions(6, 20, 60).map((t) => ({ value: t, label: `${t} น.` })));
  const note = noteInput();
  const err = errorBox();
  const btn = submitButton('ยืนยันการจองทดลองเข้ายิม');
  return h('form', { class: 'book-form', onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true; showErr(err, '');
    const { data, error } = await sb.rpc('book_gym_trial', { p_branch: branch.value, p_date: date.value, p_start: time.value, p_note: note.value || null });
    btn.disabled = false;
    if (error) { showErr(err, friendlyError(error)); return; }
    done(data);
  } },
    h('p', { class: 'muted' }, 'ทดลองเข้าใช้ยิมรอบละ 1 ชั่วโมง (06:00–21:00 น.) ถือตั๋วไปแสดงที่เคาน์เตอร์สาขา มีตั๋วที่รอใช้งานได้ครั้งละ 1 ใบ'),
    field('สาขา', branch), h('div', { class: 'row2' }, field('วันที่', date), field('รอบเวลา', time)),
    field('หมายเหตุถึงเจ้าหน้าที่', note), err, h('div', { class: 'form-actions' }, btn));
}

export async function renderBook(root, ctx) {
  const panel = h('div', { class: 'panel' });
  const tabs = h('div', { class: 'tabs tabs-3', role: 'tablist' });
  const defs = [['spa', 'จองคิวสปา', spaPanel], ['car', 'ทดลองขับรถหรู', carPanel], ['gym', 'ทดลองเข้ายิม', gymPanel]];
  let current = 'spa';

  async function show(key) {
    current = key;
    tabs.querySelectorAll('.tab').forEach((t) => { const on = t.dataset.key === key; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); });
    panel.className = `panel mod-${key}`;
    panel.replaceChildren(h('p', { class: 'muted' }, 'กำลังโหลด…'));
    try {
      const done = (ticket) => panel.replaceChildren(successCard(ticket, () => show(current)));
      const def = defs.find((d) => d[0] === key);
      panel.replaceChildren(await def[2](done));
    } catch (e) {
      panel.replaceChildren(h('p', { class: 'form-error' }, `โหลดข้อมูลไม่สำเร็จ: ${friendlyError(e)}`));
    }
  }
  defs.forEach(([key, label]) => tabs.append(h('button', {
    type: 'button', role: 'tab', class: 'tab', 'data-key': key, onclick: () => show(key) }, label)));

  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'จองบริการ'),
      h('p', { class: 'muted' }, 'เลือกบริการ วัน และเวลาที่สะดวก ระบบจะออกตั๋วให้ทันที แล้วเจ้าหน้าที่จะยืนยันให้ภายหลัง')),
      h('button', { type: 'button', class: 'btn', onclick: () => document.dispatchEvent(new CustomEvent('open-assistant')) }, '💬 ให้ผู้ช่วยจองให้')),
    ...(ctx.profile ? [] : [h('p', { class: 'form-error' }, 'ไม่พบข้อมูลบัญชีของคุณในระบบ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่')]),
    tabs, panel);
  await show('spa');
}

// ---------- ตั๋วและประวัติของฉัน ----------
// ประวัติตั๋ว: เรียง/กรองตามวัน เดือน ปี และแบ่งหน้า
function history(tickets, reload) {
  const keyOf = (t) => `${bkkKey(t.scheduled_date).slice(0, 10)} ${t.start_time ?? '00:00:00'}`;
  const view = newView('desc', 5);
  const list = h('div', { class: 'tickets' });
  const pagerHost = h('div', { class: 'pager-host' });
  const dc = dateControls(view, yearsOf(tickets, keyOf), () => draw());
  const sec = h('section', { class: 'history' }, h('h2', { class: 'sec-title' }, `ประวัติ (${tickets.length})`), dc, list, pagerHost);
  function draw() {
    const res = applyView(tickets, view, keyOf);
    list.replaceChildren(...(res.items.length ? res.items.map((t) => ticketCard(t, reload)) : [h('p', { class: 'muted' }, 'ไม่พบตั๋วตามตัวกรองนี้')]));
    dc.sync();
    pagerHost.replaceChildren(pagerNode(view, res, draw, sec));
  }
  draw();
  return sec;
}

export async function renderMy(root, ctx) {
  root.replaceChildren(h('p', { class: 'muted' }, 'กำลังโหลดตั๋วของคุณ…'));
  const uid = ctx.profile?.user_id;
  if (uid == null) { root.replaceChildren(h('p', { class: 'form-error' }, 'ไม่พบข้อมูลบัญชีของคุณในระบบ')); return; }

  // สมาชิกกลาง (members) 1 คน ใช้ได้ทั้ง 3 ธุรกิจ: การสมัครยิม/คำสั่งซื้อรถอ่านจากวิวที่กรองตามสมาชิกแล้ว
  const mid = ctx.profile?.member_id;
  const none = { data: [], error: null };
  const [tk, subs, orders] = await Promise.all([
    sb.from('booking_tickets').select('*').eq('customer_id', uid).order('scheduled_date', { ascending: false }).order('start_time', { ascending: false }).limit(100),
    mid == null ? none : sb.from('v_gym_subscription_detail').select('subscription_id,start_date,end_date,subscription_status,package_name').eq('member_id', mid).order('start_date', { ascending: false }),
    mid == null ? none : sb.from('v_car_order_detail').select('order_id,order_date,order_status,model_name').eq('member_id', mid).order('order_date', { ascending: false }),
  ]);
  if (tk.error) { root.replaceChildren(h('p', { class: 'form-error' }, `โหลดตั๋วไม่สำเร็จ: ${friendlyError(tk.error)}`)); return; }

  const reload = () => renderMy(root, ctx);
  const upcoming = tk.data.filter((t) => ['pending', 'confirmed'].includes(t.status) && isFutureBkk(t.scheduled_date, t.start_time)).reverse();
  const past = tk.data.filter((t) => !upcoming.includes(t));

  const mini = (title, rows, cols) => rows?.length ? h('section', { class: 'card' }, h('h3', {}, title),
    h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl tbl-tight' },
      h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c[0])))),
      h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', {}, c[1](r))))))))) : null;
  const chip = (v) => h('span', { class: `chip chip-${v}` }, statusLabel[v] ?? v);

  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'ตั๋วและประวัติของฉัน'),
      h('p', { class: 'muted' }, 'ตั๋วที่จองไว้ พร้อมรหัสสำหรับแสดงกับเจ้าหน้าที่ ยกเลิกเองได้ก่อนถึงเวลานัด'))),
    h('section', {}, h('h2', { class: 'sec-title' }, `ตั๋วที่กำลังจะถึง (${upcoming.length})`),
      upcoming.length
        ? h('div', { class: 'tickets' }, upcoming.map((t) => ticketCard(t, reload)))
        : h('p', { class: 'muted' }, ['ยังไม่มีตั๋วที่รอใช้งาน ', h('a', { href: '#/book' }, 'จองบริการ')])),
    ...(past.length ? [history(past, reload)] : []),
    h('div', { class: 'grid' },
      mini('สมาชิกยิมของฉัน', subs.data, [['แพ็กเกจ', (r) => r.package_name ?? '–'], ['เริ่ม', (r) => fmtDate(r.start_date)], ['สิ้นสุด', (r) => fmtDate(r.end_date)], ['สถานะ', (r) => chip(r.subscription_status)]]),
      mini('คำสั่งซื้อรถของฉัน', orders.data, [['รุ่น', (r) => r.model_name ?? '–'], ['วันที่สั่ง', (r) => fmtDate(r.order_date)], ['สถานะ', (r) => chip(r.order_status)]])));
}
