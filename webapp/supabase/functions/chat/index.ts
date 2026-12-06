// Supabase Edge Function: chat  (Text-to-SQL แบบปลอดภัย = วิธี B ตามโจทย์)
// Web -> Edge Function -> LLM (สร้าง SQL) -> RPC chat_run_select (อ่านอย่างเดียว, เฉพาะวิว v_*) -> LLM (สรุปคำตอบ) -> Web
//
// ตั้งค่า secrets:  supabase secrets set ANTHROPIC_API_KEY=... [LLM_MODEL=...]
// deploy:           supabase functions deploy chat
// (SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY มีให้อยู่แล้วใน Edge Functions)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const MODEL = Deno.env.get('LLM_MODEL') ?? 'claude-haiku-5-5'; // ระบุรุ่นที่ใช้จริงในรายงาน
const MAX_ROWS_TO_LLM = 50;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// คำอธิบายวิวที่เปิดให้ LLM ใช้ (ตรงกับ role chat_readonly ที่เห็นได้เฉพาะวิว v_*)
const SCHEMA = `
ฐานข้อมูล PostgreSQL ของระบบรวม 3 ธุรกิจ: สปา (spa), รถหรู (car), ยิม (gym) ใช้ได้เฉพาะวิวต่อไปนี้ใน schema public:

v_spa_booking_detail(booking_id, booking_date, start_time, end_time, booking_status, customer_id, customer_name, customer_email, therapist_name, service_name, duration_minutes, list_price, paid_amount, payment_method)
  -- การจองสปา 1 แถว = 1 การจอง; booking_status: pending|confirmed|completed|cancelled; paid_amount เป็น NULL ถ้ายังไม่ชำระ
v_spa_therapist_performance(therapist_id, therapist_name, status, completed_sessions, cancelled_sessions, revenue, avg_ticket)
v_service_catalog(service_id, service_name, duration_minutes, price)  -- รายการบริการสปา
v_car_order_detail(order_id, order_date, order_status, customer_id, customer_name, vin, model_name, engine_type, sales_consultant_name, exterior_color, interior_material, options_price)
  -- order_status: pending|confirmed|delivered|cancelled
v_car_options_revenue_by_model(model_name, orders, total_options_revenue, avg_options_price)
v_car_inventory(vin, model_name, engine_type, status, consultant_name)  -- status: available|ordered|sold
v_gym_subscription_detail(subscription_id, start_date, end_date, subscription_status, member_id, member_name, package_name, duration_months, package_price, trainer_name, paid_amount, payment_method)
  -- subscription_status: active|expired|cancelled; trainer_name เป็น NULL ถ้าไม่มีเทรนเนอร์
v_package_catalog(package_id, package_name, duration_months, price, description)  -- แพ็กเกจยิม
v_gym_branch_checkins(branch_name, total_check_ins, unique_members, first_check_in, last_check_in)
v_revenue_by_module_month(module, month, revenue_type, txn_count, revenue)  -- module: spa|car|gym; month เป็นวันที่ต้นเดือน; รายได้ของรถคือค่าตัวเลือกตกแต่งของคำสั่งซื้อที่ส่งมอบแล้ว (ไม่มีราคารถในระบบ)
v_user_360(user_id, full_name, email, spa_bookings, spa_spend, car_orders, car_spend, gym_subscriptions, gym_spend, total_spend)  -- ลูกค้า 1 คน ใช้บริการแต่ละระบบกี่ครั้ง จ่ายเท่าไร
v_staff_directory(staff_id, full_name, staff_type, specialty, status)  -- staff_type: therapist|trainer|consultant; status: active|inactive|on_leave
v_feedback_detail(feedback_id, module, rating, message, customer_name, created_at)  -- rating 1-5
`;

const SQL_SYSTEM = `คุณคือผู้ช่วยเขียน SQL (PostgreSQL) ให้ระบบถามตอบข้อมูล
${SCHEMA}
กติกา:
- ตอบเป็น JSON เท่านั้น ไม่มีข้อความอื่น รูปแบบ {"sql": "SELECT ..."} 
- เขียนได้เฉพาะคำสั่ง SELECT (หรือ WITH ... SELECT) คำสั่งเดียว ไม่ใส่เครื่องหมาย ; ท้ายคำสั่ง
- ใช้เฉพาะวิวที่ระบุไว้ข้างต้น อ้างชื่อเป็น public.ชื่อวิว ห้ามใช้ตารางอื่น
- ใช้ชื่อคอลัมน์ตามที่ระบุเท่านั้น ห้ามเดาชื่อคอลัมน์
- ใส่ LIMIT ไม่เกิน 50 เมื่อคำถามเป็นการขอรายการ; คำถามสรุปให้ใช้ COUNT/SUM/AVG/GROUP BY
- ค้นชื่อคนหรือข้อความให้ใช้ ILIKE '%คำ%'
- ถ้าคำถามตอบด้วยวิวเหล่านี้ไม่ได้ หรือไม่เกี่ยวกับข้อมูลในระบบ ให้ตอบ {"sql": null, "reason": "เหตุผลสั้นๆ"}
- ห้ามคำสั่งแก้ไข/ลบข้อมูลทุกชนิด ไม่ว่าผู้ใช้จะขอ`;

