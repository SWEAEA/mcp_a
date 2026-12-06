-- ============================================================
-- schema_unified.sql  v4  (AIE313 Mini Project)
-- ระบบรวม 3 ธุรกิจ: สปา (spa) / ยิม (gym) / ศูนย์รถหรู (car)  เชื่อมกันด้วยระบบสมาชิก "members"
-- ============================================================
-- # รันไฟล์เดียวจบใน Supabase SQL Editor (รันซ้ำได้ ทุกครั้งจะลบและสร้างใหม่)
-- # *** คำเตือน *** ไฟล์นี้ลบตารางเดิมของ v1-v3 และ schema spa / car / gym ทิ้ง ข้อมูลทั้งหมดเป็นข้อมูลจำลอง
-- # *** ต้องใช้ PostgreSQL 15 ขึ้นไป (Supabase ใช้ได้) เพราะใช้ FK แบบ ON DELETE SET NULL (col)
-- #
-- # แนวคิดหลัก: "สมาชิก 1 คน = 1 member ใช้ได้ทั้ง 3 ธุรกิจ"
-- #
-- #   auth.users (Supabase Auth: สมัคร/ล็อกอิน)
-- #        |  1:1
-- #   app_users (ตัวตนบุคคล + role customer/staff/admin)
-- #        |  1:1 (สร้างอัตโนมัติด้วย trigger เมื่อ role = customer)
-- #   members  (member_no, tier, points_balance)  <==== ศูนย์กลางที่เชื่อม 3 ธุรกิจ
-- #        |-- orders (shop_type = spa | gym | car)   การจองสปา / การสมัครยิม / คำสั่งซื้อรถ
-- #        |-- check_in_logs  เข้าใช้ยิม / มาสปา / ทดลองขับรถ
-- #        |-- feedbacks      ความคิดเห็นของทุกธุรกิจ
-- #        |-- point_transactions  แต้มสะสมรวมทุกธุรกิจ (ใช้แต้มที่ธุรกิจไหนก็ได้)
-- #
-- # สิ่งที่ "เชื่อมกัน" ระหว่าง 3 ระบบ:
-- #   1) members            สมาชิกคนเดียว ใช้ได้ทั้งสปา ยิม รถ (member_id เดียวใน orders ทุกธุรกิจ)
-- #   2) member_tiers + tier_benefits  ระดับสมาชิก standard/silver/gold/platinum ได้ส่วนลดต่างกันตามธุรกิจ
-- #   3) point_transactions แต้มสะสมกลางของทุกธุรกิจ
-- #   4) staff              พนักงานทุกธุรกิจ (นักนวด/เทรนเนอร์/ที่ปรึกษาขายรถ) ตารางเดียว แยกด้วย shop_type
-- #   5) branches           สาขา/โชว์รูมของทุกธุรกิจ ตารางเดียว
-- #   6) items              บริการสปา / แพ็กเกจยิม / รถ 1 คัน ตารางเดียว
-- #   7) orders, payments, check_in_logs, feedbacks, audit_logs  ใช้ร่วมกันทุกธุรกิจ
-- #   ส่วนที่เป็นของธุรกิจเดียว: car_customizations (ตัวเลือกตกแต่งรถ)
-- #
-- # ความถูกต้องของข้อมูล: FOREIGN KEY แบบ 2 คอลัมน์ (id, shop_type) ทำให้ฐานข้อมูลบังคับเองว่า
-- #   คำสั่งซื้อของสปาใช้ได้เฉพาะบริการ/พนักงาน/สาขาของสปา, การชำระเงินต้อง shop_type ตรงกับคำสั่งซื้อ ฯลฯ
-- #
-- # ธุรกิจใหม่ = เพิ่ม 1 แถวใน shop_types (+ items/branches/staff/tier_benefits ของธุรกิจนั้น) ไม่ต้องสร้างตารางใหม่
-- # สถานะของ orders: pending, confirmed, active, completed, cancelled, expired
-- # เวลาเก็บเป็น timestamptz (Asia/Bangkok): สปา = วัน+เวลานวด, ยิม = วันเริ่ม/สิ้นสุด, รถ = วันที่สั่ง
-- # members.points_balance เป็นค่าสรุป (cache) จาก point_transactions ใช้ลดการ SUM ทุกครั้ง

-- ============================================================
-- 0. RESET
-- ============================================================
DROP VIEW IF EXISTS
  public.v_spa_booking_detail, public.v_spa_therapist_performance,
  public.v_car_order_detail, public.v_car_options_revenue_by_model, public.v_car_revenue_by_model,
  public.v_gym_subscription_detail, public.v_gym_branch_checkins, public.v_branch_visits,
  public.v_revenue_by_module_month, public.v_revenue_by_shop_month, public.v_user_360, public.v_member_360,
  public.v_member_tier_summary, public.v_cross_shop_opportunity, public.v_tier_benefit_catalog,
  public.v_service_catalog, public.v_package_catalog, public.v_car_inventory,
  public.v_staff_directory, public.v_feedback_detail, public.v_order_overview
  CASCADE;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

DROP TABLE IF EXISTS
  public.chat_logs, public.audit_logs, public.point_transactions, public.feedbacks, public.payments,
  public.car_customizations, public.check_in_logs, public.orders, public.items, public.branches,
  public.staff, public.members, public.tier_benefits, public.member_tiers, public.shop_types, public.app_users,
  public.car_orders, public.cars, public.subscriptions, public.membership_packages,
  public.bookings, public.services
  CASCADE;

DROP FUNCTION IF EXISTS public.handle_new_auth_user() CASCADE;
DROP FUNCTION IF EXISTS public.handle_new_member() CASCADE;
DROP FUNCTION IF EXISTS public.chat_run_select(text, int);
DROP FUNCTION IF EXISTS public.seed_hash(text);
DROP FUNCTION IF EXISTS public.is_admin() CASCADE;
DROP FUNCTION IF EXISTS public.current_member_id() CASCADE;
DROP FUNCTION IF EXISTS public.can_view_analytics() CASCADE;
DROP SEQUENCE IF EXISTS public.member_no_seq;

DROP SCHEMA IF EXISTS spa CASCADE;
DROP SCHEMA IF EXISTS car CASCADE;
DROP SCHEMA IF EXISTS gym CASCADE;

-- # ใช้กันพนักงานนวดจองซ้อนเวลา (EXCLUDE constraint)
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ============================================================
-- 1. ตารางอ้างอิงกลาง: ประเภทธุรกิจ, ระดับสมาชิก, สิทธิประโยชน์ตามระดับ
-- ============================================================
CREATE TABLE public.shop_types (
  shop_type    varchar(20) PRIMARY KEY,
  shop_name    varchar(100) NOT NULL,
  staff_title  varchar(50),    -- ชื่อเรียกพนักงาน เช่น พนักงานนวด
  item_title   varchar(50)     -- ชื่อเรียกสินค้า/บริการ เช่น บริการ, แพ็กเกจ, รถ
);

-- # ระดับสมาชิก: min_spend = ยอดใช้จ่ายสะสมรวมทุกธุรกิจขั้นต่ำของระดับนั้น (ใช้วิเคราะห์การเลื่อนระดับ)
CREATE TABLE public.member_tiers (
  tier              varchar(20) PRIMARY KEY,
  tier_name         varchar(50) NOT NULL,
  min_spend         numeric(12,2) NOT NULL CHECK (min_spend >= 0),
  point_multiplier  numeric(3,2)  NOT NULL CHECK (point_multiplier > 0),
  sort_order        smallint NOT NULL UNIQUE
);

-- # ส่วนลดของแต่ละระดับ แยกตามธุรกิจ (ความสัมพันธ์ M:N ระหว่าง member_tiers กับ shop_types)
CREATE TABLE public.tier_benefits (
  tier          varchar(20) NOT NULL REFERENCES public.member_tiers(tier) ON DELETE CASCADE,
  shop_type     varchar(20) NOT NULL REFERENCES public.shop_types(shop_type) ON DELETE CASCADE,
  discount_pct  numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  perk          varchar(150),
  PRIMARY KEY (tier, shop_type)
);

-- ============================================================
-- 2. ผู้ใช้ สมาชิก และพนักงาน
-- ============================================================
-- # app_users: 1 แถว = 1 บุคคลจริง  role: customer = ลูกค้า/สมาชิก, staff = พนักงาน, admin = ผู้ดูแล
-- # auth_user_id เชื่อมกับ Supabase Auth (Registration/Login)
CREATE TABLE public.app_users (
  user_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id  uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name     varchar(100) NOT NULL,
  email         varchar(100) UNIQUE,
  phone         varchar(20),
  role          varchar(20) NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','staff','admin')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_email_required CHECK (role = 'staff' OR email IS NOT NULL)
);

CREATE SEQUENCE public.member_no_seq START 1;

-- # members: ตารางสมาชิกกลาง (ศูนย์กลางที่เชื่อม สปา / ยิม / รถ) ลูกค้า 1 คน = 1 สมาชิก
CREATE TABLE public.members (
  member_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         uuid NOT NULL UNIQUE REFERENCES public.app_users(user_id) ON DELETE CASCADE,
  member_no       varchar(12) NOT NULL UNIQUE DEFAULT ('M' || lpad(nextval('public.member_no_seq')::text, 5, '0')),
  tier            varchar(20) NOT NULL DEFAULT 'standard' REFERENCES public.member_tiers(tier),
  points_balance  int NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  status          varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  joined_at       date NOT NULL DEFAULT current_date
);

-- # พนักงานทุกธุรกิจอยู่ตารางเดียว ประเภทดูที่ shop_type: spa = พนักงานนวด, gym = เทรนเนอร์, car = ที่ปรึกษาขาย
CREATE TABLE public.staff (
  staff_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL UNIQUE REFERENCES public.app_users(user_id) ON DELETE CASCADE,
  shop_type  varchar(20) NOT NULL REFERENCES public.shop_types(shop_type),
  specialty  varchar(100),
  status     varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','on_leave')),
  UNIQUE (staff_id, shop_type)   -- ใช้เป็นเป้าหมายของ FK 2 คอลัมน์จาก orders
);

-- # สาขา/โชว์รูมของทุกธุรกิจ
CREATE TABLE public.branches (
  branch_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_type    varchar(20) NOT NULL REFERENCES public.shop_types(shop_type),
  branch_name  varchar(60) NOT NULL,
  province     varchar(50),
  UNIQUE (branch_id, shop_type),
  UNIQUE (shop_type, branch_name)
);

-- ============================================================
-- 2.1 ฟังก์ชันช่วยตรวจสิทธิ์ และ trigger สร้าง app_users/members อัตโนมัติ
-- ============================================================
-- # SECURITY DEFINER เพื่อให้ RLS ไม่วนซ้ำเมื่ออ่าน app_users/members
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_users WHERE auth_user_id = auth.uid() AND role = 'admin')
$$;

CREATE OR REPLACE FUNCTION public.current_member_id()
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.member_id FROM public.members m
  JOIN public.app_users u ON u.user_id = m.user_id
  WHERE u.auth_user_id = auth.uid()
  LIMIT 1
$$;

