// กำหนดตารางที่จัดการได้ในหน้าเว็บ (CRUD) และรายการอ้างอิง (lookup) สำหรับ dropdown
import { money } from './ui.js';

// ---------- สิทธิ์ตามบทบาท (ต้องตรงกับ RLS ในไฟล์ supabase/migrations) ----------
export const ALL = ['customer', 'staff', 'admin'];
export const STAFF = ['staff', 'admin'];
export const ADMIN = ['admin'];
// ค่าเริ่มต้น: เจ้าหน้าที่ดู/เพิ่ม/แก้ไขได้ แอดมินเท่านั้นที่ลบได้
const acl = (o = {}) => ({ view: STAFF, create: STAFF, edit: STAFF, del: ADMIN, ...o });

const OPT = (arr) => arr.map(([value, label]) => ({ value, label }));

// ---------- ตัวเลือกสถานะ (ต้องตรงกับ CHECK ใน schema_unified.sql v4) ----------
export const ORDER_STATUS = OPT([['pending', 'รอดำเนินการ'], ['confirmed', 'ยืนยันแล้ว'], ['active', 'ใช้งานอยู่'], ['completed', 'เสร็จสิ้น'], ['cancelled', 'ยกเลิก'], ['expired', 'หมดอายุ']]);
const only = (...keys) => ORDER_STATUS.filter((o) => keys.includes(o.value));
export const SPA_STATUS = only('pending', 'confirmed', 'completed', 'cancelled');
export const CAR_ORDER_STATUS = only('pending', 'confirmed', 'completed', 'cancelled'); // completed = ส่งมอบแล้ว
export const GYM_STATUS = only('pending', 'confirmed', 'active', 'completed', 'cancelled', 'expired');
export const STAFF_STATUS = OPT([['active', 'ใช้งานอยู่'], ['inactive', 'ไม่ใช้งาน'], ['on_leave', 'ลา']]);
export const MEMBER_STATUS = OPT([['active', 'ใช้งานอยู่'], ['suspended', 'ระงับ']]);
export const MODULES = OPT([['spa', 'สปา'], ['car', 'รถหรู'], ['gym', 'ยิม']]);
export const VISIT_TYPE = OPT([['workout', 'เข้าออกกำลังกาย (ยิม)'], ['spa_visit', 'มาใช้บริการสปา'], ['test_drive', 'ทดลองขับ (โชว์รูม)']]);
export const RATINGS = OPT([['5', '5 ดาว'], ['4', '4 ดาว'], ['3', '3 ดาว'], ['2', '2 ดาว'], ['1', '1 ดาว']]);
// การเข้าใช้ -> ธุรกิจ (check_in_logs.shop_type ต้องตรงกับสาขา จึงให้ระบบกำหนดจากประเภทการเข้า)
const VISIT_SHOP = { workout: 'gym', spa_visit: 'spa', test_drive: 'car' };

