// กำหนดตารางที่จัดการได้ในหน้าเว็บ (CRUD) และรายการอ้างอิง (lookup) สำหรับ dropdown
import { money } from './ui.js';

// ---------- สิทธิ์ตามบทบาท (ต้องตรงกับ RLS ในไฟล์ supabase/migrations) ----------
export const ALL = ['customer', 'staff', 'admin'];
export const STAFF = ['staff', 'admin'];
export const ADMIN = ['admin'];
// ค่าเริ่มต้น: เจ้าหน้าที่ดู/เพิ่ม/แก้ไขได้ แอดมินเท่านั้นที่ลบได้
const acl = (o = {}) => ({ view: STAFF, create: STAFF, edit: STAFF, del: ADMIN, ...o });

const OPT = (arr) => arr.map(([value, label]) => ({ value, label }));

export const BOOKING_STATUS = OPT([['pending', 'รอดำเนินการ'], ['confirmed', 'ยืนยันแล้ว'], ['completed', 'เสร็จสิ้น'], ['cancelled', 'ยกเลิก']]);
export const ORDER_STATUS = OPT([['pending', 'รอดำเนินการ'], ['confirmed', 'ยืนยันแล้ว'], ['delivered', 'ส่งมอบแล้ว'], ['cancelled', 'ยกเลิก']]);
export const SUB_STATUS = OPT([['active', 'ใช้งานอยู่'], ['expired', 'หมดอายุ'], ['cancelled', 'ยกเลิก']]);
export const CAR_STATUS = OPT([['available', 'พร้อมขาย'], ['ordered', 'ถูกสั่งแล้ว'], ['sold', 'ขายแล้ว']]);
export const STAFF_STATUS = OPT([['active', 'ใช้งานอยู่'], ['inactive', 'ไม่ใช้งาน'], ['on_leave', 'ลา']]);
export const STAFF_TYPE = OPT([['therapist', 'พนักงานนวด'], ['trainer', 'เทรนเนอร์'], ['consultant', 'ที่ปรึกษาขาย']]);
export const MODULES = OPT([['spa', 'สปา'], ['car', 'รถหรู'], ['gym', 'ยิม']]);
export const RATINGS = OPT([['5', '5 ดาว'], ['4', '4 ดาว'], ['3', '3 ดาว'], ['2', '2 ดาว'], ['1', '1 ดาว']]);
export const BRANCHES = OPT([['สาขาสุขุมวิท', 'สาขาสุขุมวิท'], ['สาขาสาทร', 'สาขาสาทร'], ['สาขาลาดพร้าว', 'สาขาลาดพร้าว'], ['สาขาเชียงใหม่', 'สาขาเชียงใหม่']]);

// lookup: ดึงรายการมาทำ dropdown และแปลงรหัส -> ชื่อที่อ่านออก
export const LOOKUPS = {
  customers: { table: 'app_users', select: 'user_id,full_name,email', apply: (q) => q.eq('role', 'customer').order('full_name'), value: 'user_id', label: (r) => `${r.full_name} (${r.email})` },
  people: { table: 'app_users', select: 'user_id,full_name', apply: (q) => q.order('full_name'), value: 'user_id', label: (r) => r.full_name },
  therapists: { table: 'staff', select: 'staff_id,app_users(full_name)', apply: (q) => q.eq('staff_type', 'therapist'), value: 'staff_id', label: (r) => r.app_users?.full_name },
  trainers: { table: 'staff', select: 'staff_id,app_users(full_name)', apply: (q) => q.eq('staff_type', 'trainer'), value: 'staff_id', label: (r) => r.app_users?.full_name },
  consultants: { table: 'staff', select: 'staff_id,app_users(full_name)', apply: (q) => q.eq('staff_type', 'consultant'), value: 'staff_id', label: (r) => r.app_users?.full_name },
  services: { table: 'services', select: 'service_id,service_name,price', apply: (q) => q.order('service_id'), value: 'service_id', label: (r) => `${r.service_name} (${money(r.price)})` },
  packages: { table: 'membership_packages', select: 'package_id,package_name,price', apply: (q) => q.order('package_id'), value: 'package_id', label: (r) => `${r.package_name} (${money(r.price)})` },
  cars: { table: 'cars', select: 'vin,model_name', apply: (q) => q.order('vin'), value: 'vin', label: (r) => `${r.model_name} · ${r.vin.slice(-4)}` },
  orders: { table: 'car_orders', select: 'order_id,cars(model_name)', apply: (q) => q.order('order_id'), value: 'order_id', label: (r) => `#${r.order_id} ${r.cars?.model_name ?? ''}` },
};