-- # ประตูของวิววิเคราะห์: admin, role อ่านอย่างเดียวของ Chat, หรือ SQL Editor/service_role เท่านั้น
-- # ไม่ใช้ SECURITY DEFINER เพื่อให้ current_user เป็นผู้เรียกจริง
CREATE OR REPLACE FUNCTION public.can_view_analytics()
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT public.is_admin() OR current_user IN ('chat_readonly', 'postgres', 'service_role', 'supabase_admin')
$$;

-- # ลูกค้าใหม่ (role = customer) -> สร้างแถว members ให้อัตโนมัติ ไม่ว่าสมัครผ่านเว็บหรือ INSERT เอง
CREATE OR REPLACE FUNCTION public.handle_new_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.members (user_id) VALUES (NEW.user_id) ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_app_users_member_ins
  AFTER INSERT ON public.app_users
  FOR EACH ROW WHEN (NEW.role = 'customer')
  EXECUTE FUNCTION public.handle_new_member();

CREATE TRIGGER trg_app_users_member_upd
  AFTER UPDATE OF role ON public.app_users
  FOR EACH ROW WHEN (NEW.role = 'customer' AND OLD.role IS DISTINCT FROM NEW.role)
  EXECUTE FUNCTION public.handle_new_member();

-- # สมัครสมาชิกผ่านเว็บ (Supabase Auth) -> สร้าง app_users (+ members ผ่าน trigger ด้านบน)
-- # ถ้าอีเมลตรงกับแถวเดิมที่ "ยังไม่มีเจ้าของ" และไม่ใช่ admin จะผูกเข้าแถวเดิม (กันสมัครอีเมลแอดมินแล้วได้สิทธิ์)
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.app_users (auth_user_id, full_name, email, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.email,
    'customer'
  )
  ON CONFLICT (email) DO UPDATE SET auth_user_id = EXCLUDED.auth_user_id
  WHERE public.app_users.auth_user_id IS NULL AND public.app_users.role <> 'admin';
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ============================================================
-- 3. items: สินค้า/บริการของทุกธุรกิจ
-- ============================================================
-- # spa: บริการนวด (duration_unit = minute)   gym: แพ็กเกจสมาชิก (duration_unit = month)
-- # car: รถ 1 คัน = 1 แถว  item_code = VIN, item_name = รุ่น, price = ราคารถ, attributes เก็บ engine_type
-- # attributes (jsonb) เก็บคุณสมบัติเฉพาะธุรกิจ เพื่อรองรับธุรกิจใหม่โดยไม่ต้องเพิ่มคอลัมน์
CREATE TABLE public.items (
  item_id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_type       varchar(20) NOT NULL REFERENCES public.shop_types(shop_type),
  item_code       varchar(50),
  item_name       varchar(100) NOT NULL,
  price           numeric(12,2) CHECK (price >= 0),
  duration_value  int CHECK (duration_value > 0),
  duration_unit   varchar(10) CHECK (duration_unit IN ('minute','day','month')),
  description     text,
  attributes      jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (item_id, shop_type),
  UNIQUE (shop_type, item_code),
  CONSTRAINT chk_duration_pair CHECK ((duration_value IS NULL) = (duration_unit IS NULL))
);

-- ============================================================
-- 4. orders: รายการธุรกรรมของทุกธุรกิจ  (member_id เดียวกันใช้ได้ทั้ง 3 ธุรกิจ)
-- ============================================================
-- # สปา = การจองคิว (start_at/end_at = เวลานวด)   ยิม = การสมัครแพ็กเกจ (start_at/end_at = วันเริ่ม/สิ้นสุด)
-- # รถ = คำสั่งซื้อ (start_at = วันที่สั่ง, end_at = NULL)
-- # FK 2 คอลัมน์ (item_id, shop_type) (staff_id, shop_type) (branch_id, shop_type) บังคับให้เป็นของธุรกิจเดียวกับ order
CREATE TABLE public.orders (
  order_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_type   varchar(20) NOT NULL REFERENCES public.shop_types(shop_type),
  member_id   bigint NOT NULL REFERENCES public.members(member_id) ON DELETE RESTRICT,
  staff_id    bigint,
  item_id     bigint NOT NULL,
  branch_id   bigint,
  start_at    timestamptz NOT NULL,
  end_at      timestamptz,
  status      varchar(20) NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending','confirmed','active','completed','cancelled','expired')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, shop_type),
  CHECK (end_at IS NULL OR end_at > start_at),
  CONSTRAINT fk_orders_item   FOREIGN KEY (item_id, shop_type)   REFERENCES public.items(item_id, shop_type) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_staff  FOREIGN KEY (staff_id, shop_type)  REFERENCES public.staff(staff_id, shop_type)
             ON DELETE SET NULL (staff_id),
  CONSTRAINT fk_orders_branch FOREIGN KEY (branch_id, shop_type) REFERENCES public.branches(branch_id, shop_type)
             ON DELETE SET NULL (branch_id),
  -- # พนักงานนวดคนเดียวกันห้ามมีคิวซ้อนเวลา (เฉพาะสปา ไม่นับคิวที่ยกเลิก)
  CONSTRAINT no_therapist_overlap EXCLUDE USING gist (
    staff_id WITH =, tstzrange(start_at, end_at) WITH &&
  ) WHERE (shop_type = 'spa' AND status <> 'cancelled' AND end_at IS NOT NULL)
);

-- # ตัวเลือกตกแต่งรถ: ใช้ได้เฉพาะ order ของ shop_type = car 1 order มีได้ 1 ชุด
CREATE TABLE public.car_customizations (
  config_id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id           bigint NOT NULL UNIQUE,
  shop_type          varchar(20) NOT NULL DEFAULT 'car' CHECK (shop_type = 'car'),
  exterior_color     varchar(50) NOT NULL,
  interior_material  varchar(50) NOT NULL,
  options_price      numeric(12,2) NOT NULL CHECK (options_price >= 0),
  CONSTRAINT fk_custom_order FOREIGN KEY (order_id, shop_type) REFERENCES public.orders(order_id, shop_type) ON DELETE CASCADE
);

-- ============================================================
-- 5. ตารางที่ใช้ร่วมกันทุกธุรกิจ
-- ============================================================
-- # payments: gross_amount = ราคาก่อนลด, discount_amount = ส่วนลดตามระดับสมาชิก, amount = ยอดสุทธิที่จ่ายจริง
CREATE TABLE public.payments (
  payment_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id         bigint NOT NULL UNIQUE,
  shop_type        varchar(20) NOT NULL,
  payment_date     timestamptz NOT NULL DEFAULT now(),
  gross_amount     numeric(14,2) NOT NULL CHECK (gross_amount >= 0),
  discount_amount  numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  amount           numeric(14,2) NOT NULL CHECK (amount >= 0),
  payment_method   varchar(20) NOT NULL CHECK (payment_method IN ('cash','credit_card','promptpay','transfer')),
  CONSTRAINT chk_net_amount CHECK (amount = gross_amount - discount_amount),
  CONSTRAINT fk_payment_order FOREIGN KEY (order_id, shop_type) REFERENCES public.orders(order_id, shop_type) ON DELETE CASCADE
);

-- # การมาใช้บริการที่สาขา: ยิม = เข้าออกกำลังกาย, สปา = มาถึงร้าน, รถ = ทดลองขับที่โชว์รูม
CREATE TABLE public.check_in_logs (
  log_id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id      bigint NOT NULL REFERENCES public.members(member_id) ON DELETE CASCADE,
  shop_type      varchar(20) NOT NULL REFERENCES public.shop_types(shop_type),
  branch_id      bigint NOT NULL,
  order_id       bigint,
  check_in_time  timestamptz NOT NULL DEFAULT now(),
  visit_type     varchar(20) NOT NULL DEFAULT 'workout' CHECK (visit_type IN ('workout','spa_visit','test_drive')),
  remark         text,
  CONSTRAINT fk_checkin_branch FOREIGN KEY (branch_id, shop_type) REFERENCES public.branches(branch_id, shop_type),
  CONSTRAINT fk_checkin_order  FOREIGN KEY (order_id, shop_type)  REFERENCES public.orders(order_id, shop_type)
             ON DELETE SET NULL (order_id)
);

CREATE TABLE public.feedbacks (
  feedback_id  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id    bigint NOT NULL REFERENCES public.members(member_id) ON DELETE CASCADE,
  shop_type    varchar(20) NOT NULL REFERENCES public.shop_types(shop_type),
  order_id     bigint,
  rating       smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  message      text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_feedback_order FOREIGN KEY (order_id, shop_type) REFERENCES public.orders(order_id, shop_type)
             ON DELETE SET NULL (order_id)
);