// lookup: ดึงรายการมาทำ dropdown และแปลงรหัส -> ชื่อที่อ่านออก
const staffOf = (shop) => ({ table: 'staff', select: 'staff_id,app_users(full_name)', apply: (q) => q.eq('shop_type', shop).order('staff_id'), value: 'staff_id', label: (r) => r.app_users?.full_name });
const itemsOf = (shop, label) => ({ table: 'items', select: 'item_id,item_code,item_name,price', apply: (q) => q.eq('shop_type', shop).order('item_id'), value: 'item_id', label });
const branchLabel = (r) => `${r.branch_name} (${MODULES.find((m) => m.value === r.shop_type)?.label ?? r.shop_type})`;
export const LOOKUPS = {
  members: { table: 'members', select: 'member_id,member_no,app_users(full_name)', apply: (q) => q.order('member_no'), value: 'member_id', label: (r) => `${r.member_no} · ${r.app_users?.full_name ?? ''}` },
  people: { table: 'app_users', select: 'user_id,full_name', apply: (q) => q.order('full_name'), value: 'user_id', label: (r) => r.full_name },
  therapists: staffOf('spa'),
  trainers: staffOf('gym'),
  consultants: staffOf('car'),
  services: itemsOf('spa', (r) => `${r.item_name} (${money(r.price)})`),
  packages: itemsOf('gym', (r) => `${r.item_name} (${money(r.price)})`),
  cars: itemsOf('car', (r) => `${r.item_name} · ${String(r.item_code).slice(-4)}`),
  branchesSpa: { table: 'branches', select: 'branch_id,branch_name,shop_type', apply: (q) => q.eq('shop_type', 'spa').order('branch_id'), value: 'branch_id', label: (r) => r.branch_name },
  branchesGym: { table: 'branches', select: 'branch_id,branch_name,shop_type', apply: (q) => q.eq('shop_type', 'gym').order('branch_id'), value: 'branch_id', label: (r) => r.branch_name },
  branchesCar: { table: 'branches', select: 'branch_id,branch_name,shop_type', apply: (q) => q.eq('shop_type', 'car').order('branch_id'), value: 'branch_id', label: (r) => r.branch_name },
  branchesAll: { table: 'branches', select: 'branch_id,branch_name,shop_type', apply: (q) => q.order('shop_type').order('branch_id'), value: 'branch_id', label: branchLabel },
  carOrders: { table: 'orders', select: 'order_id,items(item_name)', apply: (q) => q.eq('shop_type', 'car').order('order_id'), value: 'order_id', label: (r) => `#${r.order_id} ${r.items?.item_name ?? ''}` },
  tiers: { table: 'member_tiers', select: 'tier,tier_name,sort_order', apply: (q) => q.order('sort_order'), value: 'tier', label: (r) => r.tier_name },
  shops: { table: 'shop_types', select: 'shop_type,shop_name', apply: (q) => q.order('shop_type'), value: 'shop_type', label: (r) => r.shop_name },
};

