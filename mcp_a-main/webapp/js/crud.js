// หน้าจัดการข้อมูลแบบทั่วไป (ดู / เพิ่ม / แก้ไข / ลบ) ขับเคลื่อนด้วย schema.js
import { sb } from './supabase.js';
import { h, toast, money, num, fmtDate, fmtTime, fmtDateTime, toLocalInput, friendlyError, statusLabel } from './ui.js';
import { TABLES, LOOKUPS } from './schema.js';
import { bkkKey, newView, applyView, yearsOf, dateControls, pagerNode } from './pager.js';

async function loadLookups(keys) {
  const out = {};
  await Promise.all(keys.map(async (k) => {
    const def = LOOKUPS[k];
    let q = sb.from(def.table).select(def.select);
    q = def.apply ? def.apply(q) : q;
    const { data, error } = await q.limit(1000);
    if (error) throw error;
    const options = data.map((r) => ({ value: String(r[def.value]), label: def.label(r) ?? String(r[def.value]) }));
    out[k] = { options, map: new Map(options.map((o) => [o.value, o.label])) };
  }));
  return out;
}

const MAX_ROWS = 1000;

// PK อาจเป็นหลายคอลัมน์ (เช่น tier_benefits = tier + shop_type)
const pkCols = (cfg) => (Array.isArray(cfg.pk) ? cfg.pk : [cfg.pk]);
const pkMatch = (cfg, row) => Object.fromEntries(pkCols(cfg).map((k) => [k, row[k]]));
// ค่าของคอลัมน์: ปกติอยู่ในคอลัมน์ตรง ๆ แต่บางตัวเก็บใน jsonb (items.attributes)
const valueOf = (col, row) => (col.attr ? row?.attributes?.[col.attr] : row?.[col.key]);
// ตารางรวม (orders, items, ...) แยกตามธุรกิจด้วย cfg.filter
const scoped = (cfg, q) => (cfg.filter ? q.match(cfg.filter) : q);

function cellText(col, row, lk) {
  const v = valueOf(col, row);
  if (v == null || v === '') return '–';
  switch (col.type) {
    case 'ref': return lk[col.lookup]?.map.get(String(v)) ?? String(v);
    case 'money': return money(v);
    case 'number': return num(v);
    case 'date': return fmtDate(v);
    case 'time': return fmtTime(v);
    case 'datetime': return fmtDateTime(v, col.naive);
    case 'rating': return '★'.repeat(Number(v)) + '☆'.repeat(5 - Number(v));
    default: return String(v);
  }
}

function cellNode(col, row, lk) {
  if (col.type === 'status') {
    const v = valueOf(col, row);
    return h('span', { class: `chip chip-${v}` }, statusLabel[v] ?? v ?? '–');
  }
  return cellText(col, row, lk);
}

function inputFor(col, lk, value) {
  const common = { name: col.key, id: `f_${col.key}` };
  if (col.required) common.required = true;
  if (col.type === 'textarea') return h('textarea', { ...common, rows: 3 }, value ?? '');
  if (col.type === 'ref' || col.type === 'status' || col.type === 'rating' || col.type === 'select') {
    const opts = col.type === 'ref' ? lk[col.lookup].options : col.options;
    const sel = h('select', common, !col.required || value == null || value === '' ? h('option', { value: '' }, col.required ? 'เลือก…' : '— ไม่ระบุ —') : null,
      opts.map((o) => h('option', { value: o.value }, o.label)));
    sel.value = value != null && value !== '' ? String(value) : (col.default ?? '');
    return sel;
  }
  const typeMap = { text: 'text', number: 'number', money: 'number', date: 'date', time: 'time', datetime: 'datetime-local' };
  const attrs = { ...common, type: typeMap[col.type] ?? 'text' };
  if (col.type === 'number' || col.type === 'money') { attrs.step = col.step ?? (col.type === 'money' ? '0.01' : '1'); if (col.min != null) attrs.min = col.min; if (col.max != null) attrs.max = col.max; }
  if (col.maxlength) attrs.maxlength = col.maxlength;
  if (col.minlength) attrs.minlength = col.minlength;
  const input = h('input', attrs);
  if (col.type === 'datetime') input.value = toLocalInput(value, col.naive);
  else if (col.type === 'time') input.value = value ? String(value).slice(0, 5) : '';
  else input.value = value ?? '';
  return input;
}

