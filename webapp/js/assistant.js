// แชทบอท "ผู้ช่วยจอง": จองสปา / ทดลองขับรถหรู / ทดลองเข้ายิม และดู-ยกเลิกตั๋ว
// ไม่ใช้ AI สร้างคำตอบ: ตีความข้อความด้วยกฎ (botlogic.js) แล้วเรียกฟังก์ชันจองตัวเดียวกับหน้า "จองบริการ"
// ทุกการจองต้องกด/พิมพ์ "ยืนยัน" ก่อน และฐานข้อมูลตรวจเงื่อนไขซ้ำทั้งหมด (เวลาว่าง จองซ้อน โควตา)
import { sb } from './supabase.js';
import { h, money, fmtDate, fmtTime, friendlyError, ticketStatusLabel, todayISO, addDaysISO, isFutureBkk, timeOptions } from './ui.js';
import { BRANCHES } from './schema.js';
import { parseDate, parseTime, detectIntent, isYes, isNo, isReset, isHelp, matchItem, hintMatch, findTicketCode } from './botlogic.js';

const MAX_DAYS = 90;
const MAX_NOTE = 500;
const FLOW_NAME = { spa: 'จองคิวสปา', car: 'ทดลองขับรถหรู', gym: 'ทดลองเข้ายิม' };
const sessions = new Map(); // เก็บบทสนทนาต่อผู้ใช้ ไม่หายเมื่อเปลี่ยนหน้า
let offOpen = null;

const shortDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('th-TH-u-ca-gregory', { weekday: 'short', day: 'numeric', month: 'short' });
const fullDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('th-TH-u-ca-gregory', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export function mountAssistant(ctx) {
  const profile = ctx.profile;
  const sid = String(profile?.user_id ?? 'anon');
  if (!sessions.has(sid)) sessions.set(sid, { messages: [], replies: [], flow: null, slots: {}, step: null, cache: {}, opened: false, busy: false });
  const S = sessions.get(sid);

  // ---------- โครงหน้าต่างแชท ----------
  const log = h('div', { class: 'bot-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'บทสนทนากับผู้ช่วยจอง' });
  const replies = h('div', { class: 'bot-replies', 'aria-label': 'ตัวเลือกตอบกลับ' });
  const input = h('input', { type: 'text', class: 'bot-input', placeholder: 'พิมพ์ได้ เช่น “อยากนวดพรุ่งนี้บ่ายสอง”', maxlength: MAX_NOTE, autocomplete: 'off', 'aria-label': 'พิมพ์ข้อความถึงผู้ช่วยจอง' });
  const sendBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'ส่ง');
  const panel = h('section', { class: 'bot-panel', role: 'dialog', 'aria-label': 'ผู้ช่วยจอง', hidden: true },
    h('header', { class: 'bot-head' },
      h('div', {}, h('b', {}, 'ผู้ช่วยจอง'), h('small', {}, 'สปา · ทดลองขับรถ · ทดลองเข้ายิม')),
      h('div', { class: 'bot-head-actions' },
        h('button', { type: 'button', class: 'bot-icon', 'aria-label': 'เริ่มคุยใหม่', title: 'เริ่มคุยใหม่', onclick: () => resetAll(true) }, '↺'),
        h('button', { type: 'button', class: 'bot-icon', 'aria-label': 'ปิดหน้าต่างแชท', title: 'ปิด', onclick: () => toggle(false) }, '×'))),
    log, replies,
    h('form', { class: 'bot-form', onsubmit: (e) => { e.preventDefault(); const t = input.value.trim(); if (t) { input.value = ''; onText(t); } } }, input, sendBtn));
  const fab = h('button', { type: 'button', class: 'bot-fab', 'aria-expanded': 'false', onclick: () => toggle(panel.hidden) }, h('span', { 'aria-hidden': 'true' }, '💬'), ' ผู้ช่วยจอง');
  const root = h('div', { class: 'assistant' }, panel, fab);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggle(false); fab.focus(); } });
  if (offOpen) document.removeEventListener('open-assistant', offOpen);
  offOpen = () => toggle(true);
  document.addEventListener('open-assistant', offOpen);

  function toggle(open) {
    panel.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    fab.classList.toggle('on', open);
    if (open) {
      if (!S.opened) { S.opened = true; greet(); }
      render();
      input.focus();
    }
  }

  // ---------- แสดงผล ----------
  function render() {
    log.replaceChildren(...S.messages.map((m) => h('div', { class: `bot-msg bot-${m.from}` }, h('div', { class: 'bot-bubble' }, m.text ? h('p', {}, m.text) : null, m.node ?? null))));
    if (S.busy) log.append(h('div', { class: 'bot-msg bot-bot' }, h('div', { class: 'bot-bubble bot-typing', 'aria-label': 'กำลังพิมพ์' }, '…')));
    replies.replaceChildren(...(S.busy ? [] : S.replies.map((r) => h('button', { type: 'button', class: `bot-chip${r.kind ? ` ${r.kind}` : ''}`, onclick: () => r.run() }, r.label))));
    log.scrollTop = log.scrollHeight;
  }
  function say(text, rep = [], node = null) { S.messages.push({ from: 'bot', text, node }); S.replies = rep; render(); }
  function me(text) { S.messages.push({ from: 'me', text }); render(); }
  function busy(on) { S.busy = on; sendBtn.disabled = on; render(); }
  const chip = (label, run, kind) => ({ label, run, kind });

  // ---------- เริ่ม/รีเซ็ต ----------
  function clearFlow() { S.flow = null; S.slots = {}; S.step = null; S.cancelTicket = null; S.hint = null; }
  function resetAll(announce) { clearFlow(); S.cache = {}; if (announce) { me('เริ่มใหม่'); } menu(announce ? 'เริ่มใหม่แล้ว ต้องการทำอะไรต่อ?' : null); }

  function menuReplies() {
    return [chip('จองคิวสปา', () => start('spa', 'จองคิวสปา')), chip('ทดลองขับรถหรู', () => start('car', 'ทดลองขับรถหรู')),
      chip('ทดลองเข้ายิม', () => start('gym', 'ทดลองเข้ายิม')), chip('ตั๋วของฉัน', () => { me('ตั๋วของฉัน'); showTickets(); })];
  }
  function menu(prefix) { say(prefix ?? 'ต้องการให้ช่วยอะไรดี?', menuReplies()); }
  function greet() {
    if (!profile) { say('ไม่พบข้อมูลบัญชีของคุณในระบบ จึงยังจองให้ไม่ได้ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่'); return; }
    say(`สวัสดี คุณ${profile.full_name} ผมช่วยจองคิวสปา ทดลองขับรถหรู และทดลองเข้ายิมได้ จะเลือกด้านล่างหรือพิมพ์บอกเลยก็ได้ เช่น “อยากนวดพรุ่งนี้บ่ายสอง”`, menuReplies());
  }

  function start(flow, label) {
    if (label) me(label);
    clearFlow(); S.flow = flow;
    return next();
  }

  // ---------- ตรวจวัน/เวลา ----------
  function checkDate(iso) {
    const today = todayISO();
    if (iso < today) return 'วันที่นั้นผ่านไปแล้ว';
    if (iso > addDaysISO(today, MAX_DAYS)) return `จองล่วงหน้าได้ไม่เกิน ${MAX_DAYS} วัน`;
    return null;
  }

  // ---------- ขั้นตอนของแต่ละบริการ ----------
  async function loadOnce(key, fn) { if (!S.cache[key]) S.cache[key] = await fn(); return S.cache[key]; }

  async function next(prefix) {
    const f = S.flow, s = S.slots;
    if (!f) return menu(prefix);
    try {
      if (f === 'spa') {
        if (!s.service) return await askService(prefix);
        if (!s.date) return askDate(prefix);
        if (!s.slot) return await askSlot(prefix);
      } else if (f === 'car') {
        if (!s.car) return await askCar(prefix);
        if (!s.date) return askDate(prefix);
        if (!s.time) return askTime(prefix, 10, 17);
      } else if (f === 'gym') {
        if (!s.branch) return askBranch(prefix);
        if (!s.date) return askDate(prefix);
        if (!s.time) return askTime(prefix, 6, 20);
      }
      return askConfirm(prefix);
    } catch (e) {
      busy(false);
      say(`ขออภัย โหลดข้อมูลไม่สำเร็จ: ${friendlyError(e)}`, [chip('ลองอีกครั้ง', () => next()), chip('เริ่มใหม่', () => resetAll(true))]);
    }
  }
  const back = () => chip('เริ่มใหม่', () => resetAll(true), 'quiet');
  const withPrefix = (prefix, text) => (prefix ? `${prefix}\n${text}` : text);

  async function askService(prefix) {
    S.step = 'service';
    busy(true);
    const services = await loadOnce('services', async () => {
      const { data, error } = await sb.from('services').select('service_id,service_name,duration_minutes,price').order('service_id');
      if (error) throw error;
      return data;
    });
    busy(false);
    if (!services.length) { say('ตอนนี้ยังไม่มีบริการสปาให้จอง', [back()]); return; }
    const hit = S.hint && hintMatch(S.hint, services, (x) => x.service_name);
    S.hint = null;
    if (hit) { S.slots.service = hit; return next(prefix); }
    say(withPrefix(prefix, 'อยากได้บริการไหน?'), [...services.map((x) => chip(`${x.service_name} · ${x.duration_minutes} นาที · ${money(x.price)}`, () => pick('service', x, x.service_name))), back()]);
  }

  async function askCar(prefix) {
    S.step = 'car';
    busy(true);
    const cars = await loadOnce('cars', async () => {
      const { data, error } = await sb.from('cars').select('vin,model_name,engine_type').eq('status', 'available').order('model_name');
      if (error) throw error;
      return data;
    });
    busy(false);
    if (!cars.length) { say('ตอนนี้ยังไม่มีรถพร้อมให้ทดลองขับ', [back()]); return; }
    const hit = S.hint && hintMatch(S.hint, cars, (c) => c.model_name);
    S.hint = null;
    if (hit) { S.slots.car = hit; return next(prefix); }
    say(withPrefix(prefix, 'สนใจทดลองขับคันไหน?'), [...cars.map((c) => chip(`${c.model_name} (${c.engine_type})`, () => pick('car', c, c.model_name))), back()]);
  }

  function askBranch(prefix) {
    S.step = 'branch';
    say(withPrefix(prefix, 'จะเข้าทดลองที่สาขาไหน?'), [...BRANCHES.map((b) => chip(b.label, () => pick('branch', b, b.label))), back()]);
  }

  function askDate(prefix) {
    S.step = 'date';
    const today = todayISO();
    const days = [0, 1, 2, 3, 4].map((n) => addDaysISO(today, n));
    const names = ['วันนี้', 'พรุ่งนี้', 'มะรืนนี้'];
    say(withPrefix(prefix, 'สะดวกวันไหน? เลือกด้านล่างหรือพิมพ์เอง เช่น “25/12” “วันศุกร์” “อีก 5 วัน”'),
      [...days.map((d, i) => chip(`${names[i] ?? shortDate(d)} (${shortDate(d)})`, () => pick('date', d, `${names[i] ?? shortDate(d)} ${shortDate(d)}`))), back()]);
  }

  const TIME_RANGE = { car: [10, 17], gym: [6, 20] };
  function checkTime(hhmm) {
    const [from, to] = TIME_RANGE[S.flow] ?? [0, 23];
    const [hh, mm] = hhmm.split(':').map(Number);
    if (mm !== 0 || hh < from || hh > to) return `รอบทดลองเริ่มได้ตั้งแต่ ${String(from).padStart(2, '0')}:00 ถึง ${String(to).padStart(2, '0')}:00 น. (ต้นชั่วโมงตรง) ${hhmm} น. ไม่ตรงรอบ`;
    return null;
  }
  function askTime(prefix, from, to) {
    S.step = 'time';
    const opts = timeOptions(from, to, 60);
    say(withPrefix(prefix, `รอบเวลาไหน? (รอบละ 1 ชั่วโมง ${opts[0]}–${String(to + 1).padStart(2, '0')}:00 น.) พิมพ์เองได้ เช่น “บ่าย 2 โมง”`),
      [...opts.map((t) => chip(`${t} น.`, () => pick('time', t, `${t} น.`))), back()]);
  }

  async function askSlot(prefix) {
    S.step = 'slot';
    const s = S.slots;
    busy(true);
    const ckey = `slots:${s.service.service_id}:${s.date}`;
    const all = await loadOnce(ckey, async () => {
      const { data, error } = await sb.rpc('spa_available_slots', { p_service_id: s.service.service_id, p_date: s.date });
      if (error) throw error;
      return data;
    });
    busy(false);
    if (!all.length) {
      const d = s.date;
      s.date = null; delete S.cache[ckey];
      return askDate(`${fullDate(d)} ไม่มีเวลาว่างสำหรับ ${s.service.service_name} ลองเลือกวันอื่น`);
    }
    let list = all, note = '';
    if (s.prefTime) {
      const f = all.filter((r) => fmtTime(r.slot_start) === s.prefTime);
      if (f.length) list = f; else note = `เวลา ${s.prefTime} น. ไม่ว่าง จึงแสดงเวลาอื่นแทน\n`;
    }
    if (s.prefTherapist) {
      const f = list.filter((r) => r.therapist_name.toLowerCase().includes(s.prefTherapist.toLowerCase()));
      if (f.length) list = f;
    }
    const sorted = [...list].sort((a, b) => String(a.slot_start).localeCompare(String(b.slot_start)) || a.therapist_name.localeCompare(b.therapist_name, 'th'));
    const shown = sorted.slice(0, 10);
    const more = sorted.length > shown.length ? `\nแสดง ${shown.length} จาก ${sorted.length} ช่วง พิมพ์เวลา (เช่น 15:00) หรือชื่อพนักงานเพื่อกรองได้` : '';
    say(withPrefix(prefix, `${note}${fullDate(s.date)}\nเวลาว่างสำหรับ ${s.service.service_name} เลือกช่วงที่ต้องการ${more}`),
      [...shown.map((r) => chip(`${r.therapist_name} · ${fmtTime(r.slot_start)}`, () => pick('slot', r, `${r.therapist_name} ${fmtTime(r.slot_start)}`))),
        chip('เปลี่ยนวัน', () => { me('เปลี่ยนวัน'); S.slots.date = null; S.slots.prefTime = null; next(); }, 'quiet'), back()]);
  }

  // ---------- สรุปและยืนยัน ----------
  function summary() {
    const s = S.slots;
    const rows = [];
    if (S.flow === 'spa') rows.push(['บริการ', `${s.service.service_name} (${s.service.duration_minutes} นาที · ${money(s.service.price)})`], ['พนักงาน', s.slot.therapist_name], ['วันที่', fullDate(s.date)], ['เวลา', `${fmtTime(s.slot.slot_start)}–${fmtTime(s.slot.slot_end)} น.`]);
    if (S.flow === 'car') rows.push(['รถ', `${s.car.model_name} (${s.car.engine_type})`], ['วันที่', fullDate(s.date)], ['เวลา', `${s.time}–${String(Number(s.time.slice(0, 2)) + 1).padStart(2, '0')}:00 น.`]);
    if (S.flow === 'gym') rows.push(['สาขา', s.branch.label], ['วันที่', fullDate(s.date)], ['เวลา', `${s.time}–${String(Number(s.time.slice(0, 2)) + 1).padStart(2, '0')}:00 น.`]);
    if (s.note) rows.push(['หมายเหตุ', s.note]);
    return h('dl', { class: 'bot-sum' }, rows.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
  }
  function askConfirm(prefix) {
    S.step = 'confirm';
    say(withPrefix(prefix, `ตรวจสอบรายละเอียด (${FLOW_NAME[S.flow]}) ถ้าถูกต้องกดยืนยัน หรือพิมพ์หมายเหตุถึงร้านเพิ่มได้`), [
      chip('ยืนยันการจอง', () => { me('ยืนยันการจอง'); book(); }, 'primary'),
      chip('เปลี่ยนวัน', () => { me('เปลี่ยนวัน'); changeDate(); }, 'quiet'),
      chip('เปลี่ยนเวลา', () => { me('เปลี่ยนเวลา'); changeTime(); }, 'quiet'), back()], summary());
  }
  function changeDate() { S.slots.date = null; S.slots.slot = null; S.slots.time = null; S.slots.prefTime = null; next(); }
  function changeTime() { S.slots.slot = null; S.slots.time = null; S.slots.prefTime = null; next(); }

  async function book() {
    const s = S.slots, f = S.flow;
    busy(true);
    let res;
    if (f === 'spa') res = await sb.rpc('book_spa', { p_service_id: s.service.service_id, p_therapist_id: s.slot.therapist_id, p_date: s.date, p_start: s.slot.slot_start, p_note: s.note || null });
    if (f === 'car') res = await sb.rpc('book_car_test_drive', { p_vin: s.car.vin, p_date: s.date, p_start: s.time, p_note: s.note || null });
    if (f === 'gym') res = await sb.rpc('book_gym_trial', { p_branch: s.branch.value, p_date: s.date, p_start: s.time, p_note: s.note || null });
    busy(false);
    if (res.error) {
      const msg = friendlyError(res.error);
      for (const k of Object.keys(S.cache)) if (k.startsWith('slots:')) delete S.cache[k]; // เวลาว่างอาจเปลี่ยนแล้ว
      if (/ตั๋ว/.test(msg)) { say(`จองไม่สำเร็จ: ${msg}`, [chip('ตั๋วของฉัน', () => { me('ตั๋วของฉัน'); showTickets(); }), back()]); clearFlow(); return; }
      S.slots.slot = null; S.slots.time = null;
      return next(`จองไม่สำเร็จ: ${msg}`);
    }
    const t = res.data;
    clearFlow();
    say('จองสำเร็จแล้ว เก็บรหัสตั๋วนี้ไว้แสดงกับเจ้าหน้าที่ เมื่อเจ้าหน้าที่ยืนยันแล้วสถานะจะเปลี่ยนเป็น “ยืนยันแล้ว”',
      [chip('จองเพิ่ม', () => menu()), chip('ตั๋วของฉัน', () => { me('ตั๋วของฉัน'); showTickets(); })], ticketNode(t));
  }
  function ticketNode(t) {
    return h('div', { class: `bot-ticket mod-${t.module}` }, h('code', {}, t.ticket_code), h('b', {}, t.title),
      h('span', {}, `${fmtDate(t.scheduled_date)} · ${fmtTime(t.start_time)}–${fmtTime(t.end_time)} น.`),
      h('span', { class: `chip chip-${t.status}` }, ticketStatusLabel[t.status] ?? t.status));
  }

  // ---------- ตั๋วของฉัน / ยกเลิก ----------
  async function myUpcoming() {
    const { data, error } = await sb.from('booking_tickets').select('*').eq('customer_id', profile.user_id).in('status', ['pending', 'confirmed']).order('scheduled_date').order('start_time').limit(50);
    if (error) throw error;
    return data.filter((t) => isFutureBkk(t.scheduled_date, t.start_time));
  }
  async function showTickets(forCancel = false) {
    clearFlow();
    if (!profile) return greet();
    busy(true);
    let list;
    try { list = await myUpcoming(); } catch (e) { busy(false); say(`ขออภัย โหลดตั๋วไม่สำเร็จ: ${friendlyError(e)}`, menuReplies()); return; }
    busy(false);
    S.cache.myTickets = list;
    if (!list.length) { say('ตอนนี้ไม่มีตั๋วที่รอใช้งาน อยากจองอะไรไหม?', menuReplies()); return; }
    const node = h('div', { class: 'bot-tickets' }, list.slice(0, 8).map(ticketNode));
    const more = list.length > 8 ? ` (แสดง 8 ใบแรกจาก ${list.length} ใบ ดูทั้งหมดที่เมนู “ตั๋วและประวัติของฉัน”)` : '';
    say(`${forCancel ? 'ต้องการยกเลิกใบไหน?' : `ตั๋วที่กำลังจะถึง ${list.length} ใบ`}${more}`,
      [...list.slice(0, 6).map((t) => chip(`ยกเลิก ${t.ticket_code}`, () => { me(`ยกเลิก ${t.ticket_code}`); askCancel(t); }, 'danger')), ...menuReplies()], node);
  }
  function askCancel(t) {
    clearFlow(); S.step = 'cancelConfirm'; S.cancelTicket = t;
    say(`ยกเลิกตั๋ว ${t.ticket_code} (${t.title} · ${fmtDate(t.scheduled_date)} ${fmtTime(t.start_time)} น.) ใช่ไหม?`,
      [chip('ยืนยันยกเลิก', () => { me('ยืนยันยกเลิก'); doCancel(); }, 'danger'), chip('ไม่ยกเลิก', () => { me('ไม่ยกเลิก'); clearFlow(); menu('ไม่ยกเลิกแล้ว ต้องการทำอะไรต่อ?'); }, 'quiet')]);
  }
  async function doCancel() {
    const t = S.cancelTicket;
    busy(true);
    const { error } = await sb.rpc('cancel_ticket', { p_ticket_id: t.ticket_id });
    busy(false);
    clearFlow();
    if (error) { say(`ยกเลิกไม่สำเร็จ: ${friendlyError(error)}`, menuReplies()); return; }
    say(`ยกเลิกตั๋ว ${t.ticket_code} เรียบร้อยแล้ว`, menuReplies());
  }

  // ---------- เลือกค่าจากปุ่ม ----------
  function pick(slot, value, label) {
    me(label);
    if (slot === 'date') {
      const bad = checkDate(value);
      if (bad) return next(bad);
    }
    S.slots[slot] = value;
    if (slot === 'date' || slot === 'service') { S.slots.slot = null; }
    next();
  }

  // ---------- ข้อความที่พิมพ์ ----------
  async function onText(text) {
    me(text);
    if (!profile) return greet();
    const today = todayISO();

    if (S.step === 'cancelConfirm') {
      if (isYes(text) || /ยืนยัน/.test(text)) return doCancel();
      if (isNo(text)) { clearFlow(); return menu('ไม่ยกเลิกแล้ว ต้องการทำอะไรต่อ?'); }
    }
    if (isReset(text)) return resetAll(false);

    const intent = detectIntent(text);
    if (intent === 'cancel') {
      const code = findTicketCode(text);
      if (code) {
        busy(true);
        let list; try { list = S.cache.myTickets ?? await myUpcoming(); } catch (e) { busy(false); return say(`ขออภัย โหลดตั๋วไม่สำเร็จ: ${friendlyError(e)}`, menuReplies()); }
        busy(false);
        const t = list.find((x) => x.ticket_code === code) ?? (await myUpcoming().catch(() => [])).find((x) => x.ticket_code === code);
        return t ? askCancel(t) : say(`ไม่พบตั๋ว ${code} ในตั๋วที่รอใช้งานของคุณ`, menuReplies());
      }
      if (S.flow) return resetAll(false); // "ยกเลิก" ระหว่างจอง = เลิกการจองที่กำลังทำ
      return showTickets(true);
    }
    if (intent === 'tickets') return showTickets();

    if (S.step === 'confirm' && isYes(text)) return book();
    if (S.step === 'confirm' && isNo(text)) return say('ต้องการแก้ไขอะไร?', [chip('เปลี่ยนวัน', () => { me('เปลี่ยนวัน'); changeDate(); }), chip('เปลี่ยนเวลา', () => { me('เปลี่ยนเวลา'); changeTime(); }), back()]);

    // เริ่ม/สลับบริการจากคำสำคัญ
    // (ขั้นยืนยัน: คำอย่าง "รถ" ในหมายเหตุไม่ใช่การสลับบริการ ใช้ปุ่ม "เริ่มใหม่" แทน)
    if (['spa', 'car', 'gym'].includes(intent) && S.flow !== intent && S.step !== 'confirm') { clearFlow(); S.flow = intent; S.hint = text.toLowerCase(); }

    const d = parseDate(text, today), t = parseTime(text);
    let prefix = null;
    if (d) { const bad = checkDate(d); if (bad) prefix = `${bad} กรุณาเลือกวันใหม่`; else if (S.flow) { S.slots.date = d; S.slots.slot = null; } }
    if (t && S.flow) {
      if (S.flow === 'spa') { S.slots.prefTime = t; S.slots.slot = null; }
      else { const bad = checkTime(t); if (bad) prefix = prefix ?? bad; else S.slots.time = t; }
    }

    // เลือกรายการด้วยชื่อ/เลขลำดับในขั้นที่กำลังรอ
    let matched = false;
    if (S.flow) {
      if (S.step === 'service') { const it = matchItem(text, S.cache.services ?? [], (x) => x.service_name); if (it) { S.slots.service = it; matched = true; } }
      if (S.step === 'car') { const it = matchItem(text, S.cache.cars ?? [], (x) => x.model_name); if (it) { S.slots.car = it; matched = true; } }
      if (S.step === 'branch') { const it = matchItem(text, BRANCHES, (x) => x.label); if (it) { S.slots.branch = it; matched = true; } }
      if (S.step === 'slot' && !intent && !t && !d) { S.slots.prefTherapist = text.trim(); S.slots.slot = null; matched = true; }
    }
    // ในขั้นรายละเอียดของรถ/ยิม พิมพ์ชื่อรถ/สาขาไปพร้อมเจตนาเริ่มต้นได้ เช่น "ทดลองขับ ferrari"
    if (S.flow === 'car' && !S.slots.car && S.cache.cars) { const it = hintMatch(text, S.cache.cars, (c) => c.model_name); if (it) S.slots.car = it; }
    if (S.flow === 'gym' && !S.slots.branch) { const it = BRANCHES.find((b) => text.includes(b.label.replace(/^สาขา/, ''))); if (it) S.slots.branch = it; }

    // ขั้นยืนยัน: ข้อความอื่นที่ไม่ใช่วัน/เวลา = หมายเหตุถึงร้าน
    if (S.step === 'confirm' && !d && !t && !(intent && intent !== 'spa' && intent !== 'car' && intent !== 'gym')) {
      if (text.length > MAX_NOTE) return say(`หมายเหตุยาวเกิน ${MAX_NOTE} ตัวอักษร`, S.replies);
      S.slots.note = text.trim();
      return askConfirm('บันทึกหมายเหตุแล้ว');
    }

    if (S.flow) return next(prefix ?? (!matched && !d && !t && !intent ? 'ขอโทษ ยังไม่เข้าใจ ลองเลือกจากปุ่มด้านล่างหรือพิมพ์ให้ชัดขึ้นอีกนิด' : null));
    if (prefix) return say(prefix, menuReplies());
    if (isHelp(text)) return say('ผมช่วยจองคิวสปา ทดลองขับรถหรู ทดลองเข้ายิม และดู/ยกเลิกตั๋วของคุณได้ ลองพิมพ์ เช่น “ทดลองขับ Ferrari วันศุกร์ 10 โมง” หรือเลือกด้านล่าง', menuReplies());
    say('ขอโทษ ผมช่วยได้เฉพาะเรื่องจองสปา ทดลองขับรถหรู ทดลองเข้ายิม และตั๋วของคุณ เลือกด้านล่างได้เลย', menuReplies());
  }

  render();
  return root;
}