// type: text | number | money | date | time | datetime | textarea | select | ref | status | rating
// naive: timestamp without time zone (ไม่แปลงเขตเวลา)
export const TABLES = {
  bookings: {
    module: 'spa', table: 'bookings', pk: 'booking_id', title: 'การจองคิวสปา',
    acl: acl(),
    hint: 'พนักงานคนเดียวกันจองซ้อนเวลาไม่ได้ (ระบบตรวจให้อัตโนมัติ)',
    order: { col: 'booking_date', asc: false },
    columns: [
      { key: 'customer_id', label: 'ลูกค้า', type: 'ref', lookup: 'customers', required: true },
      { key: 'therapist_id', label: 'พนักงานนวด', type: 'ref', lookup: 'therapists', required: true },
      { key: 'service_id', label: 'บริการ', type: 'ref', lookup: 'services', required: true },
      { key: 'booking_date', label: 'วันที่', type: 'date', required: true },
      { key: 'start_time', label: 'เริ่ม', type: 'time', required: true },
      { key: 'end_time', label: 'สิ้นสุด', type: 'time', required: true },
      { key: 'status', label: 'สถานะ', type: 'status', options: BOOKING_STATUS, required: true, default: 'pending' },
    ],
  },
  services: {
    module: 'spa', table: 'services', pk: 'service_id', title: 'บริการสปา',
    acl: acl({ create: ADMIN, edit: ADMIN }),
    order: { col: 'service_id', asc: true },
    columns: [
      { key: 'service_name', label: 'ชื่อบริการ', type: 'text', required: true },
      { key: 'duration_minutes', label: 'ระยะเวลา (นาที)', type: 'number', required: true, min: 1 },
      { key: 'price', label: 'ราคา', type: 'money', required: true, min: 0 },
    ],
  },
  car_orders: {
    module: 'car', table: 'car_orders', pk: 'order_id', title: 'คำสั่งซื้อรถ',
    acl: acl(),
    order: { col: 'order_date', asc: false },
    columns: [
      { key: 'customer_id', label: 'ลูกค้า', type: 'ref', lookup: 'customers', required: true },
      { key: 'vin', label: 'รถ', type: 'ref', lookup: 'cars', required: true },
      { key: 'consultant_id', label: 'ที่ปรึกษา', type: 'ref', lookup: 'consultants' },
      { key: 'order_date', label: 'วันที่สั่ง', type: 'datetime', required: true },
      { key: 'status', label: 'สถานะ', type: 'status', options: ORDER_STATUS, required: true, default: 'pending' },
    ],
  },
  car_customizations: {
    module: 'car', table: 'car_customizations', pk: 'config_id', title: 'ตัวเลือกตกแต่งรถ',
    acl: acl(),
    hint: 'คำสั่งซื้อหนึ่งรายการมีตัวเลือกตกแต่งได้ 1 ชุด',
    order: { col: 'config_id', asc: false },
    columns: [
      { key: 'order_id', label: 'คำสั่งซื้อ', type: 'ref', lookup: 'orders', required: true },
      { key: 'exterior_color', label: 'สีภายนอก', type: 'text', required: true },
      { key: 'interior_material', label: 'วัสดุภายใน', type: 'text', required: true },
      { key: 'options_price', label: 'ราคาตัวเลือก', type: 'money', required: true, min: 0 },
    ],
  },
  cars: {
    module: 'car', table: 'cars', pk: 'vin', title: 'รถในสต็อก',
    acl: acl(),
    order: { col: 'vin', asc: true },
    columns: [
      { key: 'vin', label: 'VIN (17 หลัก)', type: 'text', required: true, maxlength: 17, minlength: 17, readonlyOnEdit: true },
      { key: 'model_name', label: 'รุ่น', type: 'text', required: true },
      { key: 'engine_type', label: 'เครื่องยนต์', type: 'text', required: true },
      { key: 'status', label: 'สถานะ', type: 'status', options: CAR_STATUS, required: true, default: 'available' },
      { key: 'consultant_id', label: 'ที่ปรึกษา', type: 'ref', lookup: 'consultants' },
    ],
  },
  subscriptions: {
    module: 'gym', table: 'subscriptions', pk: 'subscription_id', title: 'การสมัครสมาชิกยิม',
    acl: acl(),
    order: { col: 'start_date', asc: false },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'customers', required: true },
      { key: 'package_id', label: 'แพ็กเกจ', type: 'ref', lookup: 'packages', required: true },
      { key: 'trainer_id', label: 'เทรนเนอร์', type: 'ref', lookup: 'trainers' },
      { key: 'start_date', label: 'เริ่ม', type: 'date', required: true },
      { key: 'end_date', label: 'สิ้นสุด', type: 'date', required: true },
      { key: 'status', label: 'สถานะ', type: 'status', options: SUB_STATUS, required: true, default: 'active' },
    ],
  },
  membership_packages: {
    module: 'gym', table: 'membership_packages', pk: 'package_id', title: 'แพ็กเกจสมาชิก',
    acl: acl({ create: ADMIN, edit: ADMIN }),
    order: { col: 'package_id', asc: true },
    columns: [
      { key: 'package_name', label: 'ชื่อแพ็กเกจ', type: 'text', required: true },
      { key: 'duration_months', label: 'ระยะเวลา (เดือน)', type: 'number', required: true, min: 1 },
      { key: 'price', label: 'ราคา', type: 'money', required: true, min: 0 },
      { key: 'description', label: 'รายละเอียด', type: 'textarea' },
    ],
  },
  check_in_logs: {
    module: 'gym', table: 'check_in_logs', pk: 'log_id', title: 'การเข้าใช้ยิม',
    acl: acl(),
    order: { col: 'check_in_time', asc: false },
    columns: [
      { key: 'member_id', label: 'สมาชิก', type: 'ref', lookup: 'customers', required: true },
      { key: 'check_in_time', label: 'เวลาเข้า', type: 'datetime', naive: true, required: true },
      { key: 'branch_name', label: 'สาขา', type: 'select', options: BRANCHES, required: true },
      { key: 'remark', label: 'หมายเหตุ', type: 'text' },
    ],
  },
  payments: {
    module: 'shared', table: 'payments', pk: 'payment_id', title: 'การชำระเงิน',
    acl: acl({ view: ADMIN, create: [], edit: [], del: [] }),
    hint: 'ดูได้อย่างเดียว เฉพาะผู้ดูแลระบบ รายการนี้เกิดขึ้นจากการจอง การสมัครสมาชิก หรือคำสั่งซื้อรถ',
    order: { col: 'payment_date', asc: false },
    columns: [
      { key: 'module', label: 'ระบบ', type: 'status' },
      { key: 'amount', label: 'จำนวนเงิน', type: 'money' },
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
      { key: 'user_id', label: 'ลูกค้า', type: 'ref', lookup: 'customers', required: true, selfForCustomer: true },
      { key: 'module', label: 'ระบบ', type: 'status', options: MODULES, required: true },
      { key: 'rating', label: 'คะแนน', type: 'rating', options: RATINGS, required: true },
      { key: 'message', label: 'ข้อความ', type: 'textarea', required: true },
    ],
  },
  staff: {
    module: 'shared', table: 'staff', pk: 'staff_id', title: 'พนักงาน (นวด / เทรนเนอร์ / ที่ปรึกษาขาย)',
    acl: acl({ create: [], edit: ADMIN }),
    hint: 'แก้ไขประเภท ความเชี่ยวชาญ และสถานะได้ การเพิ่มพนักงานใหม่ต้องสร้างผู้ใช้ก่อน',
    order: { col: 'staff_id', asc: true },
    columns: [
      { key: 'user_id', label: 'ชื่อ', type: 'ref', lookup: 'people', readonlyOnEdit: true },
      { key: 'staff_type', label: 'ประเภท', type: 'status', options: STAFF_TYPE, required: true },
      { key: 'specialty', label: 'ความเชี่ยวชาญ', type: 'text' },
      { key: 'status', label: 'สถานะ', type: 'status', options: STAFF_STATUS, required: true },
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
  { label: 'ข้อมูลร่วมทุกระบบ', items: [tableItem('payments', 'การชำระเงิน'), tableItem('feedbacks', 'ความคิดเห็นลูกค้า'), tableItem('staff', 'พนักงาน')] },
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