-- # แต้มสะสมกลาง: earn = ได้แต้มจากการจ่ายเงิน, redeem = ใช้แต้ม (ค่าลบ), bonus = โบนัส, expire = หมดอายุ
CREATE TABLE public.point_transactions (
  point_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id   bigint NOT NULL REFERENCES public.members(member_id) ON DELETE CASCADE,
  order_id    bigint REFERENCES public.orders(order_id) ON DELETE SET NULL,
  points      int NOT NULL CHECK (points <> 0),
  reason      varchar(20) NOT NULL CHECK (reason IN ('earn','redeem','bonus','expire')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- # shop_type เป็น NULL = การทำงานของระบบโดยรวม
CREATE TABLE public.audit_logs (
  log_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id      uuid REFERENCES public.app_users(user_id) ON DELETE SET NULL,
  shop_type     varchar(20) REFERENCES public.shop_types(shop_type),
  action        varchar(50) NOT NULL,
  target_table  varchar(50),
  details       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- # ประวัติ Chat (งานพิเศษ +คะแนน และนับเป็นตารางหนึ่ง)
CREATE TABLE public.chat_logs (
  chat_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  auth_user_id   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  question       text NOT NULL,
  method         varchar(20) NOT NULL DEFAULT 'text_to_sql',   -- text_to_sql | tool_call | mcp
  generated_sql  text,                                         -- หลักฐาน: SQL ที่ LLM สร้าง
  tool_name      text,                                         -- หลักฐาน: ชื่อ Tool/View ที่ถูกเรียก
  row_count      int,
  answer         text,
  is_error       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 6. ข้อมูลจำลอง
-- ============================================================
-- # seed_hash: ตัวสุ่มแบบ "คงที่" (ข้อความเดิม -> เลขเดิม) ผลเหมือนเดิมทุกครั้งที่รัน (ลบทิ้งท้ายส่วนที่ 6)
CREATE FUNCTION public.seed_hash(p text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT hashtext(p) & 2147483647 $$;

-- 6.1 ประเภทธุรกิจ ระดับสมาชิก สิทธิประโยชน์ สาขา
INSERT INTO public.shop_types (shop_type, shop_name, staff_title, item_title) VALUES
  ('spa', 'สปา',   'พนักงานนวด',   'บริการ'),
  ('car', 'รถหรู', 'ที่ปรึกษาขาย', 'รถ'),
  ('gym', 'ยิม',   'เทรนเนอร์',    'แพ็กเกจสมาชิก');

INSERT INTO public.member_tiers (tier, tier_name, min_spend, point_multiplier, sort_order) VALUES
  ('standard', 'Standard', 0,       1.00, 1),
  ('silver',   'Silver',   50000,   1.25, 2),
  ('gold',     'Gold',     200000,  1.50, 3),
  ('platinum', 'Platinum', 1000000, 2.00, 4);

INSERT INTO public.tier_benefits (tier, shop_type, discount_pct, perk) VALUES
  ('standard', 'spa', 0,  NULL),
  ('standard', 'gym', 0,  NULL),
  ('standard', 'car', 0,  NULL),
  ('silver',   'spa', 5,  'ส่วนลดบริการสปา 5%'),
  ('silver',   'gym', 5,  'ส่วนลดแพ็กเกจยิม 5%'),
  ('silver',   'car', 0,  'ล้างรถฟรี 1 ครั้ง/ปี'),
  ('gold',     'spa', 10, 'ส่วนลดบริการสปา 10% + เครื่องดื่มฟรี'),
  ('gold',     'gym', 10, 'ส่วนลดแพ็กเกจยิม 10% + เทรนเนอร์แนะนำ 1 ครั้ง'),
  ('gold',     'car', 1,  'ส่วนลดตัวเลือกตกแต่ง/ออปชัน 1% + ตรวจเช็กฟรี'),
  ('platinum', 'spa', 15, 'ส่วนลดบริการสปา 15% + ห้องวีไอพี'),
  ('platinum', 'gym', 15, 'ส่วนลดแพ็กเกจยิม 15% + เทรนเนอร์ส่วนตัว 2 ครั้ง'),
  ('platinum', 'car', 2,  'ส่วนลด 2% + Concierge ส่งมอบรถถึงบ้าน');

INSERT INTO public.branches (shop_type, branch_name, province) VALUES
  ('spa', 'สปา สุขุมวิท',      'กรุงเทพฯ'),
  ('spa', 'สปา สีลม',          'กรุงเทพฯ'),
  ('spa', 'สปา เชียงใหม่',     'เชียงใหม่'),
  ('gym', 'สาขาสุขุมวิท',      'กรุงเทพฯ'),
  ('gym', 'สาขาสาทร',          'กรุงเทพฯ'),
  ('gym', 'สาขาลาดพร้าว',      'กรุงเทพฯ'),
  ('gym', 'สาขาเชียงใหม่',     'เชียงใหม่'),
  ('car', 'โชว์รูม พระราม 9',  'กรุงเทพฯ'),
  ('car', 'โชว์รูม เชียงใหม่', 'เชียงใหม่');

-- 6.2 ผู้ใช้: ลูกค้า 42 คน (สมชาย/สมหญิง + จำลอง 40 คน) และผู้ดูแล 1 คน
-- # trigger trg_app_users_member_ins สร้างแถว members ให้ลูกค้าทุกคนอัตโนมัติ
INSERT INTO public.app_users (full_name, email, phone, role) VALUES
  ('สมชาย ใจดี',        'somchai@email.com', '0812345678', 'customer'),
  ('สมหญิง รักสวย',     'somying@email.com', '0898765432', 'customer'),
  ('ผู้ดูแลระบบ AIE313', 'admin@aie313.com',  NULL,         'admin');

INSERT INTO public.app_users (full_name, email, phone, role)
SELECT
  (ARRAY['วิภา','ธนากร','พิมพ์ชนก','ณัฐพล','กมลชนก','ปริญญา','สุนิสา','ภูริท','อรอุมา','ชยพล',
         'นภัสสร','วรเมธ','ศิริพร','กิตติพงษ์','รัตนา','ปรเมศวร์','เบญจมาศ','อนุชา','จิราพร','สิทธิชัย'])[(n - 1) % 20 + 1]
    || ' ' ||
  (ARRAY['มั่นคง','สุขสม','พงษ์ไพร','แก้วมณี','ศรีสุข','ทองดี','วงศ์ใหญ่','บุญมา','เจริญผล','สายสุวรรณ',
         'พรหมมา','คงเจริญ','ชัยมงคล','นามวงศ์','อินทรสุข','ภักดีวงศ์','มีสุข','รุ่งเรือง','จันทร์เพ็ญ','สว่างวงศ์'])[((n - 1) * 3 + (n - 1) / 20) % 20 + 1],
  'user' || lpad(n::text, 2, '0') || '@example.com',
  '08' || lpad(((n * 7919) % 100000000)::text, 8, '0'),
  'customer'
FROM generate_series(1, 40) AS n;

-- # กำหนดระดับสมาชิกและวันที่สมัครแบบคงที่ (standard 40% / silver 30% / gold 20% / platinum 10%)
UPDATE public.members m
SET tier = CASE WHEN x.h % 10 < 4 THEN 'standard'
                WHEN x.h % 10 < 7 THEN 'silver'
                WHEN x.h % 10 < 9 THEN 'gold'
                ELSE 'platinum' END,
    joined_at = DATE '2026-01-01' + (x.h % 300)
FROM (SELECT m2.member_id, public.seed_hash(u.email) AS h
      FROM public.members m2 JOIN public.app_users u ON u.user_id = m2.user_id) x
WHERE x.member_id = m.member_id;

-- # ข้อมูลตัวอย่างสำหรับสาธิต: สมชาย = Gold, สมหญิง = Silver
UPDATE public.members SET tier = 'gold'
WHERE user_id = (SELECT user_id FROM public.app_users WHERE email = 'somchai@email.com');
UPDATE public.members SET tier = 'silver'
WHERE user_id = (SELECT user_id FROM public.app_users WHERE email = 'somying@email.com');

-- 6.3 พนักงาน 20 คน (spa 8 / gym 6 / car 6) สร้าง app_users แล้วผูกใน staff ในคำสั่งเดียว
WITH s(name, phone, email, shop_type, specialty, status) AS (VALUES
  ('พนักงานนวด A (คุณนภา)',   '0821112222', NULL::text, 'spa', 'Thai Massage',        'active'),
  ('พนักงานนวด B (คุณมะลิ)',  '0823334444', NULL, 'spa', 'Aroma Therapy',       'active'),
  ('พนักงานนวด C (คุณสมศรี)', '0825556666', NULL, 'spa', 'Oil Massage',         'active'),
  ('พนักงานนวด D (คุณวันดี)', '0827778888', NULL, 'spa', 'Foot Massage',        'active'),
  ('พนักงานนวด E (คุณจันทร์)','0829990000', NULL, 'spa', 'Herbal Compress',     'active'),
  ('พนักงานนวด F (คุณพิกุล)', '0831112233', NULL, 'spa', 'Body Scrub / Facial', 'active'),
  ('พนักงานนวด G (คุณลำดวน)', '0834445566', NULL, 'spa', 'Thai Massage',        'on_leave'),
  ('พนักงานนวด H (คุณบัว)',   '0837778899', NULL, 'spa', 'Aroma Therapy',       'inactive'),
  ('เทรนเนอร์ มาร์ค',  '0841110000', NULL, 'gym', 'Weight Training / Bodybuilding', 'active'),
  ('เทรนเนอร์ แอน',    '0841110001', NULL, 'gym', 'Yoga / Functional Training',     'active'),
  ('เทรนเนอร์ บอส',    '0841110002', NULL, 'gym', 'Boxing / HIIT',                  'active'),
  ('เทรนเนอร์ มินท์',  '0841110003', NULL, 'gym', 'Pilates / Mobility',             'active'),
  ('เทรนเนอร์ เจมส์',  '0841110004', NULL, 'gym', 'CrossFit / Strength',            'active'),
  ('เทรนเนอร์ นุ่น',   '0841110005', NULL, 'gym', 'Nutrition / Weight Loss',        'inactive'),
  ('ที่ปรึกษา ธนพล',    '0831110001', 'consultant01@luxurycars.com', 'car', 'Sedan / Executive', 'active'),
  ('ที่ปรึกษา พิมพ์ใจ',  '0831110002', 'consultant02@luxurycars.com', 'car', 'SUV',               'active'),
  ('ที่ปรึกษา ศุภกร',   '0831110003', 'consultant03@luxurycars.com', 'car', 'Sports / Coupe',    'active'),
  ('ที่ปรึกษา ชนิดา',   '0831110004', 'consultant04@luxurycars.com', 'car', 'Electric',          'active'),
  ('ที่ปรึกษา วรเมธ',   '0831110005', 'consultant05@luxurycars.com', 'car', 'Sedan / Executive', 'active'),
  ('ที่ปรึกษา อัญชลี',  '0831110006', 'consultant06@luxurycars.com', 'car', 'SUV',               'active')
),
ins AS (
  INSERT INTO public.app_users (full_name, phone, email, role)
  SELECT name, phone, email, 'staff' FROM s
  RETURNING user_id, full_name
)
INSERT INTO public.staff (user_id, shop_type, specialty, status)
SELECT ins.user_id, s.shop_type, s.specialty, s.status
FROM ins JOIN s ON s.name = ins.full_name;

-- 6.4 items: บริการสปา 8 / แพ็กเกจยิม 5 / รถ 45 คัน (มีราคารถ)
INSERT INTO public.items (shop_type, item_name, price, duration_value, duration_unit, description) VALUES
  ('spa', 'นวดไทยโบราณ (Thai Massage)',        500.00,  60, 'minute', NULL),
  ('spa', 'นวดอโรมาเธอราพี (Aroma Massage)',   1200.00, 90, 'minute', NULL),
  ('spa', 'นวดน้ำมัน (Oil Massage)',            800.00,  60, 'minute', NULL),
  ('spa', 'นวดเท้า (Foot Massage)',             400.00,  60, 'minute', NULL),
  ('spa', 'นวดประคบสมุนไพร (Herbal Compress)', 1000.00, 90, 'minute', NULL),
  ('spa', 'สครับผิวกาย (Body Scrub)',           900.00,  60, 'minute', NULL),
  ('spa', 'ทรีตเมนต์หน้า (Facial)',             700.00,  45, 'minute', NULL),
  ('spa', 'สปาคู่ (Couple Spa)',               2500.00, 120, 'minute', NULL),
  ('gym', 'Monthly Pass (1 เดือน)',    1500.00,  1, 'month', 'เข้าใช้บริการฟิตเนสไม่จำกัดเวลา 1 เดือน'),
  ('gym', 'Annual Pass (1 ปี)',       14000.00, 12, 'month', 'เข้าใช้บริการฟิตเนส 1 ปี พร้อมสิทธิ์เข้าคลาสฟรี'),
  ('gym', 'Quarterly Pass (3 เดือน)',  4000.00,  3, 'month', 'เข้าใช้บริการฟิตเนส 3 เดือน'),
  ('gym', 'Half-Year Pass (6 เดือน)',  7500.00,  6, 'month', 'เข้าใช้บริการฟิตเนส 6 เดือน พร้อมคลาสกลุ่ม'),
  ('gym', 'Student Pass (1 เดือน)',    1000.00,  1, 'month', 'ราคานักศึกษา เข้าใช้บริการ 1 เดือน');

INSERT INTO public.items (shop_type, item_code, item_name, price, attributes)
SELECT 'car', 'LUX' || lpad(g::text, 14, '0'),
       (ARRAY['Mercedes-Benz S-Class','BMW 7 Series','Audi A8','Porsche Taycan',
              'Lexus LS 500','Bentley Continental GT','Range Rover Autobiography','Maserati Ghibli'])[g % 8 + 1],
       (ARRAY[9900000, 8500000, 7800000, 8200000, 6900000, 24000000, 15500000, 8900000])[g % 8 + 1],
       jsonb_build_object('engine_type',
         (ARRAY['V6 Hybrid','V8 Petrol','V6 Petrol','Electric',
                'V6 Hybrid','W12 Petrol','V8 Petrol','V6 Petrol'])[g % 8 + 1])
FROM generate_series(1, 45) AS g;

-- 6.5 orders สปา: การจอง (สุ่มแบบคงที่ 90 รายการ ตัดรายการที่คิวพนักงานซ้อนกันทิ้งด้วย ON CONFLICT DO NOTHING)
WITH gen AS (SELECT g FROM generate_series(1, 90) AS g),
cu AS (SELECT member_id, row_number() OVER (ORDER BY member_no) AS rn, count(*) OVER () AS cnt
       FROM public.members),
th AS (SELECT staff_id, row_number() OVER (ORDER BY staff_id) AS rn, count(*) OVER () AS cnt
       FROM public.staff WHERE shop_type = 'spa' AND status = 'active'),
sv AS (SELECT item_id, duration_value, row_number() OVER (ORDER BY item_id) AS rn, count(*) OVER () AS cnt
       FROM public.items WHERE shop_type = 'spa'),
br AS (SELECT branch_id, row_number() OVER (ORDER BY branch_id) AS rn, count(*) OVER () AS cnt
       FROM public.branches WHERE shop_type = 'spa'),
base AS (
  SELECT gen.g, cu.member_id, th.staff_id, sv.item_id, sv.duration_value, br.branch_id,
         ((DATE '2026-08-01' + (public.seed_hash('d' || gen.g) % 120))
           + make_time(9 + public.seed_hash('h' || gen.g) % 9, (public.seed_hash('m' || gen.g) % 2) * 30, 0))
           AT TIME ZONE 'Asia/Bangkok' AS start_at
  FROM gen
  JOIN cu ON cu.rn = public.seed_hash('c' || gen.g) % cu.cnt + 1
  JOIN th ON th.rn = public.seed_hash('t' || gen.g) % th.cnt + 1
  JOIN sv ON sv.rn = public.seed_hash('s' || gen.g) % sv.cnt + 1
  JOIN br ON br.rn = public.seed_hash('b' || gen.g) % br.cnt + 1
)
INSERT INTO public.orders (shop_type, member_id, staff_id, item_id, branch_id, start_at, end_at, status)
SELECT 'spa', member_id, staff_id, item_id, branch_id, start_at,
       start_at + make_interval(mins => duration_value),
       -- # ก่อน 9 พ.ย. 2026 = เสร็จสิ้น, หลังจากนั้น = ยืนยัน/รอ, ทุกแถวที่ g หาร 9 ลงตัว = ยกเลิก
       CASE WHEN g % 9 = 0 THEN 'cancelled'
            WHEN start_at < TIMESTAMPTZ '2026-11-09 00:00+07' THEN 'completed'
            WHEN g % 2 = 0 THEN 'confirmed'
            ELSE 'pending' END
FROM base
ORDER BY g
ON CONFLICT DO NOTHING;

-- 6.6 orders ยิม: การสมัคร (สมาชิก 1 คน = 1 การสมัคร ไม่ซ้อนกัน)
-- # สมชาย/สมหญิงใช้ข้อมูลตัวอย่างเดิม (Annual + เทรนเนอร์มาร์ค / Monthly)
INSERT INTO public.orders (shop_type, member_id, staff_id, item_id, branch_id, start_at, end_at, status)
SELECT 'gym', m.member_id, tr.staff_id, it.item_id, br.branch_id,
       TIMESTAMPTZ '2026-11-01 00:00+07', TIMESTAMPTZ '2027-11-01 00:00+07', 'active'
FROM public.app_users u
JOIN public.members m   ON m.user_id = u.user_id
JOIN public.items it    ON it.shop_type = 'gym' AND it.item_name = 'Annual Pass (1 ปี)'
JOIN public.app_users tu ON tu.full_name = 'เทรนเนอร์ มาร์ค'
JOIN public.staff tr    ON tr.user_id = tu.user_id
JOIN public.branches br ON br.shop_type = 'gym' AND br.branch_name = 'สาขาสุขุมวิท'
WHERE u.email = 'somchai@email.com';

INSERT INTO public.orders (shop_type, member_id, staff_id, item_id, branch_id, start_at, end_at, status)
SELECT 'gym', m.member_id, NULL, it.item_id, br.branch_id,
       TIMESTAMPTZ '2026-11-05 00:00+07', TIMESTAMPTZ '2026-12-05 00:00+07', 'active'
FROM public.app_users u
JOIN public.members m   ON m.user_id = u.user_id
JOIN public.items it    ON it.shop_type = 'gym' AND it.item_name = 'Monthly Pass (1 เดือน)'
JOIN public.branches br ON br.shop_type = 'gym' AND br.branch_name = 'สาขาสาทร'
WHERE u.email = 'somying@email.com';

-- # ลูกค้าจำลองประมาณ 5 ใน 6 คนสมัครยิม (คัดแบบคงที่ด้วย seed_hash)
WITH m AS (
  SELECT mb.member_id, row_number() OVER (ORDER BY mb.member_no) AS rn
  FROM public.members mb
  JOIN public.app_users u ON u.user_id = mb.user_id
  WHERE u.email NOT IN ('somchai@email.com', 'somying@email.com')
    AND public.seed_hash('gym' || u.email) % 6 <> 0
),
p AS (SELECT item_id, duration_value, row_number() OVER (ORDER BY item_id) AS rn, count(*) OVER () AS cnt
      FROM public.items WHERE shop_type = 'gym'),
t AS (SELECT staff_id, row_number() OVER (ORDER BY staff_id) AS rn, count(*) OVER () AS cnt
      FROM public.staff WHERE shop_type = 'gym' AND status = 'active'),
gb AS (SELECT branch_id, row_number() OVER (ORDER BY branch_id) AS rn, count(*) OVER () AS cnt
       FROM public.branches WHERE shop_type = 'gym'),
base AS (
  SELECT m.rn, m.member_id, p.item_id, p.duration_value, gb.branch_id,
         CASE WHEN public.seed_hash('nt' || m.rn) % 3 = 0 THEN NULL ELSE t.staff_id END AS staff_id,
         DATE '2026-05-01' + public.seed_hash('sd' || m.rn) % 150 AS start_date
  FROM m
  JOIN p  ON p.rn  = public.seed_hash('pk' || m.rn) % p.cnt + 1
  JOIN t  ON t.rn  = public.seed_hash('tr' || m.rn) % t.cnt + 1
  JOIN gb ON gb.rn = public.seed_hash('gb' || m.rn) % gb.cnt + 1
),
fin AS (SELECT base.*, (start_date + make_interval(months => duration_value))::date AS end_date FROM base)
INSERT INTO public.orders (shop_type, member_id, staff_id, item_id, branch_id, start_at, end_at, status)
SELECT 'gym', member_id, staff_id, item_id, branch_id,
       start_date::timestamp AT TIME ZONE 'Asia/Bangkok',
       end_date::timestamp AT TIME ZONE 'Asia/Bangkok',
       CASE WHEN public.seed_hash('cx' || rn) % 12 = 0 THEN 'cancelled'
            WHEN end_date < DATE '2026-11-09' THEN 'expired'
            ELSE 'active' END
FROM fin
ORDER BY rn;

-- 6.7 orders รถ: คำสั่งซื้อ 40 รายการ (รถคันที่ g = คำสั่งซื้อที่ g) 25 completed / 8 confirmed / 5 pending / 2 cancelled
WITH cu AS (
  SELECT member_id, row_number() OVER (ORDER BY member_no) AS rn, count(*) OVER () AS cnt
  FROM public.members
),
cs AS (
  SELECT staff_id, row_number() OVER (ORDER BY staff_id) AS rn, count(*) OVER () AS cnt
  FROM public.staff WHERE shop_type = 'car'
),
cb AS (
  SELECT branch_id, row_number() OVER (ORDER BY branch_id) AS rn, count(*) OVER () AS cnt
  FROM public.branches WHERE shop_type = 'car'
),
lc AS (SELECT item_id, row_number() OVER (ORDER BY item_code) AS rn FROM public.items WHERE shop_type = 'car')
INSERT INTO public.orders (shop_type, member_id, staff_id, item_id, branch_id, start_at, end_at, status)
SELECT 'car', cu.member_id, cs.staff_id, lc.item_id, cb.branch_id,
       TIMESTAMPTZ '2026-06-01 10:00+07' + make_interval(days => g * 4), NULL,
       CASE WHEN g <= 25 THEN 'completed'
            WHEN g <= 33 THEN 'confirmed'
            WHEN g <= 38 THEN 'pending'
            ELSE 'cancelled' END
FROM generate_series(1, 40) AS g
JOIN lc ON lc.rn = g
JOIN cu ON cu.rn = public.seed_hash('co' || g) % cu.cnt + 1
JOIN cs ON cs.rn = public.seed_hash('cc' || g) % cs.cnt + 1
JOIN cb ON cb.rn = public.seed_hash('cb' || g) % cb.cnt + 1;

-- # ตัวเลือกตกแต่ง 1 ชุดต่อ 1 คำสั่งซื้อรถ ราคาสุ่มแบบคงที่ 50,000 - 362,000 บาท
INSERT INTO public.car_customizations (order_id, exterior_color, interior_material, options_price)
SELECT o.order_id,
       (ARRAY['Obsidian Black','Pearl White','Midnight Blue','Silver Metallic','British Racing Green','Ruby Red'])[public.seed_hash('ec' || o.order_id) % 6 + 1],
       (ARRAY['Nappa Leather','Alcantara','Semi-Aniline Leather','Wood & Leather'])[public.seed_hash('im' || o.order_id) % 4 + 1],
       (50000 + (public.seed_hash('op' || o.order_id) % 40) * 8000)::numeric(12,2)
FROM public.orders o
WHERE o.shop_type = 'car';

-- 6.8 การชำระเงิน: ส่วนลด = ราคาก่อนลด x ส่วนลดของระดับสมาชิกในธุรกิจนั้น (tier_benefits)
-- # สปา: ชำระเมื่อ completed/confirmed ตามราคาบริการ
INSERT INTO public.payments (order_id, shop_type, payment_date, gross_amount, discount_amount, amount, payment_method)
SELECT o.order_id, o.shop_type, o.start_at, i.price,
       ROUND(i.price * COALESCE(tb.discount_pct, 0) / 100, 2),
       i.price - ROUND(i.price * COALESCE(tb.discount_pct, 0) / 100, 2),
       (ARRAY['cash','credit_card','promptpay','transfer'])[public.seed_hash('pm' || o.order_id) % 4 + 1]
FROM public.orders o
JOIN public.items i   ON i.item_id = o.item_id
JOIN public.members m ON m.member_id = o.member_id
LEFT JOIN public.tier_benefits tb ON tb.tier = m.tier AND tb.shop_type = o.shop_type
WHERE o.shop_type = 'spa' AND o.status IN ('completed', 'confirmed');

-- # ยิม: ชำระตามราคาแพ็กเกจ (ไม่นับที่ยกเลิก)
INSERT INTO public.payments (order_id, shop_type, payment_date, gross_amount, discount_amount, amount, payment_method)
SELECT o.order_id, o.shop_type, o.start_at + interval '10 hours', i.price,
       ROUND(i.price * COALESCE(tb.discount_pct, 0) / 100, 2),
       i.price - ROUND(i.price * COALESCE(tb.discount_pct, 0) / 100, 2),
       (ARRAY['cash','credit_card','promptpay','transfer'])[public.seed_hash('pg' || o.order_id) % 4 + 1]
FROM public.orders o
JOIN public.items i   ON i.item_id = o.item_id
JOIN public.members m ON m.member_id = o.member_id
LEFT JOIN public.tier_benefits tb ON tb.tier = m.tier AND tb.shop_type = o.shop_type
WHERE o.shop_type = 'gym' AND o.status <> 'cancelled';

-- # รถ: ชำระเมื่อส่งมอบแล้ว (completed) ยอด = ราคารถ + ค่าตัวเลือกตกแต่ง
INSERT INTO public.payments (order_id, shop_type, payment_date, gross_amount, discount_amount, amount, payment_method)
SELECT o.order_id, o.shop_type, o.start_at + interval '14 days',
       i.price + cc.options_price,
       ROUND((i.price + cc.options_price) * COALESCE(tb.discount_pct, 0) / 100, 2),
       (i.price + cc.options_price) - ROUND((i.price + cc.options_price) * COALESCE(tb.discount_pct, 0) / 100, 2),
       (ARRAY['cash','credit_card','promptpay','transfer'])[public.seed_hash('pc' || o.order_id) % 4 + 1]
FROM public.orders o
JOIN public.items i  ON i.item_id = o.item_id
JOIN public.car_customizations cc ON cc.order_id = o.order_id
JOIN public.members m ON m.member_id = o.member_id
LEFT JOIN public.tier_benefits tb ON tb.tier = m.tier AND tb.shop_type = o.shop_type
WHERE o.shop_type = 'car' AND o.status = 'completed';

-- 6.9 แต้มสะสมกลาง (ใช้ร่วมกันทุกธุรกิจ)
-- # โบนัสสมัครสมาชิก 100 แต้มทุกคน
INSERT INTO public.point_transactions (member_id, order_id, points, reason, created_at)
SELECT member_id, NULL, 100, 'bonus', joined_at::timestamp AT TIME ZONE 'Asia/Bangkok'
FROM public.members;

-- # ได้แต้มจากการจ่ายเงิน: ทุก 100 บาท = 1 แต้ม (รถ ทุก 1,000 บาท = 1 แต้ม) x ตัวคูณของระดับสมาชิก
INSERT INTO public.point_transactions (member_id, order_id, points, reason, created_at)
SELECT o.member_id, o.order_id,
       GREATEST(1, FLOOR(p.amount / CASE WHEN p.shop_type = 'car' THEN 1000 ELSE 100 END * mt.point_multiplier))::int,
       'earn', p.payment_date
FROM public.payments p
JOIN public.orders o       ON o.order_id = p.order_id
JOIN public.members m      ON m.member_id = o.member_id
JOIN public.member_tiers mt ON mt.tier = m.tier;

-- # สมาชิกที่มีแต้มตั้งแต่ 1,000 ขึ้นไป ประมาณ 1 ใน 3 ใช้แต้ม 500
INSERT INTO public.point_transactions (member_id, order_id, points, reason, created_at)
SELECT t.member_id, NULL, -500, 'redeem', TIMESTAMPTZ '2026-11-15 12:00+07'
FROM (SELECT member_id, SUM(points) AS bal FROM public.point_transactions GROUP BY member_id) t
WHERE t.bal >= 1000 AND public.seed_hash('rd' || t.member_id::text) % 3 = 0;

UPDATE public.members m
SET points_balance = t.bal
FROM (SELECT member_id, SUM(points)::int AS bal FROM public.point_transactions GROUP BY member_id) t
WHERE t.member_id = m.member_id;

-- 6.10 การมาใช้บริการที่สาขา (check_in_logs)
-- # ยิม ~120 ครั้ง ต้องอยู่ในช่วงที่สมาชิกมีแพ็กเกจ (ไม่ใช่ที่ยกเลิก) ณ วันนั้น
WITH cand AS (
  SELECT g, TIMESTAMP '2026-09-20 06:00' + make_interval(mins => public.seed_hash('t' || g) % 72000) AS ts
  FROM generate_series(1, 400) AS g
),
valid AS (
  SELECT c.g, c.ts, o.member_id,
         row_number() OVER (PARTITION BY c.g ORDER BY public.seed_hash('mb' || c.g || o.order_id)) AS rk
  FROM cand c
  JOIN public.orders o
    ON o.shop_type = 'gym' AND o.status <> 'cancelled'
   AND c.ts::date BETWEEN (o.start_at AT TIME ZONE 'Asia/Bangkok')::date AND (o.end_at AT TIME ZONE 'Asia/Bangkok')::date
),
pick AS (SELECT g, ts, member_id FROM valid WHERE rk = 1 ORDER BY g LIMIT 120),
gb AS (SELECT branch_id, row_number() OVER (ORDER BY branch_id) AS rn, count(*) OVER () AS cnt
       FROM public.branches WHERE shop_type = 'gym')
INSERT INTO public.check_in_logs (member_id, shop_type, branch_id, check_in_time, visit_type, remark)
SELECT pick.member_id, 'gym', gb.branch_id, pick.ts AT TIME ZONE 'Asia/Bangkok', 'workout',
       (ARRAY['เวทเทรนนิ่ง','คาร์ดิโอ','คลาสโยคะ','คลาสกลุ่ม'])[public.seed_hash('rm' || pick.g) % 4 + 1]
FROM pick
JOIN gb ON gb.rn = public.seed_hash('br' || pick.g) % gb.cnt + 1
ORDER BY pick.ts;

-- # สปา: มาถึงร้านก่อนเวลานัด 10 นาที (เฉพาะคิวที่เสร็จสิ้น)
INSERT INTO public.check_in_logs (member_id, shop_type, branch_id, order_id, check_in_time, visit_type, remark)
SELECT o.member_id, 'spa', o.branch_id, o.order_id, o.start_at - interval '10 minutes', 'spa_visit', 'มาถึงร้านก่อนเวลานัด'
FROM public.orders o
WHERE o.shop_type = 'spa' AND o.status = 'completed' AND o.branch_id IS NOT NULL;

-- # รถ: ทดลองขับที่โชว์รูม 7 วันก่อนสั่งซื้อ (ทุกคำสั่งซื้อที่ไม่ถูกยกเลิก)
INSERT INTO public.check_in_logs (member_id, shop_type, branch_id, order_id, check_in_time, visit_type, remark)
SELECT o.member_id, 'car', o.branch_id, o.order_id, o.start_at - interval '7 days', 'test_drive', 'ทดลองขับก่อนตัดสินใจซื้อ'
FROM public.orders o
WHERE o.shop_type = 'car' AND o.status <> 'cancelled' AND o.branch_id IS NOT NULL;

-- 6.11 ฟีดแบ็กของทั้ง 3 ธุรกิจ (ผูกกับ order ของธุรกิจนั้น)
INSERT INTO public.feedbacks (member_id, shop_type, order_id, rating, message, created_at)
SELECT o.member_id, 'car', o.order_id,
       CASE WHEN public.seed_hash('rc' || o.order_id) % 10 < 5 THEN 5
            WHEN public.seed_hash('rc' || o.order_id) % 10 < 8 THEN 4
            WHEN public.seed_hash('rc' || o.order_id) % 10 < 9 THEN 3 ELSE 2 END,
       (ARRAY['ประทับใจบริการส่งมอบรถมาก','ที่ปรึกษาให้คำแนะนำดี ตอบเร็ว',
              'อยากให้ส่งมอบรถเร็วกว่านี้','ตัวเลือกตกแต่งภายในสวยตรงใจ',
              'ราคาออปชันสูงไปเล็กน้อย แต่คุณภาพดี','ภาพรวมพอใจ จะแนะนำเพื่อน'])[public.seed_hash('mc' || o.order_id) % 6 + 1],
       o.start_at + interval '30 days'
FROM public.orders o
WHERE o.shop_type = 'car' AND o.status = 'completed';

INSERT INTO public.feedbacks (member_id, shop_type, order_id, rating, message, created_at)
SELECT o.member_id, 'spa', o.order_id,
       CASE WHEN public.seed_hash('rs' || o.order_id) % 10 < 5 THEN 5
            WHEN public.seed_hash('rs' || o.order_id) % 10 < 8 THEN 4
            WHEN public.seed_hash('rs' || o.order_id) % 10 < 9 THEN 3 ELSE 2 END,
       (ARRAY['พนักงานนวดฝีมือดี ผ่อนคลายมาก','ห้องสะอาด บรรยากาศดี',
              'รอคิวนานไปเล็กน้อย','ราคาคุ้มค่า จะกลับมาใช้อีก',
              'อยากให้มีโปรโมชันสมาชิก'])[public.seed_hash('ms' || o.order_id) % 5 + 1],
       o.end_at + interval '1 day'
FROM public.orders o
WHERE o.shop_type = 'spa' AND o.status = 'completed' AND public.seed_hash('fs' || o.order_id) % 3 = 0;

INSERT INTO public.feedbacks (member_id, shop_type, order_id, rating, message, created_at)
SELECT o.member_id, 'gym', o.order_id,
       CASE WHEN public.seed_hash('rg' || o.order_id) % 10 < 4 THEN 5
            WHEN public.seed_hash('rg' || o.order_id) % 10 < 8 THEN 4
            WHEN public.seed_hash('rg' || o.order_id) % 10 < 9 THEN 3 ELSE 2 END,
       (ARRAY['อุปกรณ์ครบ เทรนเนอร์ดูแลดี','ช่วงเย็นคนแน่นไปหน่อย',
              'คลาสโยคะสนุก อยากให้เพิ่มรอบ','สะอาด แอร์เย็น',
              'แพ็กเกจรายปีคุ้มมาก'])[public.seed_hash('mg' || o.order_id) % 5 + 1],
       LEAST(o.start_at + interval '30 days', TIMESTAMPTZ '2026-11-10 00:00+07')
FROM public.orders o
WHERE o.shop_type = 'gym' AND o.status <> 'cancelled' AND public.seed_hash('fg' || o.order_id) % 3 = 0;

-- 6.12 บันทึกการทำงานของผู้ดูแล (shop_type NULL = ระบบโดยรวม)
INSERT INTO public.audit_logs (actor_id, shop_type, action, target_table, details)
SELECT a.user_id, v.shop_type, v.action, v.target_table, v.details
FROM (SELECT user_id FROM public.app_users WHERE role = 'admin' ORDER BY created_at LIMIT 1) a
CROSS JOIN (VALUES
  ('spa', 'CREATE_ITEM',    'items',  'เพิ่มบริการ นวดน้ำมัน'),
  ('spa', 'CREATE_ITEM',    'items',  'เพิ่มบริการ สปาคู่'),
  ('spa', 'UPDATE_STAFF',   'staff',  'ปรับสถานะพนักงานนวด G เป็น on_leave'),
  ('spa', 'CONFIRM_ORDER',  'orders', 'ยืนยันการจองประจำสัปดาห์'),
  ('car', 'CREATE_ITEM',    'items',  'เพิ่มรถล็อตใหม่ 45 คัน'),
  ('car', 'UPDATE_ORDER',   'orders', 'ปรับสถานะคำสั่งซื้อเป็น completed (ส่งมอบแล้ว)'),
  ('car', 'ASSIGN_STAFF',   'orders', 'มอบหมายที่ปรึกษาประจำคำสั่งซื้อ'),
  ('car', 'CREATE_CUSTOM',  'car_customizations', 'บันทึกตัวเลือกตกแต่งของคำสั่งซื้อใหม่'),
  ('gym', 'CREATE_ITEM',    'items',  'เพิ่มแพ็กเกจ Quarterly Pass'),
  ('gym', 'CREATE_ITEM',    'items',  'เพิ่มแพ็กเกจ Student Pass'),
  ('gym', 'UPDATE_STAFF',   'staff',  'ปรับสถานะเทรนเนอร์ นุ่น เป็น inactive'),
  (NULL,  'UPDATE_TIER',    'members', 'ปรับระดับสมาชิกประจำไตรมาส'),
  (NULL,  'EXPORT_REPORT',  NULL,     'ส่งออกรายงานรายได้รวมรายเดือน')
) AS v(shop_type, action, target_table, details);

-- 6.13 ผูกบัญชีที่สมัครไว้แล้วใน Supabase Auth (auth.users) กลับเข้า app_users
-- # ไฟล์นี้ลบ app_users ทิ้งตอนรีเซ็ต แต่บัญชีที่เคยสมัครผ่านเว็บยังอยู่ใน auth.users
-- #   ขั้นตอนนี้สร้างแถว app_users (+ members ผ่าน trigger) ให้ใหม่ ถ้าอีเมลตรงกับลูกค้าจำลอง (เช่น somchai@email.com) จะผูกเข้าบัญชีเดิม
INSERT INTO public.app_users (auth_user_id, full_name, email, role)
SELECT a.id, COALESCE(a.raw_user_meta_data->>'full_name', split_part(a.email, '@', 1)), a.email, 'customer'
FROM auth.users a
ON CONFLICT (email) DO UPDATE SET auth_user_id = EXCLUDED.auth_user_id
WHERE public.app_users.auth_user_id IS NULL AND public.app_users.role <> 'admin';

DROP FUNCTION public.seed_hash(text);

-- ============================================================
-- 7. VIEWS (17 วิว, ข้อกำหนด >= 6)
-- ============================================================
-- # วิวทำงานด้วยสิทธิ์เจ้าของ (ข้าม RLS) จึงใส่ "ประตู" ไว้ในทุกวิว:
-- #   - วิวของสมาชิก (รายการ/ประวัติ): admin เห็นทั้งหมด, ลูกค้าเห็นเฉพาะของตัวเอง  (member_id = current_member_id())
-- #   - วิววิเคราะห์/สรุป: เฉพาะ admin (และ Chat ซึ่งจำกัดเฉพาะ admin ที่ Edge Function)  ลูกค้าเรียกแล้วได้ 0 แถว
-- #   - วิวแคตตาล็อก (บริการ/แพ็กเกจ/รถ/พนักงาน/สิทธิประโยชน์): ทุกคนที่ล็อกอินอ่านได้ ไม่มีข้อมูลลับ
-- # เวลาแปลงเป็น Asia/Bangkok ก่อนแยกวัน/เวลา

-- 7.1 การจองสปา
CREATE VIEW public.v_spa_booking_detail AS
SELECT o.order_id AS booking_id,
       (o.start_at AT TIME ZONE 'Asia/Bangkok')::date AS booking_date,
       (o.start_at AT TIME ZONE 'Asia/Bangkok')::time AS start_time,
       (o.end_at   AT TIME ZONE 'Asia/Bangkok')::time AS end_time,
       o.status AS booking_status,
       m.member_id, m.member_no, c.full_name AS customer_name, m.tier,
       b.branch_name,
       tu.full_name AS therapist_name,
       i.item_name AS service_name, i.duration_value AS duration_minutes, i.price AS list_price,
       p.discount_amount, p.amount AS paid_amount, p.payment_method
FROM public.orders o
INNER JOIN public.members   m ON m.member_id = o.member_id
INNER JOIN public.app_users c ON c.user_id   = m.user_id
INNER JOIN public.items     i ON i.item_id   = o.item_id
LEFT  JOIN public.branches  b ON b.branch_id = o.branch_id
LEFT  JOIN public.staff     st ON st.staff_id = o.staff_id
LEFT  JOIN public.app_users tu ON tu.user_id = st.user_id
LEFT  JOIN public.payments  p ON p.order_id = o.order_id
WHERE o.shop_type = 'spa'
  AND (public.can_view_analytics() OR o.member_id = public.current_member_id());

-- 7.2 ผลงานพนักงานนวด (admin)
CREATE VIEW public.v_spa_therapist_performance AS
SELECT st.staff_id AS therapist_id, tu.full_name AS therapist_name, st.status,
       COUNT(o.order_id) FILTER (WHERE o.status = 'completed') AS completed_sessions,
       COUNT(o.order_id) FILTER (WHERE o.status = 'cancelled') AS cancelled_sessions,
       COALESCE(SUM(p.amount) FILTER (WHERE o.status = 'completed'), 0) AS revenue,
       ROUND(AVG(p.amount)    FILTER (WHERE o.status = 'completed'), 2) AS avg_ticket
FROM public.staff st
INNER JOIN public.app_users tu ON tu.user_id = st.user_id
LEFT  JOIN public.orders o     ON o.staff_id = st.staff_id AND o.shop_type = 'spa'
LEFT  JOIN public.payments p   ON p.order_id = o.order_id
WHERE st.shop_type = 'spa' AND public.can_view_analytics()
GROUP BY st.staff_id, tu.full_name, st.status;

-- 7.3 คำสั่งซื้อรถ (ราคารถ + ตัวเลือกตกแต่ง + ส่วนลดสมาชิก)
CREATE VIEW public.v_car_order_detail AS
SELECT o.order_id, o.start_at AS order_date, o.status AS order_status,
       m.member_id, m.member_no, c.full_name AS customer_name, m.tier,
       i.item_code AS vin, i.item_name AS model_name, i.attributes->>'engine_type' AS engine_type,
       i.price AS car_price,
       b.branch_name,
       su.full_name AS sales_consultant_name,
       cc.exterior_color, cc.interior_material, cc.options_price,
       i.price + COALESCE(cc.options_price, 0) AS total_price,
       p.discount_amount, p.amount AS paid_amount
FROM public.orders o
INNER JOIN public.members   m ON m.member_id = o.member_id
INNER JOIN public.app_users c ON c.user_id   = m.user_id
INNER JOIN public.items     i ON i.item_id   = o.item_id
LEFT  JOIN public.branches  b ON b.branch_id = o.branch_id
LEFT  JOIN public.staff     sc ON sc.staff_id = o.staff_id
LEFT  JOIN public.app_users su ON su.user_id = sc.user_id
LEFT  JOIN public.car_customizations cc ON cc.order_id = o.order_id
LEFT  JOIN public.payments  p ON p.order_id = o.order_id
WHERE o.shop_type = 'car'
  AND (public.can_view_analytics() OR o.member_id = public.current_member_id());

-- 7.4 รายได้รถแยกตามรุ่น: ราคารถ + ตัวเลือกตกแต่ง (ไม่นับคำสั่งซื้อที่ยกเลิก) (admin)
CREATE VIEW public.v_car_revenue_by_model AS
SELECT i.item_name AS model_name,
       COUNT(*) AS orders,
       SUM(i.price) AS total_car_price,
       SUM(cc.options_price) AS total_options_revenue,
       SUM(i.price + cc.options_price) AS total_gross,
       ROUND(AVG(cc.options_price), 2) AS avg_options_price
FROM public.orders o
INNER JOIN public.items i ON i.item_id = o.item_id
INNER JOIN public.car_customizations cc ON cc.order_id = o.order_id
WHERE o.shop_type = 'car' AND o.status <> 'cancelled' AND public.can_view_analytics()
GROUP BY i.item_name;

-- 7.5 การสมัครสมาชิกยิม
CREATE VIEW public.v_gym_subscription_detail AS
SELECT o.order_id AS subscription_id,
       (o.start_at AT TIME ZONE 'Asia/Bangkok')::date AS start_date,
       (o.end_at   AT TIME ZONE 'Asia/Bangkok')::date AS end_date,
       o.status AS subscription_status,
       m.member_id, m.member_no, c.full_name AS member_name, m.tier,
       b.branch_name,
       i.item_name AS package_name, i.duration_value AS duration_months, i.price AS package_price,
       tu.full_name AS trainer_name,
       p.discount_amount, p.amount AS paid_amount, p.payment_method
FROM public.orders o
INNER JOIN public.members   m ON m.member_id = o.member_id
INNER JOIN public.app_users c ON c.user_id   = m.user_id
INNER JOIN public.items     i ON i.item_id   = o.item_id
LEFT  JOIN public.branches  b ON b.branch_id = o.branch_id
LEFT  JOIN public.staff     tr ON tr.staff_id = o.staff_id
LEFT  JOIN public.app_users tu ON tu.user_id = tr.user_id
LEFT  JOIN public.payments  p ON p.order_id = o.order_id
WHERE o.shop_type = 'gym'
  AND (public.can_view_analytics() OR o.member_id = public.current_member_id());

-- 7.6 สถิติการมาใช้บริการรายสาขา (ทั้ง 3 ธุรกิจ) (admin)
CREATE VIEW public.v_branch_visits AS
SELECT b.shop_type, b.branch_name, b.province,
       COUNT(*) AS total_visits,
       COUNT(DISTINCT c.member_id) AS unique_members,
       MIN(c.check_in_time) AS first_visit,
       MAX(c.check_in_time) AS last_visit
FROM public.check_in_logs c
INNER JOIN public.branches b ON b.branch_id = c.branch_id
WHERE public.can_view_analytics()
GROUP BY b.shop_type, b.branch_name, b.province;

-- 7.7 รายได้รวมรายเดือนแยกตามธุรกิจ (จาก payments ตารางเดียว ธุรกิจใหม่แสดงอัตโนมัติ) (admin)
CREATE VIEW public.v_revenue_by_shop_month AS
SELECT p.shop_type,
       date_trunc('month', p.payment_date AT TIME ZONE 'Asia/Bangkok')::date AS month,
       COUNT(*) AS txn_count,
       SUM(p.gross_amount) AS gross_revenue,
       SUM(p.discount_amount) AS total_discount,
       SUM(p.amount) AS revenue
FROM public.payments p
WHERE public.can_view_analytics()
GROUP BY p.shop_type, date_trunc('month', p.payment_date AT TIME ZONE 'Asia/Bangkok');

-- 7.8 สมาชิก 360 องศา: สมาชิก 1 คน ใช้บริการกี่ธุรกิจ จ่ายเท่าไร แต้มเท่าไร (วิวหลักของระบบสมาชิกร่วม)
CREATE VIEW public.v_member_360 AS
SELECT m.member_id, m.member_no, u.full_name, u.email,
       m.tier, mt.tier_name, m.points_balance, m.joined_at,
       COALESCE(t.spa_bookings, 0)      AS spa_bookings,
       COALESCE(t.spa_spend, 0)         AS spa_spend,
       COALESCE(t.car_orders, 0)        AS car_orders,
       COALESCE(t.car_spend, 0)         AS car_spend,
       COALESCE(t.gym_subscriptions, 0) AS gym_subscriptions,
       COALESCE(t.gym_spend, 0)         AS gym_spend,
       COALESCE(t.total_spend, 0)       AS total_spend,
       COALESCE(t.shops_used, 0)        AS shops_used,
       lv.last_visit
FROM public.members m
INNER JOIN public.app_users u ON u.user_id = m.user_id
INNER JOIN public.member_tiers mt ON mt.tier = m.tier
LEFT JOIN (
  SELECT o.member_id,
         COUNT(*) FILTER (WHERE o.shop_type = 'spa') AS spa_bookings,
         COALESCE(SUM(p.amount) FILTER (WHERE o.shop_type = 'spa'), 0) AS spa_spend,
         COUNT(*) FILTER (WHERE o.shop_type = 'car') AS car_orders,
         COALESCE(SUM(p.amount) FILTER (WHERE o.shop_type = 'car'), 0) AS car_spend,
         COUNT(*) FILTER (WHERE o.shop_type = 'gym') AS gym_subscriptions,
         COALESCE(SUM(p.amount) FILTER (WHERE o.shop_type = 'gym'), 0) AS gym_spend,
         COALESCE(SUM(p.amount), 0) AS total_spend,
         COUNT(DISTINCT o.shop_type) AS shops_used
  FROM public.orders o
  LEFT JOIN public.payments p ON p.order_id = o.order_id
  WHERE o.status <> 'cancelled'
  GROUP BY o.member_id
) t ON t.member_id = m.member_id
LEFT JOIN (
  SELECT member_id, MAX(check_in_time) AS last_visit FROM public.check_in_logs GROUP BY member_id
) lv ON lv.member_id = m.member_id
WHERE public.can_view_analytics() OR m.member_id = public.current_member_id();

-- 7.9 สรุปตามระดับสมาชิก: จำนวนสมาชิก ยอดใช้จ่าย แต้มคงเหลือ (admin)
CREATE VIEW public.v_member_tier_summary AS
SELECT mt.tier, mt.tier_name, mt.sort_order,
       COUNT(m.member_id) AS members,
       COALESCE(SUM(s.spend), 0) AS total_spend,
       ROUND(AVG(s.spend), 2) AS avg_spend_per_member,
       COALESCE(SUM(m.points_balance), 0) AS total_points
FROM public.member_tiers mt
LEFT JOIN public.members m ON m.tier = mt.tier
LEFT JOIN (
  SELECT o.member_id, SUM(p.amount) AS spend
  FROM public.orders o INNER JOIN public.payments p ON p.order_id = o.order_id
  GROUP BY o.member_id
) s ON s.member_id = m.member_id
WHERE public.can_view_analytics()
GROUP BY mt.tier, mt.tier_name, mt.sort_order;

-- 7.10 โอกาสขายข้ามธุรกิจ (cross-sell): สมาชิกใช้ธุรกิจไหนแล้วบ้าง ยังไม่ใช้ธุรกิจไหน (admin)
CREATE VIEW public.v_cross_shop_opportunity AS
SELECT m.member_id, m.member_no, u.full_name, m.tier,
       COALESCE(bool_or(o.shop_type = 'spa'), false) AS uses_spa,
       COALESCE(bool_or(o.shop_type = 'gym'), false) AS uses_gym,
       COALESCE(bool_or(o.shop_type = 'car'), false) AS uses_car,
       COUNT(DISTINCT o.shop_type) AS shops_used
FROM public.members m
INNER JOIN public.app_users u ON u.user_id = m.user_id
LEFT JOIN public.orders o ON o.member_id = m.member_id AND o.status <> 'cancelled'
WHERE public.can_view_analytics()
GROUP BY m.member_id, m.member_no, u.full_name, m.tier;

-- 7.11 ภาพรวมรายการทุกธุรกิจในวิวเดียว
CREATE VIEW public.v_order_overview AS
SELECT o.order_id, o.shop_type, st.shop_name,
       m.member_id, m.member_no, c.full_name AS customer_name, m.tier,
       b.branch_name, su.full_name AS staff_name, i.item_name,
       o.start_at, o.end_at, o.status,
       p.gross_amount, p.discount_amount, p.amount AS paid_amount, p.payment_method
FROM public.orders o
INNER JOIN public.shop_types st ON st.shop_type = o.shop_type
INNER JOIN public.members   m ON m.member_id = o.member_id
INNER JOIN public.app_users c ON c.user_id   = m.user_id
INNER JOIN public.items     i ON i.item_id   = o.item_id
LEFT  JOIN public.branches  b ON b.branch_id = o.branch_id
LEFT  JOIN public.staff     sf ON sf.staff_id = o.staff_id
LEFT  JOIN public.app_users su ON su.user_id = sf.user_id
LEFT  JOIN public.payments  p ON p.order_id = o.order_id
WHERE public.can_view_analytics() OR o.member_id = public.current_member_id();

-- 7.12 แคตตาล็อก (ทุกคนอ่านได้ ไม่มีข้อมูลลับ)
CREATE VIEW public.v_service_catalog AS
SELECT item_id AS service_id, item_name AS service_name, duration_value AS duration_minutes, price
FROM public.items WHERE shop_type = 'spa';

CREATE VIEW public.v_package_catalog AS
SELECT item_id AS package_id, item_name AS package_name, duration_value AS duration_months, price, description
FROM public.items WHERE shop_type = 'gym';

-- # สถานะรถคำนวณจากคำสั่งซื้อ: completed = sold, pending/confirmed = ordered, นอกนั้น available
CREATE VIEW public.v_car_inventory AS
SELECT i.item_code AS vin, i.item_name AS model_name, i.attributes->>'engine_type' AS engine_type, i.price,
       CASE WHEN EXISTS (SELECT 1 FROM public.orders o WHERE o.item_id = i.item_id AND o.status = 'completed') THEN 'sold'
            WHEN EXISTS (SELECT 1 FROM public.orders o WHERE o.item_id = i.item_id AND o.status IN ('pending','confirmed')) THEN 'ordered'
            ELSE 'available' END AS status,
       (SELECT su.full_name FROM public.orders o
          JOIN public.staff sc ON sc.staff_id = o.staff_id
          JOIN public.app_users su ON su.user_id = sc.user_id
         WHERE o.item_id = i.item_id ORDER BY o.start_at DESC LIMIT 1) AS consultant_name
FROM public.items i
WHERE i.shop_type = 'car';

CREATE VIEW public.v_staff_directory AS
SELECT st.staff_id, u.full_name, st.shop_type, t.staff_title, st.specialty, st.status
FROM public.staff st
INNER JOIN public.app_users u ON u.user_id = st.user_id
INNER JOIN public.shop_types t ON t.shop_type = st.shop_type;

CREATE VIEW public.v_tier_benefit_catalog AS
SELECT mt.tier, mt.tier_name, mt.min_spend, mt.point_multiplier,
       s.shop_type, s.shop_name, tb.discount_pct, tb.perk
FROM public.member_tiers mt
INNER JOIN public.tier_benefits tb ON tb.tier = mt.tier
INNER JOIN public.shop_types s ON s.shop_type = tb.shop_type;

CREATE VIEW public.v_feedback_detail AS
SELECT f.feedback_id, f.shop_type, f.rating, f.message, f.member_id, u.full_name AS customer_name, f.created_at
FROM public.feedbacks f
INNER JOIN public.members m ON m.member_id = f.member_id
INNER JOIN public.app_users u ON u.user_id = m.user_id
WHERE public.can_view_analytics() OR f.member_id = public.current_member_id();

-- 7.13 วิวชื่อเดิม (compat) ให้เว็บ/Chat เวอร์ชันก่อนหน้าเรียกต่อได้ คอลัมน์เหมือน v3 ทุกตัว
CREATE VIEW public.v_car_options_revenue_by_model AS
SELECT i.item_name AS model_name,
       COUNT(*) AS orders,
       SUM(cc.options_price) AS total_options_revenue,
       ROUND(AVG(cc.options_price), 2) AS avg_options_price
FROM public.orders o
INNER JOIN public.items i ON i.item_id = o.item_id
INNER JOIN public.car_customizations cc ON cc.order_id = o.order_id
WHERE o.shop_type = 'car' AND o.status <> 'cancelled' AND public.can_view_analytics()
GROUP BY i.item_name;

CREATE VIEW public.v_gym_branch_checkins AS
SELECT b.branch_name,
       COUNT(*) AS total_check_ins,
       COUNT(DISTINCT c.member_id) AS unique_members,
       MIN(c.check_in_time) AS first_check_in,
       MAX(c.check_in_time) AS last_check_in
FROM public.check_in_logs c
INNER JOIN public.branches b ON b.branch_id = c.branch_id
WHERE c.shop_type = 'gym' AND public.can_view_analytics()
GROUP BY b.branch_name;

-- # v_user_360 (ชื่อเดิม): สมาชิก 360 องศา โดยใช้ user_id (uuid) เป็นรหัส เหมือน v3
CREATE VIEW public.v_user_360 AS
SELECT m.user_id, v.full_name, v.email,
       v.spa_bookings, v.spa_spend, v.car_orders, v.car_spend,
       v.gym_subscriptions, v.gym_spend, v.total_spend, v.shops_used
FROM public.v_member_360 v
INNER JOIN public.members m ON m.member_id = v.member_id;

-- ============================================================
-- 8. ส่วน Chat (Text-to-SQL, วิธี B ตามโจทย์)
-- ============================================================
-- # Role แบบอ่านอย่างเดียว: เห็นได้เฉพาะวิว v_* ใน public (ไม่ได้สิทธิ์อ่านตารางจริง)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chat_readonly') THEN
    CREATE ROLE chat_readonly NOLOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO chat_readonly;
-- # chat_readonly ต้องเรียกฟังก์ชันประตูในวิวได้
GRANT EXECUTE ON FUNCTION public.can_view_analytics(), public.is_admin(), public.current_member_id() TO chat_readonly;

DO $$
DECLARE v record;
BEGIN
  FOR v IN SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'v\_%' LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO chat_readonly, authenticated', v.viewname);
  END LOOP;
END $$;

-- # ให้ service_role (ที่ Edge Function ใช้) สลับเป็น chat_readonly ได้ภายในฟังก์ชัน
GRANT chat_readonly TO service_role;

-- # ฟังก์ชันรัน SQL ที่ LLM สร้าง: ตรวจว่าเป็น SELECT/WITH คำสั่งเดียว ไม่มีคำสั่งแก้ข้อมูล
-- #   รันด้วย role chat_readonly + จำกัดเวลา 5 วินาที + จำกัดผลลัพธ์ 200 แถว
-- # ไม่ใช้ SECURITY DEFINER เพราะ SET ROLE ใช้ไม่ได้ในฟังก์ชันแบบนั้น
-- # เรียกได้เฉพาะ service_role (ฝั่ง Edge Function) ห้ามเปิดให้ browser เรียกตรง
-- # Edge Function ต้องตรวจก่อนว่าผู้ถามเป็น admin (is_admin) เพราะวิวทุกตัวเปิดให้ chat_readonly เห็นทั้งหมด
CREATE OR REPLACE FUNCTION public.chat_run_select(p_sql text, p_limit int DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_sql    text := regexp_replace(btrim(p_sql), ';\s*$', '');
  v_result jsonb;
BEGIN
  IF v_sql !~* '^\s*(select|with)\s' THEN
    RAISE EXCEPTION 'Only SELECT statements are allowed';
  END IF;
  IF position(';' IN v_sql) > 0 THEN
    RAISE EXCEPTION 'Multiple statements are not allowed';
  END IF;
  IF v_sql ~* '\m(insert|update|delete|drop|alter|create|grant|revoke|truncate|copy|merge|call|execute|set|reset|pg_sleep|set_config|pg_read_file|dblink)\M' THEN
    RAISE EXCEPTION 'Forbidden keyword in query';
  END IF;

  SET LOCAL ROLE chat_readonly;
  SET LOCAL statement_timeout = '5s';

  EXECUTE format(
    'SELECT COALESCE(jsonb_agg(to_jsonb(q)), ''[]''::jsonb) FROM (SELECT * FROM (%s) AS inner_q LIMIT %s) AS q',
    v_sql, p_limit
  ) INTO v_result;

  RESET ROLE;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.chat_run_select(text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_run_select(text, int) TO service_role;

-- ============================================================
-- 9. สิทธิ์และ RLS ตามบทบาท (admin / customer)
-- ============================================================
-- # admin เห็นและแก้ได้ทุกอย่าง / customer เห็นเฉพาะข้อมูลของตัวเอง (member_id = current_member_id())
-- # ตั้ง admin ได้ทาง SQL Editor เท่านั้น (ดูท้ายส่วนนี้)  Edge Function ใช้ service_role จึงข้าม RLS
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

ALTER TABLE public.shop_types         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_tiers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tier_benefits      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.car_customizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.check_in_logs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedbacks          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.point_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_logs          ENABLE ROW LEVEL SECURITY;

-- ข้อมูลอ้างอิง: ทุกคนที่ล็อกอินอ่านได้ แก้ได้เฉพาะ admin
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shop_types','member_tiers','tier_benefits','branches','items','staff'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY ref_select ON public.%I FOR SELECT TO authenticated USING (true)', t);
    EXECUTE format('CREATE POLICY ref_admin_write ON public.%I FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())', t);
  END LOOP;
END $$;

-- app_users: อ่าน/แก้ได้เฉพาะแถวของตัวเอง (admin ทุกแถว) แก้ได้เฉพาะชื่อและเบอร์โทร (role แก้ผ่าน SQL Editor เท่านั้น)
GRANT SELECT ON public.app_users TO authenticated;
GRANT UPDATE (full_name, phone) ON public.app_users TO authenticated;
CREATE POLICY app_users_select ON public.app_users FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid() OR public.is_admin());
CREATE POLICY app_users_update ON public.app_users FOR UPDATE TO authenticated
  USING (auth_user_id = auth.uid() OR public.is_admin())
  WITH CHECK (auth_user_id = auth.uid() OR public.is_admin());

-- members: อ่านได้เฉพาะของตัวเอง แก้ระดับ/แต้มได้เฉพาะ admin
GRANT SELECT, INSERT, UPDATE, DELETE ON public.members TO authenticated;
CREATE POLICY members_select ON public.members FOR SELECT TO authenticated
  USING (member_id = public.current_member_id() OR public.is_admin());
CREATE POLICY members_admin_write ON public.members FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- orders: ลูกค้าจองใหม่ได้ (สถานะ pending) แก้/ยกเลิก/ลบได้เฉพาะรายการ pending ของตัวเอง
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO authenticated;
CREATE POLICY orders_select ON public.orders FOR SELECT TO authenticated
  USING (public.is_admin() OR member_id = public.current_member_id());
CREATE POLICY orders_insert ON public.orders FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR (member_id = public.current_member_id() AND status = 'pending'));
CREATE POLICY orders_update ON public.orders FOR UPDATE TO authenticated
  USING (public.is_admin() OR (member_id = public.current_member_id() AND status = 'pending'))
  WITH CHECK (public.is_admin() OR (member_id = public.current_member_id() AND status IN ('pending','cancelled')));
CREATE POLICY orders_delete ON public.orders FOR DELETE TO authenticated
  USING (public.is_admin() OR (member_id = public.current_member_id() AND status = 'pending'));

-- car_customizations: เจ้าของคำสั่งซื้อรถ (หรือ admin) จัดการได้
GRANT SELECT, INSERT, UPDATE, DELETE ON public.car_customizations TO authenticated;
CREATE POLICY custom_all ON public.car_customizations FOR ALL TO authenticated
  USING (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.orders o WHERE o.order_id = car_customizations.order_id AND o.member_id = public.current_member_id()))
  WITH CHECK (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.orders o WHERE o.order_id = car_customizations.order_id AND o.member_id = public.current_member_id()));

-- payments / point_transactions: ลูกค้าอ่านของตัวเอง บันทึก/แก้ไขได้เฉพาะ admin
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO authenticated;
CREATE POLICY payments_select ON public.payments FOR SELECT TO authenticated
  USING (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.orders o WHERE o.order_id = payments.order_id AND o.member_id = public.current_member_id()));
CREATE POLICY payments_admin_write ON public.payments FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.point_transactions TO authenticated;
CREATE POLICY points_select ON public.point_transactions FOR SELECT TO authenticated
  USING (public.is_admin() OR member_id = public.current_member_id());
CREATE POLICY points_admin_write ON public.point_transactions FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- check_in_logs: ลูกค้าเช็กอินของตัวเองได้ แก้/ลบได้เฉพาะ admin
GRANT SELECT, INSERT, UPDATE, DELETE ON public.check_in_logs TO authenticated;
CREATE POLICY checkin_select ON public.check_in_logs FOR SELECT TO authenticated
  USING (public.is_admin() OR member_id = public.current_member_id());
CREATE POLICY checkin_insert ON public.check_in_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR member_id = public.current_member_id());
CREATE POLICY checkin_admin_write ON public.check_in_logs FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY checkin_admin_delete ON public.check_in_logs FOR DELETE TO authenticated
  USING (public.is_admin());