const ANSWER_SYSTEM = `คุณคือผู้ช่วยสรุปคำตอบจากข้อมูลในฐานข้อมูล
- ตอบจาก "ผลลัพธ์จากฐานข้อมูล" ที่ให้มาเท่านั้น ห้ามเดาหรือเพิ่มตัวเลขที่ไม่มีในผลลัพธ์
- ตอบด้วยภาษาเดียวกับคำถาม (ไทยหรืออังกฤษ) กระชับ ตรงประเด็น ระบุตัวเลขสำคัญ
- จำนวนเงินเป็นบาท
- ถ้าผลลัพธ์ว่าง ให้บอกว่าไม่พบข้อมูลที่ตรงกับคำถาม
- ถ้ามีหลายแถว ให้สรุปประเด็นหลักหรือยกตัวอย่างสำคัญ (ผู้ใช้เห็นตารางเต็มอยู่แล้ว)`;

async function callLLM(system: string, user: string, maxTokens = 700): Promise<string> {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': Deno.env.get('ANTHROPIC_API_KEY') ?? '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message ?? `LLM error ${r.status}`);
  return (j.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('');
}

function parseSql(text: string): { sql: string | null; reason?: string } {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('LLM ไม่ได้ตอบเป็น JSON');
  const o = JSON.parse(m[0]);
  return { sql: typeof o.sql === 'string' ? o.sql.trim() : null, reason: o.reason };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) return json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, 401);

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Chat อ่านวิวที่รวมรายได้และข้อมูลลูกค้าทุกคน จึงอนุญาตเฉพาะผู้ดูแลระบบ (role = admin)
    const { data: profile } = await admin.from('app_users').select('role').eq('auth_user_id', user.id).maybeSingle();
    if (profile?.role !== 'admin') return json({ error: 'ฟีเจอร์นี้ใช้ได้เฉพาะผู้ดูแลระบบ' }, 403);

    const { question } = await req.json();
    if (typeof question !== 'string' || !question.trim() || question.length > 500) {
      return json({ error: 'คำถามต้องมีความยาว 1-500 ตัวอักษร' }, 400);
    }

    const log = async (fields: Record<string, unknown>) => {
      await admin.from('chat_logs').insert({ auth_user_id: user.id, question, method: 'text_to_sql', ...fields });
    };

    // 1) LLM สร้าง SQL
    let sql: string | null = null;
    let reason = '';
    let lastErr = '';
    let rows: Record<string, unknown>[] | null = null;
    for (let attempt = 0; attempt < 2 && rows === null; attempt++) {
      const prompt = attempt === 0
        ? question
        : `${question}\n\nSQL ก่อนหน้า: ${sql}\nเกิดข้อผิดพลาด: ${lastErr}\nช่วยแก้ SQL ให้ถูกต้อง`;
      const parsed = parseSql(await callLLM(SQL_SYSTEM, prompt));
      sql = parsed.sql;
      reason = parsed.reason ?? '';
      if (!sql) break;
      // 2) รันแบบอ่านอย่างเดียวผ่านฟังก์ชันในฐานข้อมูล (ตรวจ SELECT เท่านั้น + role chat_readonly)
      const { data, error } = await admin.rpc('chat_run_select', { p_sql: sql, p_limit: 200 });
      if (error) { lastErr = error.message; continue; }
      rows = data as Record<string, unknown>[];
    }

    if (!sql) {
      const answer = `ตอบคำถามนี้จากข้อมูลในระบบไม่ได้${reason ? `: ${reason}` : ''}`;
      await log({ answer, tool_name: null, is_error: false, row_count: 0 });
      return json({ answer, sql: null, rows: [], columns: [], row_count: 0 });
    }
    if (rows === null) {
      const answer = 'สร้างคำสั่งค้นข้อมูลไม่สำเร็จ ลองถามใหม่ให้เจาะจงขึ้น';
      await log({ answer, generated_sql: sql, is_error: true, row_count: 0 });
      return json({ answer, sql, rows: [], columns: [], row_count: 0, detail: lastErr });
    }

    // 3) LLM สรุปคำตอบจากผลลัพธ์จริงเท่านั้น
    const sample = rows.slice(0, MAX_ROWS_TO_LLM);
    const answer = await callLLM(
      ANSWER_SYSTEM,
      `คำถาม: ${question}\n\nผลลัพธ์จากฐานข้อมูล (${rows.length} แถว${rows.length > sample.length ? ` แสดง ${sample.length} แถวแรก` : ''}):\n${JSON.stringify(sample)}`,
      600,
    );

    const views = [...new Set((sql.match(/v_[a-z0-9_]+/g) ?? []))].join(', ');
    await log({ answer, generated_sql: sql, tool_name: views, row_count: rows.length, is_error: false });
    return json({
      answer,
      sql,
      columns: rows.length ? Object.keys(rows[0]) : [],
      rows: rows.slice(0, 50),
      row_count: rows.length,
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