// type: text | number | money | date | time | datetime | textarea | select | ref | status | rating
// ตัวเลือกของแต่ละตาราง:
//   filter / defaults  ตารางรวม (orders, items, staff, branches) แยกตามธุรกิจด้วย shop_type
//   attr               ค่าที่เก็บใน items.attributes (jsonb) เช่น engine_type
//   noForm             แสดงในตารางแต่ไม่ให้กรอก (ระบบกำหนดเอง)
//   selfForCustomer    ลูกค้าบันทึกเป็นของตัวเอง ระบุชื่อฟิลด์ใน profile (member_id)
//   pk                 ชื่อคอลัมน์เดียว หรือ array สำหรับ PK หลายคอลัมน์
export const TABLES = {
  // ===================== สปา: orders (shop_type = spa) =====================
  bookings: {
    module: 'spa', table: 'orders', pk: 'order_id', title: 'การจองคิวสปา',
    filter: { shop_type: 'spa' }, defaults: { shop_type: 'spa' },
    acl: acl(),
    hint: 'ตาราง orders (ธุรกิจสปา) · พนักงานคนเดียวกันจองซ้อนเวลาไม่ได้ (ระบบตรวจให้อัตโนมัติ)',
    order: { col: 'start_at', asc: false },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'members', required: true },
      { key: 'staff_id', label: 'พนักงานนวด', type: 'ref', lookup: 'therapists', required: true },
      { key: 'item_id', label: 'บริการ', type: 'ref', lookup: 'services', required: true },
      { key: 'branch_id', label: 'สาขา', type: 'ref', lookup: 'branchesSpa' },
      { key: 'start_at', label: 'เริ่ม', type: 'datetime', required: true },
      { key: 'end_at', label: 'สิ้นสุด', type: 'datetime', required: true },
      { key: 'status', label: 'สถานะ', type: 'status', options: SPA_STATUS, required: true, default: 'pending' },
    ],
  },
  services: {
    module: 'spa', table: 'items', pk: 'item_id', title: 'บริการสปา',
    filter: { shop_type: 'spa' }, defaults: { shop_type: 'spa', duration_unit: 'minute' },
    acl: acl({ create: ADMIN, edit: ADMIN }),
    hint: 'ตาราง items (ธุรกิจสปา)',
    order: { col: 'item_id', asc: true },
    columns: [
      { key: 'item_name', label: 'ชื่อบริการ', type: 'text', required: true },
      { key: 'duration_value', label: 'ระยะเวลา (นาที)', type: 'number', required: true, min: 1 },
      { key: 'price', label: 'ราคา', type: 'money', required: true, min: 0 },
    ],
  },

  // ===================== รถหรู: orders (shop_type = car) + items =====================
  car_orders: {
    module: 'car', table: 'orders', pk: 'order_id', title: 'คำสั่งซื้อรถ',
    filter: { shop_type: 'car' }, defaults: { shop_type: 'car' },
    acl: acl(),
    hint: 'ตาราง orders (ธุรกิจรถหรู) · สถานะ “เสร็จสิ้น” = ส่งมอบรถแล้ว',
    order: { col: 'start_at', asc: false },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'members', required: true },
      { key: 'item_id', label: 'รถ', type: 'ref', lookup: 'cars', required: true },
      { key: 'staff_id', label: 'ที่ปรึกษา', type: 'ref', lookup: 'consultants' },
      { key: 'branch_id', label: 'โชว์รูม', type: 'ref', lookup: 'branchesCar' },
      { key: 'start_at', label: 'วันที่สั่ง', type: 'datetime', required: true },
      { key: 'status', label: 'สถานะ', type: 'status', options: CAR_ORDER_STATUS, required: true, default: 'pending' },
    ],
  },
  car_customizations: {
    module: 'car', table: 'car_customizations', pk: 'config_id', title: 'ตัวเลือกตกแต่งรถ',
    acl: acl(),
    hint: 'คำสั่งซื้อหนึ่งรายการมีตัวเลือกตกแต่งได้ 1 ชุด',
    order: { col: 'config_id', asc: false },
    columns: [
      { key: 'order_id', label: 'คำสั่งซื้อ', type: 'ref', lookup: 'carOrders', required: true },
      { key: 'exterior_color', label: 'สีภายนอก', type: 'text', required: true },
      { key: 'interior_material', label: 'วัสดุภายใน', type: 'text', required: true },
      { key: 'options_price', label: 'ราคาตัวเลือก', type: 'money', required: true, min: 0 },
    ],
  },
  cars: {
    module: 'car', table: 'items', pk: 'item_id', title: 'รถในสต็อก',
    filter: { shop_type: 'car' }, defaults: { shop_type: 'car' },
    acl: acl(),
    hint: 'ตาราง items (ธุรกิจรถหรู) · VIN = item_code · สถานะรถ (พร้อมขาย/ถูกสั่ง/ขายแล้ว) คำนวณจากคำสั่งซื้อ ดูได้ที่วิว v_car_inventory',
    order: { col: 'item_id', asc: true },
    columns: [
      { key: 'item_code', label: 'VIN (17 หลัก)', type: 'text', required: true, maxlength: 17, minlength: 17, readonlyOnEdit: true },
      { key: 'item_name', label: 'รุ่น', type: 'text', required: true },
      { key: 'engine_type', attr: 'engine_type', label: 'เครื่องยนต์', type: 'text', required: true },
      { key: 'price', label: 'ราคารถ', type: 'money', required: true, min: 0 },
    ],
  },

  // ===================== ยิม: orders (shop_type = gym) + items =====================
  subscriptions: {
    module: 'gym', table: 'orders', pk: 'order_id', title: 'การสมัครสมาชิกยิม',
    filter: { shop_type: 'gym' }, defaults: { shop_type: 'gym' },
    acl: acl(),
    hint: 'ตาราง orders (ธุรกิจยิม)',
    order: { col: 'start_at', asc: false },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'members', required: true },
      { key: 'item_id', label: 'แพ็กเกจ', type: 'ref', lookup: 'packages', required: true },
      { key: 'staff_id', label: 'เทรนเนอร์', type: 'ref', lookup: 'trainers' },
      { key: 'branch_id', label: 'สาขา', type: 'ref', lookup: 'branchesGym' },
      { key: 'start_at', label: 'เริ่ม', type: 'datetime', required: true },
      { key: 'end_at', label: 'สิ้นสุด', type: 'datetime', required: true },
      { key: 'status', label: 'สถานะ', type: 'status', options: GYM_STATUS, required: true, default: 'active' },
    ],
  },
  membership_packages: {
    module: 'gym', table: 'items', pk: 'item_id', title: 'แพ็กเกจสมาชิก',
    filter: { shop_type: 'gym' }, defaults: { shop_type: 'gym', duration_unit: 'month' },
    acl: acl({ create: ADMIN, edit: ADMIN }),
    hint: 'ตาราง items (ธุรกิจยิม)',
    order: { col: 'item_id', asc: true },
    columns: [
      { key: 'item_name', label: 'ชื่อแพ็กเกจ', type: 'text', required: true },
      { key: 'duration_value', label: 'ระยะเวลา (เดือน)', type: 'number', required: true, min: 1 },
      { key: 'price', label: 'ราคา', type: 'money', required: true, min: 0 },
      { key: 'description', label: 'รายละเอียด', type: 'textarea' },
    ],
  },
  check_in_logs: {
    module: 'gym', table: 'check_in_logs', pk: 'log_id', title: 'การเข้าใช้บริการที่สาขา',
    acl: acl(),
    hint: 'ยิม = เข้าออกกำลังกาย · สปา = มาถึงร้าน · รถ = ทดลองขับที่โชว์รูม (สาขาต้องตรงกับประเภทการเข้า)',
    order: { col: 'check_in_time', asc: false },
    beforeSave: (p) => { if (p.visit_type) p.shop_type = VISIT_SHOP[p.visit_type]; },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'members', required: true },
      { key: 'visit_type', label: 'ประเภท', type: 'status', options: VISIT_TYPE, required: true, default: 'workout' },
      { key: 'branch_id', label: 'สาขา', type: 'ref', lookup: 'branchesAll', required: true },
      { key: 'check_in_time', label: 'เวลาเข้า', type: 'datetime', required: true },
      { key: 'remark', label: 'หมายเหตุ', type: 'text' },
    ],
  },

  // ===================== สมาชิกกลาง (เชื่อมทั้ง 3 ธุรกิจ) =====================
  members: {
    module: 'shared', table: 'members', pk: 'member_id', title: 'สมาชิก',
    acl: acl({ create: [], edit: ADMIN, del: [] }),
    hint: 'ลูกค้า 1 คน = 1 สมาชิก ใช้ได้ทั้งสปา ยิม รถ (สร้างอัตโนมัติเมื่อมีผู้ใช้บทบาทลูกค้า) แก้ได้เฉพาะระดับ แต้ม และสถานะ',
    order: { col: 'member_id', asc: true },
    columns: [
      { key: 'member_no', label: 'เลขสมาชิก', type: 'text', noForm: true },
      { key: 'user_id', label: 'ชื่อ', type: 'ref', lookup: 'people', noForm: true },
      { key: 'tier', label: 'ระดับ', type: 'ref', lookup: 'tiers', required: true },
      { key: 'points_balance', label: 'แต้มคงเหลือ', type: 'number', required: true, min: 0 },
      { key: 'status', label: 'สถานะ', type: 'status', options: MEMBER_STATUS, required: true },
      { key: 'joined_at', label: 'เป็นสมาชิกเมื่อ', type: 'date', noForm: true },
    ],
  },
  member_tiers: {
    module: 'shared', table: 'member_tiers', pk: 'tier', title: 'ระดับสมาชิก',
    acl: acl({ create: ADMIN, edit: ADMIN }),
    hint: 'min_spend = ยอดใช้จ่ายสะสมรวมทุกธุรกิจขั้นต่ำของระดับนั้น',
    order: { col: 'sort_order', asc: true },
    columns: [
      { key: 'tier', label: 'รหัสระดับ', type: 'text', required: true, readonlyOnEdit: true },
      { key: 'tier_name', label: 'ชื่อระดับ', type: 'text', required: true },
      { key: 'min_spend', label: 'ยอดใช้จ่ายขั้นต่ำ', type: 'money', required: true, min: 0 },
      { key: 'point_multiplier', label: 'ตัวคูณแต้ม', type: 'number', required: true, min: 0.01, step: '0.01' },
      { key: 'sort_order', label: 'ลำดับ', type: 'number', required: true, min: 1 },
    ],
  },
  tier_benefits: {
    module: 'shared', table: 'tier_benefits', pk: ['tier', 'shop_type'], title: 'สิทธิประโยชน์ตามระดับ',
    acl: acl({ create: ADMIN, edit: ADMIN }),
    hint: 'ส่วนลดของแต่ละระดับสมาชิก แยกตามธุรกิจ (ระดับ + ธุรกิจ ซ้ำกันไม่ได้)',
    order: { col: 'tier', asc: true },
    columns: [
      { key: 'tier', label: 'ระดับ', type: 'ref', lookup: 'tiers', required: true, readonlyOnEdit: true },
      { key: 'shop_type', label: 'ธุรกิจ', type: 'ref', lookup: 'shops', required: true, readonlyOnEdit: true },
      { key: 'discount_pct', label: 'ส่วนลด (%)', type: 'number', required: true, min: 0, max: 100, step: '0.01' },
      { key: 'perk', label: 'สิทธิพิเศษ', type: 'text' },
    ],
  },
  point_transactions: {
    module: 'shared', table: 'point_transactions', pk: 'point_id', title: 'แต้มสะสมกลาง',
    acl: acl({ view: ADMIN, create: [], edit: [], del: [] }),
    hint: 'ดูได้อย่างเดียว เฉพาะผู้ดูแลระบบ · earn = ได้แต้ม, redeem = ใช้แต้ม (ค่าลบ), bonus = โบนัส, expire = หมดอายุ',
    order: { col: 'created_at', asc: false },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'members' },
      { key: 'order_id', label: 'รายการ #', type: 'text' },
      { key: 'points', label: 'แต้ม', type: 'number' },
      { key: 'reason', label: 'เหตุผล', type: 'status' },
      { key: 'created_at', label: 'เวลา', type: 'datetime' },
    ],
  },

  // ===================== ข้อมูลร่วมทุกระบบ =====================
  payments: {
    module: 'shared', table: 'payments', pk: 'payment_id', title: 'การชำระเงิน',
    acl: acl({ view: ADMIN, create: [], edit: [], del: [] }),
    hint: 'ดูได้อย่างเดียว เฉพาะผู้ดูแลระบบ รายการนี้เกิดขึ้นจากการจอง การสมัครสมาชิก หรือคำสั่งซื้อรถ · ยอดสุทธิ = ราคาก่อนลด − ส่วนลดตามระดับสมาชิก',
    order: { col: 'payment_date', asc: false },
    columns: [
      { key: 'order_id', label: 'รายการ #', type: 'text' },
      { key: 'shop_type', label: 'ระบบ', type: 'status' },
      { key: 'gross_amount', label: 'ราคาก่อนลด', type: 'money' },
      { key: 'discount_amount', label: 'ส่วนลด', type: 'money' },
      { key: 'amount', label: 'ยอดสุทธิ', type: 'money' },
      { key: 'payment_method', label: 'วิธีชำระ', type: 'status' },
      { key: 'payment_date', label: 'วันที่ชำระ', type: 'datetime' },
    ],
  },
  feedbacks: {
    module: 'shared', table: 'feedbacks', pk: 'feedback_id', title: 'ความคิดเห็นจากลูกค้า',
    hint: 'ลูกค้าเขียนความคิดเห็นของตัวเองได้ และเห็นเฉพาะของตัวเอง เจ้าหน้าที่เห็นทั้งหมด',
    acl: acl({ view: ALL, create: ALL, edit: [] }),
    order: { col: 'created_at', asc: false },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'members', required: true, selfForCustomer: 'member_id' },
      { key: 'shop_type', label: 'ระบบ', type: 'status', options: MODULES, required: true },
      { key: 'rating', label: 'คะแนน', type: 'rating', options: RATINGS, required: true },
      { key: 'message', label: 'ข้อความ', type: 'textarea', required: true },
    ],
  },
  staff: {
    module: 'shared', table: 'staff', pk: 'staff_id', title: 'พนักงาน (นวด / เทรนเนอร์ / ที่ปรึกษาขาย)',
    acl: acl({ create: ADMIN, edit: ADMIN }),
    hint: 'พนักงานทุกธุรกิจอยู่ตารางเดียว ประเภทดูจากธุรกิจ: สปา = พนักงานนวด, ยิม = เทรนเนอร์, รถหรู = ที่ปรึกษาขาย · เพิ่มพนักงานใหม่ต้องมีผู้ใช้ในระบบก่อน',
    order: { col: 'staff_id', asc: true },
    columns: [
      { key: 'user_id', label: 'ชื่อ', type: 'ref', lookup: 'people', required: true, readonlyOnEdit: true },
      { key: 'shop_type', label: 'ธุรกิจ', type: 'status', options: MODULES, required: true, readonlyOnEdit: true },
      { key: 'specialty', label: 'ความเชี่ยวชาญ', type: 'text' },
      { key: 'status', label: 'สถานะ', type: 'status', options: STAFF_STATUS, required: true, default: 'active' },
    ],
  },
  branches: {
    module: 'shared', table: 'branches', pk: 'branch_id', title: 'สาขา / โชว์รูม',
    acl: acl({ create: ADMIN, edit: ADMIN }),
    order: { col: 'branch_id', asc: true },
    columns: [
      { key: 'shop_type', label: 'ธุรกิจ', type: 'status', options: MODULES, required: true, readonlyOnEdit: true },
      { key: 'branch_name', label: 'ชื่อสาขา', type: 'text', required: true },
      { key: 'province', label: 'จังหวัด', type: 'text' },
    ],
  },
  shop_types: {
    module: 'shared', table: 'shop_types', pk: 'shop_type', title: 'ประเภทธุรกิจ',
    acl: acl({ create: ADMIN, edit: ADMIN, del: [] }),
    hint: 'ธุรกิจใหม่ = เพิ่ม 1 แถวที่นี่ (แล้วเพิ่มรายการสินค้า สาขา พนักงาน ในตารางรวมที่มีอยู่) ไม่ต้องสร้างตารางใหม่',
    order: { col: 'shop_type', asc: true },
    columns: [
      { key: 'shop_type', label: 'รหัส', type: 'text', required: true, readonlyOnEdit: true },
      { key: 'shop_name', label: 'ชื่อธุรกิจ', type: 'text', required: true },
      { key: 'staff_title', label: 'ชื่อเรียกพนักงาน', type: 'text' },
      { key: 'item_title', label: 'ชื่อเรียกสินค้า/บริการ', type: 'text' },
    ],
  },
};