const isSelf = (col, ctx) => col.selfForCustomer && ctx.role === 'customer';
const selfValue = (col, ctx) => ctx.profile?.[col.selfForCustomer === true ? 'user_id' : col.selfForCustomer];

function collect(cfg, form, editing, ctx, row) {
  const payload = editing ? {} : { ...(cfg.defaults ?? {}) };
  let attrs = null; // ค่าที่ต้องเก็บใน items.attributes (jsonb) ผสมกับของเดิม
  for (const col of cfg.columns) {
    if (col.noForm) continue;
    if (editing && col.readonlyOnEdit) continue;
    if (isSelf(col, ctx)) { payload[col.key] = selfValue(col, ctx); continue; } // ลูกค้า: ผูกกับบัญชีตัวเองเสมอ
    const el = form.elements[col.key];
    let v = el.value;
    if (v === '') v = null;
    else if (col.type === 'number' || col.type === 'money' || col.type === 'rating') v = Number(v);
    else if (col.type === 'datetime') v = col.naive ? `${v}:00` : new Date(v).toISOString();
    else if (col.type === 'time' && v.length === 5) v = `${v}:00`;
    if (col.attr) {
      attrs ??= { ...(row?.attributes ?? {}) };
      if (v == null) delete attrs[col.attr]; else attrs[col.attr] = v;
    } else payload[col.key] = v;
  }
  if (attrs) payload.attributes = attrs;
  cfg.beforeSave?.(payload, editing);
  return payload;
}

function openForm(cfg, lk, row, onSaved, ctx) {
  const editing = !!row;
  const dlg = h('dialog', { class: 'dlg' });
  const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const form = h('form', { class: 'form' },
    h('h2', {}, `${editing ? 'แก้ไข' : 'เพิ่ม'} ${cfg.title}`),
    cfg.columns.filter((col) => !isSelf(col, ctx) && !col.noForm).map((col) => {
      const input = inputFor(col, lk, valueOf(col, row) ?? null);
      if (editing && col.readonlyOnEdit) input.disabled = true;
      return h('label', { class: 'field', for: `f_${col.key}` }, h('span', {}, col.label + (col.required ? ' *' : '')), input);
    }),
    err,
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => dlg.close() }, 'ยกเลิก'),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'บันทึก')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true; err.hidden = true;
    const payload = collect(cfg, form, editing, ctx, row);
    const res = editing
      ? await sb.from(cfg.table).update(payload).match(pkMatch(cfg, row)).select()
      : await sb.from(cfg.table).insert(payload).select();
    btn.disabled = false;
    if (res.error) { err.textContent = friendlyError(res.error); err.hidden = false; return; }
    if (editing && !res.data?.length) { err.textContent = 'บันทึกไม่สำเร็จ: คุณไม่มีสิทธิ์แก้ไขรายการนี้'; err.hidden = false; return; }
    dlg.close(); dlg.remove();
    toast(editing ? 'บันทึกการแก้ไขเรียบร้อย' : 'เพิ่มรายการเรียบร้อย');
    onSaved();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
}

