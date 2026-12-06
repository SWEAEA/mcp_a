// หน้า Chat: ถามข้อมูลด้วยภาษาธรรมชาติ -> Edge Function "chat" (LLM สร้าง SQL -> รันแบบอ่านอย่างเดียว -> สรุปคำตอบ)
import { sb } from './supabase.js';
import { h, toast } from './ui.js';

const SUGGESTIONS = [
  { kind: 'ค้นหาข้อมูล', q: 'มีบริการสปาอะไรบ้างที่ราคาเกิน 1,000 บาท' },
  { kind: 'ข้อมูลหลายส่วน', q: 'ลูกค้าคนไหนใช้จ่ายรวมสูงสุด 5 อันดับแรก ใช้ระบบอะไรบ้าง' },
  { kind: 'สรุปภาพรวม', q: 'รายได้รวมแยกตามธุรกิจ (สปา รถ ยิม) เป็นเท่าไร' },
];

function evidence(sql, columns, rows, rowCount) {
  const body = [];
  if (sql) body.push(h('p', { class: 'ev-title' }, 'คำสั่งค้นข้อมูลที่ใช้ (SQL)'), h('pre', { class: 'code' }, sql));
  if (rows?.length) {
    const cols = columns?.length ? columns : Object.keys(rows[0]);
    body.push(
      h('p', { class: 'ev-title' }, `ผลลัพธ์จากฐานข้อมูล (${rowCount ?? rows.length} แถว${rows.length < (rowCount ?? 0) ? ` แสดง ${rows.length} แถวแรก` : ''})`),
      h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl tbl-tight' },
        h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c)))),
        h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', {}, r[c] == null ? '–' : typeof r[c] === 'object' ? JSON.stringify(r[c]) : String(r[c])))))))));
  }
  if (!body.length) return null;
  return h('details', { class: 'evidence' }, h('summary', {}, 'ดูข้อมูลที่ใช้ตอบ'), body);
}

function bubble(role, text, extra) {
  return h('div', { class: `msg msg-${role}` }, h('div', { class: 'msg-body' }, text), extra || null);
}

export async function renderChat(root) {
  const list = h('div', { class: 'chat-list', 'aria-live': 'polite' });
  const input = h('textarea', { rows: 2, placeholder: 'พิมพ์คำถามเป็นภาษาไทยหรืออังกฤษ เช่น “รถรุ่นไหนมีรายได้ตัวเลือกตกแต่งสูงสุด”', 'aria-label': 'คำถาม', maxlength: 500 });
  const send = h('button', { class: 'btn btn-primary', type: 'submit' }, 'ถาม');
  const chips = h('div', { class: 'chips' }, SUGGESTIONS.map((s) => h('button', {
    type: 'button', class: 'chip-btn', onclick: () => { input.value = s.q; input.focus(); },
  }, h('b', {}, s.kind), h('span', {}, s.q))));

  const form = h('form', { class: 'chat-form', onsubmit: async (e) => {
    e.preventDefault();
    const question = input.value.trim();
    if (!question) return;
    input.value = '';
    send.disabled = true; input.disabled = true;
    list.append(bubble('user', question));
    const pending = bubble('bot', 'กำลังค้นข้อมูลให้…');
    pending.classList.add('pending');
    list.append(pending);
    pending.scrollIntoView({ block: 'end' });
    try {
      const { data, error } = await sb.functions.invoke('chat', { body: { question } });
      if (error) {
        let detail = error.message;
        try { const j = await error.context?.json?.(); if (j?.error) detail = j.error; } catch { /* ignore */ }
        throw new Error(detail);
      }
      pending.replaceWith(bubble('bot', data.answer, evidence(data.sql, data.columns, data.rows, data.row_count)));
    } catch (err) {
      pending.replaceWith(bubble('bot error', `ขออภัย ตอบคำถามนี้ไม่ได้: ${err.message}`));
      toast('ส่งคำถามไม่สำเร็จ ลองใหม่อีกครั้ง', 'err');
    } finally {
      send.disabled = false; input.disabled = false; input.focus();
      list.lastElementChild?.scrollIntoView({ block: 'end' });
    }
  } }, input, send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });

  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'ถามข้อมูลกับผู้ช่วย'),
      h('p', { class: 'muted' }, 'พิมพ์คำถามเป็นภาษาไทยหรืออังกฤษ ผู้ช่วยจะตอบจากข้อมูลจริงในระบบ และแสดงตารางข้อมูลที่ใช้ตอบให้ตรวจสอบได้ (เฉพาะผู้ดูแลระบบ)'))),
    h('div', { class: 'chat' }, list, chips, form));

  // ประวัติการสนทนาของผู้ใช้คนนี้ (chat_logs)
  const { data: logs } = await sb.from('chat_logs').select('question,answer,generated_sql,is_error,created_at')
    .order('created_at', { ascending: false }).limit(10);
  if (logs?.length) {
    list.append(h('p', { class: 'muted chat-divider' }, 'บทสนทนาก่อนหน้า'));
    [...logs].reverse().forEach((l) => {
      list.append(bubble('user', l.question), bubble(l.is_error ? 'bot error' : 'bot', l.answer ?? '', evidence(l.generated_sql)));
    });
    list.append(h('p', { class: 'muted chat-divider' }, 'เริ่มคำถามใหม่'));
  }
}