-- feedbacks: ลูกค้าเขียน/แก้/ลบของตัวเองได้
GRANT SELECT, INSERT, UPDATE, DELETE ON public.feedbacks TO authenticated;
CREATE POLICY feedbacks_select ON public.feedbacks FOR SELECT TO authenticated
  USING (public.is_admin() OR member_id = public.current_member_id());
CREATE POLICY feedbacks_own_write ON public.feedbacks FOR ALL TO authenticated
  USING (public.is_admin() OR member_id = public.current_member_id())
  WITH CHECK (public.is_admin() OR member_id = public.current_member_id());

-- audit_logs: เฉพาะ admin
GRANT SELECT, INSERT, UPDATE, DELETE ON public.audit_logs TO authenticated;
CREATE POLICY audit_admin ON public.audit_logs FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- chat_logs: เห็น/เพิ่มได้เฉพาะแถวของตัวเอง (Edge Function ใช้ service_role จึงข้าม RLS ได้)
GRANT SELECT, INSERT ON public.chat_logs TO authenticated;
CREATE POLICY chat_logs_select_own ON public.chat_logs FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid() OR public.is_admin());
CREATE POLICY chat_logs_insert_own ON public.chat_logs FOR INSERT TO authenticated
  WITH CHECK (auth_user_id = auth.uid());

