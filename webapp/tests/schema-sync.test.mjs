// ตรวจว่า js/schema.js (ตาราง/คอลัมน์ที่เว็บใช้) ตรงกับ supabase/schema_unified.sql (v4)
// รัน: node tests/schema-sync.test.mjs   (ไม่ต้องต่อฐานข้อมูล)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TABLES, LOOKUPS } from '../js/schema.js';

const sql = fs.readFileSync(fileURLToPath(new URL('../supabase/schema_unified.sql', import.meta.url)), 'utf8');
const cols = {};
for (const m of sql.matchAll(/CREATE TABLE public\.(\w+) \(([\s\S]*?)\n\);/g)) {
  cols[m[1]] = new Set(m[2].split('\n').map((l) => l.trim().match(/^([a-z_]+)\s+(?:bigint|varchar|numeric|int|uuid|text|timestamptz|date|smallint|jsonb|boolean)/)?.[1]).filter(Boolean));
}

let bad = 0, ok = 0;
const check = (cond, msg) => { if (cond) ok++; else { bad++; console.log(`✗ ${msg}`); } };

for (const [key, cfg] of Object.entries(TABLES)) {
  const set = cols[cfg.table];
  check(!!set, `${key}: ไม่มีตาราง ${cfg.table} ใน schema`);
  if (!set) continue;
  for (const c of cfg.columns) check(c.attr ? set.has('attributes') : set.has(c.key), `${key}: ไม่มีคอลัมน์ ${cfg.table}.${c.key}`);
  for (const k of [].concat(cfg.pk)) check(set.has(k), `${key}: PK ${k} ไม่มีใน ${cfg.table}`);
  check(set.has(cfg.order.col), `${key}: คอลัมน์เรียง ${cfg.order.col} ไม่มี`);
  for (const k of [...Object.keys(cfg.filter ?? {}), ...Object.keys(cfg.defaults ?? {})]) check(set.has(k), `${key}: filter/defaults ${k} ไม่มีใน ${cfg.table}`);
  for (const c of cfg.columns) if (c.lookup) check(!!LOOKUPS[c.lookup], `${key}: ไม่พบ lookup ${c.lookup}`);
}
for (const [k, d] of Object.entries(LOOKUPS)) {
  const set = cols[d.table];
  check(!!set, `lookup ${k}: ไม่มีตาราง ${d.table}`);
  if (!set) continue;
  // ตัดส่วน embed เช่น app_users(full_name) ออกก่อนเทียบคอลัมน์
  for (const f of d.select.replace(/\w+\([^)]*\)/g, '').split(',').map((x) => x.trim()).filter(Boolean)) check(set.has(f), `lookup ${k}: ไม่มีคอลัมน์ ${d.table}.${f}`);
  check(set.has(d.value), `lookup ${k}: ค่า ${d.value} ไม่มี`);
}
// ทุกตารางใน schema ต้องมีหน้าเว็บ (หรือหน้าเฉพาะ: ผู้ใช้ / บันทึกกิจกรรม / Chat)
const covered = new Set([...Object.values(TABLES).map((c) => c.table), 'app_users', 'audit_logs', 'chat_logs']);
for (const t of Object.keys(cols)) check(covered.has(t), `ตาราง ${t} ใน schema ยังไม่มีหน้าเว็บ`);

console.log(bad ? `FAIL ${bad} (ผ่าน ${ok})` : `ผ่านทั้งหมด ${ok} รายการ (${Object.keys(cols).length} ตาราง)`);
process.exit(bad ? 1 : 0);