export async function renderCrud(root, key, ctx) {
  const cfg = TABLES[key];
  root.replaceChildren(h('p', { class: 'muted' }, 'กำลังโหลดข้อมูล…'));
  // สิทธิ์ตามบทบาท (ฝั่งฐานข้อมูลบังคับใช้ซ้ำอีกชั้นด้วย RLS)
  const canCreate = cfg.acl.create.includes(ctx.role);
  const canEdit = cfg.acl.edit.includes(ctx.role);
  const canDelete = cfg.acl.del.includes(ctx.role);
  let lk, rows;
  try {
    const keys = [...new Set(cfg.columns.filter((c) => c.lookup).map((c) => c.lookup))];
    const [l, r] = await Promise.all([
      loadLookups(keys),
      scoped(cfg, sb.from(cfg.table).select('*')).order(cfg.order.col, { ascending: cfg.order.asc }).limit(MAX_ROWS),
    ]);
    if (r.error) throw r.error;
    lk = l; rows = r.data;
  } catch (e) {
    root.replaceChildren(h('p', { class: 'form-error' }, `โหลดข้อมูลไม่สำเร็จ: ${friendlyError(e)}`));
    return;
  }

  const reload = () => renderCrud(root, key, ctx);
  const tbody = h('tbody');
  const count = h('span', { class: 'muted' });
  const rowNode = (r) => {
    const cells = cfg.columns.map((c) => h('td', { class: ['money', 'number'].includes(c.type) ? 'num' : '' }, cellNode(c, r, lk)));
    if (canEdit || canDelete) {
      const editBtn = canEdit
        ? h('button', { class: 'btn btn-quiet btn-sm', onclick: () => openForm(cfg, lk, r, reload, ctx) }, 'แก้ไข')
        : null;
      const delBtn = canDelete
        ? h('button', {
            class: 'btn btn-danger btn-sm',
            onclick: async () => {
              if (!confirm('ต้องการลบรายการนี้ใช่ไหม? ลบแล้วกู้คืนไม่ได้')) return;
              const { error, data } = await sb.from(cfg.table).delete().match(pkMatch(cfg, r)).select();
              if (error) { toast(friendlyError(error), 'err'); return; }
              if (!data?.length) { toast('ลบไม่สำเร็จ: คุณไม่มีสิทธิ์ลบรายการนี้', 'err'); return; }
              toast('ลบรายการเรียบร้อย');
              reload();
            },
          }, 'ลบ')
        : null;
      cells.push(h('td', { class: 'actions' }, editBtn, delBtn));
    }
    return h('tr', {}, cells);
  };
  // ---- วันที่สำหรับเรียง/กรอง: คอลัมน์วันที่แรกของตาราง (หรือ created_at ถ้าไม่มี) ----
  const dateCol = cfg.columns.find((c) => c.type === 'date' || c.type === 'datetime')
    ?? (/created_at|_date$/.test(cfg.order.col) ? { key: cfg.order.col, type: 'datetime' } : null);
  const keyOf = dateCol ? (r) => {
    const k = bkkKey(r[dateCol.key], dateCol.naive);
    return k && r.start_time && String(r[dateCol.key]).length <= 10 ? `${k.slice(0, 10)} ${r.start_time}` : k; // วันเดียวกันเรียงตามเวลาเริ่ม
  } : null;
  const view = newView(cfg.order.asc ? 'asc' : 'desc');
  const years = keyOf ? yearsOf(rows, keyOf) : [];
  let term = '';

  const dc = keyOf ? dateControls(view, years, () => draw()) : null;
  const pagerHost = h('div', { class: 'pager-host' });
  const tableWrap = h('div', { class: 'tbl-wrap' });

  const draw = () => {
    const t = term.trim().toLowerCase();
    const matched = rows.filter((r) => !t || cfg.columns.some((c) => cellText(c, r, lk).toLowerCase().includes(t)));
    const res = applyView(matched, view, keyOf);
    count.textContent = `${res.all.length} รายการ${rows.length >= MAX_ROWS ? ` (โหลดสูงสุด ${num(MAX_ROWS)} รายการล่าสุด)` : ''}`;
    if (res.items.length) {
      tbody.replaceChildren(...res.items.map(rowNode));
    } else {
      const filtered = term || view.year || view.month || view.day;
      const msg = filtered ? 'ไม่พบรายการที่ตรงกับคำค้นหรือตัวกรอง' : canCreate ? 'ยังไม่มีข้อมูล กด “เพิ่มรายการ” เพื่อเริ่มต้น' : 'ยังไม่มีข้อมูล';
      tbody.replaceChildren(h('tr', {}, h('td', { colspan: cfg.columns.length + 1, class: 'empty' }, msg)));
    }
    dc?.sync();
    pagerHost.replaceChildren(pagerNode(view, res, draw, tableWrap));
  };
  const search = h('input', { type: 'search', class: 'search', placeholder: 'ค้นหาในตาราง', 'aria-label': 'ค้นหาในตาราง',
    oninput: (e) => { term = e.target.value; view.page = 1; draw(); } });

  tableWrap.append(h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, cfg.columns.map((c) => h('th', { class: ['money', 'number'].includes(c.type) ? 'num' : '' }, c.label)), (canEdit || canDelete) ? h('th', {}, '') : null)),
    tbody));
  root.replaceChildren(
    h('header', { class: `page-head mod-${cfg.module}` },
      h('div', {}, h('h1', {}, cfg.title), cfg.hint ? h('p', { class: 'muted' }, cfg.hint) : null),
      canCreate ? h('button', { class: 'btn btn-primary', onclick: () => openForm(cfg, lk, null, reload, ctx) }, 'เพิ่มรายการ') : null),
    h('div', { class: 'toolbar' }, search, count),
    dc, tableWrap, pagerHost);
  draw();
}