-- ------------------------------------------------------------
-- วิธีตั้งผู้ดูแลระบบ (รันใน SQL Editor หลังสมัครและล็อกอินผ่านเว็บอย่างน้อยหนึ่งครั้ง)
-- ------------------------------------------------------------
-- # UPDATE public.app_users SET role = 'admin' WHERE email = 'อีเมลของคุณ';
-- # ถอนสิทธิ์: UPDATE public.app_users SET role = 'customer' WHERE email = 'อีเมลของคุณ';
-- # ดูว่าใครเป็น admin: SELECT full_name, email, role FROM public.app_users WHERE role = 'admin';
-- # หลังเปลี่ยน role ให้ออกจากระบบแล้วเข้าสู่ระบบใหม่ (หรือรีเฟรชหน้าเว็บ)

-- ============================================================
-- 10. ตรวจสอบหลังรัน (Sanity check)
-- ============================================================
SELECT 'shop_types' AS tbl, COUNT(*) AS rows FROM public.shop_types
UNION ALL SELECT 'member_tiers',       COUNT(*) FROM public.member_tiers
UNION ALL SELECT 'tier_benefits',      COUNT(*) FROM public.tier_benefits
UNION ALL SELECT 'branches',           COUNT(*) FROM public.branches
UNION ALL SELECT 'app_users',          COUNT(*) FROM public.app_users
UNION ALL SELECT 'members',            COUNT(*) FROM public.members
UNION ALL SELECT 'staff',              COUNT(*) FROM public.staff
UNION ALL SELECT 'items',              COUNT(*) FROM public.items
UNION ALL SELECT 'orders',             COUNT(*) FROM public.orders
UNION ALL SELECT 'orders_spa',         COUNT(*) FROM public.orders WHERE shop_type = 'spa'
UNION ALL SELECT 'orders_car',         COUNT(*) FROM public.orders WHERE shop_type = 'car'
UNION ALL SELECT 'orders_gym',         COUNT(*) FROM public.orders WHERE shop_type = 'gym'
UNION ALL SELECT 'car_customizations', COUNT(*) FROM public.car_customizations
UNION ALL SELECT 'payments',           COUNT(*) FROM public.payments
UNION ALL SELECT 'check_in_logs',      COUNT(*) FROM public.check_in_logs
UNION ALL SELECT 'feedbacks',          COUNT(*) FROM public.feedbacks
UNION ALL SELECT 'point_transactions', COUNT(*) FROM public.point_transactions
UNION ALL SELECT 'audit_logs',         COUNT(*) FROM public.audit_logs;
