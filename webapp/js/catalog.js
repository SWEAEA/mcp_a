// รายการที่ลูกค้าเลือกจองได้ อ่านจากวิวแคตตาล็อกและตาราง branches ของ schema_unified.sql v4
// (วิวตั้งชื่อคอลัมน์ให้ตรงกับที่หน้าจอใช้อยู่ จึงใช้ service_id / vin / model_name ต่อได้)
import { sb } from './supabase.js';

// บริการสปา: items (shop_type = spa)
export async function loadServices() {
  const { data, error } = await sb.from('v_service_catalog').select('service_id,service_name,duration_minutes,price').order('service_id');
  if (error) throw error;
  return data;
}

// รถที่พร้อมให้ทดลองขับ: items (shop_type = car) ที่ยังไม่ถูกสั่งหรือขาย (สถานะคำนวณในวิว)
export async function loadAvailableCars() {
  const { data, error } = await sb.from('v_car_inventory').select('vin,model_name,engine_type').eq('status', 'available').order('model_name');
  if (error) throw error;
  return data;
}

// สาขายิม: branches (shop_type = gym) ส่งชื่อสาขาให้ฟังก์ชัน book_gym_trial
export async function loadGymBranches() {
  const { data, error } = await sb.from('branches').select('branch_id,branch_name').eq('shop_type', 'gym').order('branch_id');
  if (error) throw error;
  return data.map((b) => ({ value: b.branch_name, label: b.branch_name }));
}