const tableItem = (key, text) => ({ route: `#/t/${key}`, text, roles: TABLES[key].acl.view });

// เมนู + หน้าที่แต่ละบทบาทเข้าได้ (roles = บทบาทที่เห็นเมนู/เข้าหน้านี้ได้)
export const NAV = [
  { label: 'ภาพรวม', items: [{ route: '#/dashboard', text: 'ภาพรวมธุรกิจ', roles: ADMIN }] },
  { label: 'จองบริการ', items: [
    { route: '#/book', text: 'จองบริการ', roles: ALL },
    { route: '#/my', text: 'ตั๋วและประวัติของฉัน', roles: ALL },
  ] },
  { label: 'งานหน้าร้าน', items: [{ route: '#/tickets', text: 'จัดการตั๋วจอง', roles: STAFF }] },
  { label: 'สปา', module: 'spa', items: [tableItem('bookings', 'รายการจองคิว'), tableItem('services', 'บริการ')] },
  { label: 'รถหรู', module: 'car', items: [tableItem('car_orders', 'คำสั่งซื้อ'), tableItem('car_customizations', 'ตัวเลือกตกแต่ง'), tableItem('cars', 'รถในสต็อก')] },
  { label: 'ยิม', module: 'gym', items: [tableItem('subscriptions', 'การสมัครสมาชิก'), tableItem('membership_packages', 'แพ็กเกจ'), tableItem('check_in_logs', 'การเข้าใช้')] },
  { label: 'สมาชิกกลาง', items: [tableItem('members', 'สมาชิก'), tableItem('member_tiers', 'ระดับสมาชิก'), tableItem('tier_benefits', 'สิทธิประโยชน์'), tableItem('point_transactions', 'แต้มสะสม')] },
  { label: 'ข้อมูลร่วมทุกระบบ', items: [tableItem('payments', 'การชำระเงิน'), tableItem('feedbacks', 'ความคิดเห็นลูกค้า'), tableItem('staff', 'พนักงาน'), tableItem('branches', 'สาขา'), tableItem('shop_types', 'ประเภทธุรกิจ')] },
  { label: 'ผู้ดูแลระบบ', items: [
    { route: '#/users', text: 'ผู้ใช้และสิทธิ์', roles: ADMIN },
    { route: '#/audit', text: 'บันทึกกิจกรรม', roles: ADMIN },
    { route: '#/chat', text: 'ถามข้อมูลด้วยผู้ช่วย', roles: ADMIN },
  ] },
];

export const homeRoute = (role) => (role === 'admin' ? '#/dashboard' : role === 'staff' ? '#/tickets' : '#/book');

export function routeAllowed(route, role) {
  const item = NAV.flatMap((g) => g.items).find((i) => i.route === route);
  return !!item && item.roles.includes(role);
}
