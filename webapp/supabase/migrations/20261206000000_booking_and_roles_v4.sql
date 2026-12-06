-- =====================================================================
-- ส่วนเสริมของเว็บ: ตั๋วจอง (booking_tickets) + สิทธิ์ตามบทบาท customer / staff / admin
-- ใช้ต่อจาก  schema_unified.sql v4  (ตารางรวม: members / items / orders / branches / ...)
--
-- ลำดับการรัน (Supabase > SQL Editor)
--   1) schema_unified (2).sql   <- v4 ล่าสุด (มี v_user_360 และวิวชื่อเดิมครบ)
--   2) ไฟล์นี้                  (รันซ้ำได้)
--   3) ตั้งแอดมินคนแรก (ดูท้ายไฟล์)
--
-- สิ่งที่ไฟล์นี้ทำ
--   * สร้าง booking_tickets  (ผูกกับ orders / items / branches ของ v4 ด้วย FK 2 คอลัมน์ เหมือนตารางอื่น)
--   * เพิ่มบทบาท staff บน RLS ของ v4 (v4 มีแค่ customer / admin)
--   * ฟังก์ชันจอง book_spa / book_car_test_drive / book_gym_trial เขียนลง orders + items ของ v4
--   * เปิดให้แอดมินเปลี่ยน app_users.role จากหน้าเว็บ (v4 ให้แก้ได้เฉพาะ full_name, phone)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) ล้างของเวอร์ชันก่อนหน้า (ที่ผูกกับตาราง v3: bookings / cars) แล้วสร้างใหม่
--    booking_tickets เดิมอ้างตารางที่ v4 ลบทิ้งไปแล้ว ข้อมูลเดิมจึงใช้ต่อไม่ได้
-- ---------------------------------------------------------------------
do $mig$
declare r record;
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'booking_tickets' and column_name in ('vin', 'booking_id')) then
    drop table public.booking_tickets cascade;
  end if;
  for r in select p.oid::regprocedure as fn
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname in ('spa_available_slots', 'book_spa', 'book_car_test_drive', 'book_gym_trial', 'cancel_ticket',
                               'set_ticket_status', 'admin_view', '_check_ticket_quota', '_check_future_slot',
                               'write_audit', 'guard_app_users_update', 'my_role', 'my_user_id', 'is_staff_or_admin')
  loop
    execute format('drop function %s cascade', r.fn);
  end loop;
end
$mig$;

-- ---------------------------------------------------------------------
-- 1) ฟังก์ชันช่วยเช็กบทบาท (is_admin / current_member_id มีอยู่แล้วจาก v4)
-- ---------------------------------------------------------------------
create function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role::text from public.app_users where auth_user_id = auth.uid() limit 1
$$;

create function public.my_user_id() returns uuid
language sql stable security definer set search_path = public as $$
  select user_id from public.app_users where auth_user_id = auth.uid() limit 1
$$;

create function public.is_staff_or_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('staff', 'admin'), false)
$$;

revoke all on function public.my_role(), public.my_user_id(), public.is_staff_or_admin() from public, anon;
grant execute on function public.my_role(), public.my_user_id(), public.is_staff_or_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 2) booking_tickets: ตั๋วจอง (สปา = จองคิว, รถ = ทดลองขับ, ยิม = ทดลองเข้าใช้)
--    สปาผูกกับ orders (shop_type = spa) ส่วนทดลองขับ/ทดลองยิมไม่ใช่ธุรกรรม จึงเก็บเป็นตั๋วอย่างเดียว
-- ---------------------------------------------------------------------
create table if not exists public.booking_tickets (
  ticket_id      bigint generated always as identity primary key,
  ticket_code    text not null unique
                 default ('TK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  customer_id    uuid not null references public.app_users(user_id) on delete cascade,
  module         varchar(20) not null references public.shop_types(shop_type),
  ticket_type    text not null check (ticket_type in ('spa_booking', 'car_test_drive', 'gym_trial')),
  title          text not null,
  item_id        bigint,   -- บริการสปา / รถที่ทดลองขับ  (items)
  order_id       bigint,   -- คำสั่งจองสปา (orders) เฉพาะตั๋วสปา
  branch_id      bigint,   -- สาขายิม (branches) เฉพาะตั๋วยิม
  branch_name    text,
  scheduled_date date not null,
  start_time     time not null,
  end_time       time not null,
  note           text check (note is null or char_length(note) <= 500),
  status         text not null default 'pending'
                 check (status in ('pending', 'confirmed', 'completed', 'cancelled')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint fk_ticket_item   foreign key (item_id, module)   references public.items(item_id, shop_type)       on delete set null (item_id),
  constraint fk_ticket_order  foreign key (order_id, module)  references public.orders(order_id, shop_type)     on delete set null (order_id),
  constraint fk_ticket_branch foreign key (branch_id, module) references public.branches(branch_id, shop_type)  on delete set null (branch_id)
);

create index if not exists ix_tickets_customer on public.booking_tickets (customer_id, created_at desc);
create index if not exists ix_tickets_status   on public.booking_tickets (status, scheduled_date);
-- รถคันเดียวกัน วัน-เวลาเดียวกัน จองทดลองขับซ้อนไม่ได้
create unique index if not exists uq_ticket_car_slot on public.booking_tickets (item_id, scheduled_date, start_time)
  where ticket_type = 'car_test_drive' and status in ('pending', 'confirmed');

-- ---------------------------------------------------------------------
-- 3) บันทึกกิจกรรม: ใช้ audit_logs ของ v4 (actor_id, shop_type, action, target_table, details)
--    details เก็บเป็น JSON ในรูปข้อความ หน้าเว็บแปลงกลับมาแสดง
-- ---------------------------------------------------------------------
create function public.write_audit(p_action text, p_target_table text, p_detail jsonb default null, p_shop_type text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (actor_id, shop_type, action, target_table, details)
  values (public.my_user_id(), p_shop_type, p_action, p_target_table, p_detail::text);
end $$;
revoke all on function public.write_audit(text, text, jsonb, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4) กันการยกระดับสิทธิ์: เปลี่ยนบทบาทได้เฉพาะแอดมิน และต้องเหลือแอดมินอย่างน้อย 1 คน
--    (v4 ให้ authenticated แก้ได้แค่ full_name, phone  เพิ่มสิทธิ์แก้ role แล้วให้ trigger ด้านล่างเป็นผู้คุม)
-- ---------------------------------------------------------------------
create function public.guard_app_users_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role then
    -- auth.uid() เป็น null = รันจากฝั่งเซิร์ฟเวอร์ (SQL Editor / service role) อนุญาต
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'ไม่มีสิทธิ์เปลี่ยนบทบาทของผู้ใช้' using errcode = '42501';
    end if;
    if old.role = 'admin' and not exists (
         select 1 from public.app_users where role = 'admin' and user_id <> old.user_id) then
      raise exception 'ต้องมีผู้ดูแลระบบอย่างน้อย 1 คน' using errcode = '23514';
    end if;
    perform public.write_audit('change_role', 'app_users',
      jsonb_build_object('email', old.email, 'from', old.role, 'to', new.role));
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_app_users_update on public.app_users;
create trigger trg_guard_app_users_update before update on public.app_users
  for each row execute function public.guard_app_users_update();


-- ---------------------------------------------------------------------
-- 5) RLS: ตั้งใหม่ตามบทบาท (แทนนโยบายของ v4 เพื่อเพิ่ม staff)
--      customer = เห็น/ทำได้เฉพาะของตัวเอง + ดูรายการบริการ
--      staff    = งานปฏิบัติการ (จอง/คำสั่งซื้อ/สมาชิก/เช็กอิน) ลบไม่ได้ ไม่เห็นข้อมูลการเงิน
--      admin    = ทุกอย่าง รวมการชำระเงิน ผู้ใช้ บันทึกกิจกรรม แดชบอร์ด Chat
-- ---------------------------------------------------------------------
do $mig$
declare t text; p record;
begin
  foreach t in array array['shop_types','member_tiers','tier_benefits','branches','items','staff','app_users','members',
                           'orders','car_customizations','payments','check_in_logs','feedbacks','point_transactions',
                           'audit_logs','chat_logs','booking_tickets']
  loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$mig$;

-- ข้อมูลอ้างอิง: ทุกคนที่ล็อกอินอ่านได้ แก้ได้เฉพาะแอดมิน
do $mig$
declare t text;
begin
  foreach t in array array['shop_types','member_tiers','tier_benefits','branches','staff'] loop
    execute format('create policy ref_select on public.%I for select to authenticated using (true)', t);
    execute format('create policy ref_admin_write on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end
$mig$;

-- items (บริการสปา / แพ็กเกจยิม / รถ): ทุกคนดูได้ แอดมินแก้ได้ทั้งหมด เจ้าหน้าที่แก้ได้เฉพาะรถ
create policy items_select on public.items for select to authenticated using (true);
create policy items_write  on public.items for all to authenticated
  using (public.is_admin() or (public.is_staff_or_admin() and shop_type = 'car'))
  with check (public.is_admin() or (public.is_staff_or_admin() and shop_type = 'car'));

-- ผู้ใช้: ตัวเองหรือเจ้าหน้าที่ดูได้ แก้ได้เฉพาะของตัวเอง (หรือแอดมิน) เฉพาะคอลัมน์ที่ GRANT ไว้
revoke insert, update, delete on public.app_users from authenticated;
grant update (full_name, phone, role) on public.app_users to authenticated;  -- role: trigger guard_app_users_update ให้เฉพาะแอดมิน
create policy app_users_select on public.app_users for select to authenticated
  using (auth_user_id = auth.uid() or public.is_staff_or_admin());
create policy app_users_update on public.app_users for update to authenticated
  using (auth_user_id = auth.uid() or public.is_admin())
  with check (auth_user_id = auth.uid() or public.is_admin());

-- สมาชิก: เจ้าของ/เจ้าหน้าที่ดูได้ แก้ระดับ/แต้มได้เฉพาะแอดมิน
create policy members_select on public.members for select to authenticated
  using (member_id = public.current_member_id() or public.is_staff_or_admin());
create policy members_admin_write on public.members for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- orders (การจองสปา / การสมัครยิม / คำสั่งซื้อรถ)
create policy orders_select on public.orders for select to authenticated
  using (public.is_staff_or_admin() or member_id = public.current_member_id());
create policy orders_insert on public.orders for insert to authenticated
  with check (public.is_staff_or_admin() or (member_id = public.current_member_id() and status = 'pending'));
create policy orders_update on public.orders for update to authenticated
  using (public.is_staff_or_admin() or (member_id = public.current_member_id() and status = 'pending'))
  with check (public.is_staff_or_admin() or (member_id = public.current_member_id() and status in ('pending', 'cancelled')));
create policy orders_delete on public.orders for delete to authenticated
  using (public.is_admin() or (member_id = public.current_member_id() and status = 'pending'));

-- ตัวเลือกตกแต่งรถ
create policy custom_select on public.car_customizations for select to authenticated
  using (public.is_staff_or_admin() or exists (
    select 1 from public.orders o where o.order_id = car_customizations.order_id and o.member_id = public.current_member_id()));
create policy custom_insert on public.car_customizations for insert to authenticated
  with check (public.is_staff_or_admin() or exists (
    select 1 from public.orders o where o.order_id = car_customizations.order_id and o.member_id = public.current_member_id()));
create policy custom_update on public.car_customizations for update to authenticated
  using (public.is_staff_or_admin() or exists (
    select 1 from public.orders o where o.order_id = car_customizations.order_id and o.member_id = public.current_member_id()))
  with check (public.is_staff_or_admin() or exists (
    select 1 from public.orders o where o.order_id = car_customizations.order_id and o.member_id = public.current_member_id()));
create policy custom_delete on public.car_customizations for delete to authenticated
  using (public.is_admin() or exists (
    select 1 from public.orders o where o.order_id = car_customizations.order_id and o.member_id = public.current_member_id()));

-- การชำระเงิน / แต้มสะสม: เจ้าของอ่านของตัวเองได้ เจ้าหน้าที่ไม่เห็นเงิน แก้ไขได้เฉพาะแอดมิน
create policy payments_select on public.payments for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.orders o where o.order_id = payments.order_id and o.member_id = public.current_member_id()));
create policy payments_admin_write on public.payments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy points_select on public.point_transactions for select to authenticated
  using (public.is_admin() or member_id = public.current_member_id());
create policy points_admin_write on public.point_transactions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- เช็กอิน: เจ้าของ/เจ้าหน้าที่ดูและเพิ่มได้ แก้ได้เฉพาะเจ้าหน้าที่ ลบได้เฉพาะแอดมิน
create policy checkin_select on public.check_in_logs for select to authenticated
  using (public.is_staff_or_admin() or member_id = public.current_member_id());
create policy checkin_insert on public.check_in_logs for insert to authenticated
  with check (public.is_staff_or_admin() or member_id = public.current_member_id());
create policy checkin_update on public.check_in_logs for update to authenticated
  using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy checkin_delete on public.check_in_logs for delete to authenticated
  using (public.is_admin());

-- ฟีดแบ็ก: ลูกค้าเขียนของตัวเอง เจ้าหน้าที่ดูได้ทั้งหมด
create policy feedbacks_select on public.feedbacks for select to authenticated
  using (public.is_staff_or_admin() or member_id = public.current_member_id());
create policy feedbacks_own_write on public.feedbacks for all to authenticated
  using (public.is_admin() or member_id = public.current_member_id())
  with check (public.is_admin() or member_id = public.current_member_id());

-- บันทึกกิจกรรม: แอดมินอ่านอย่างเดียว (เขียนผ่าน write_audit เท่านั้น)
create policy audit_select on public.audit_logs for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.audit_logs from authenticated;

-- ประวัติ Chat: เจ้าของเห็นของตัวเอง แอดมินเห็นทั้งหมด
create policy chat_logs_select on public.chat_logs for select to authenticated
  using (auth_user_id = auth.uid() or public.is_admin());
create policy chat_logs_insert on public.chat_logs for insert to authenticated
  with check (auth_user_id = auth.uid());
revoke update, delete on public.chat_logs from authenticated;

-- ตั๋วจอง: ลูกค้าเห็นของตัวเอง เจ้าหน้าที่เห็นทั้งหมด การสร้าง/แก้ไขทำผ่านฟังก์ชันด้านล่างเท่านั้น
create policy tickets_select on public.booking_tickets for select to authenticated
  using (customer_id = public.my_user_id() or public.is_staff_or_admin());
create policy tickets_delete on public.booking_tickets for delete to authenticated using (public.is_admin());
revoke insert, update on public.booking_tickets from authenticated;

-- RPC ของ Chat เรียกได้เฉพาะ service role (Edge Function)
revoke all on function public.chat_run_select(text, int) from public, anon, authenticated;
grant execute on function public.chat_run_select(text, int) to service_role;

-- ---------------------------------------------------------------------
-- 6) แดชบอร์ดแอดมิน: อ่านวิว v_* ผ่านฟังก์ชันนี้ (ตรวจว่าเป็นแอดมินก่อน)
-- ---------------------------------------------------------------------
create function public.admin_view(p_name text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare result jsonb;
begin
  if not public.is_admin() then
    raise exception 'เฉพาะผู้ดูแลระบบเท่านั้น' using errcode = '42501';
  end if;
  if p_name !~ '^v_[a-z0-9_]+$' or not exists (select 1 from pg_views where schemaname = 'public' and viewname = p_name) then
    raise exception 'ไม่พบข้อมูลที่ขอ' using errcode = '42704';
  end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from (select * from public.%I limit 5000) t', p_name)
    into result;
  return result;
end $$;

-- ---------------------------------------------------------------------
-- 7) ฟังก์ชันจอง (ตรวจเงื่อนไขทั้งหมดที่ฝั่งฐานข้อมูล เบราว์เซอร์แก้ค่าเองไม่ได้)
-- ---------------------------------------------------------------------
create function public._check_future_slot(p_date date, p_start time) returns void
language plpgsql stable as $$
declare now_bkk timestamp := now() at time zone 'Asia/Bangkok';
begin
  if (p_date + p_start) <= now_bkk then
    raise exception 'เวลาที่เลือกผ่านไปแล้ว กรุณาเลือกเวลาใหม่' using errcode = 'P0001';
  end if;
  if p_date > now_bkk::date + 90 then
    raise exception 'จองล่วงหน้าได้ไม่เกิน 90 วัน' using errcode = 'P0001';
  end if;
end $$;

create function public._check_ticket_quota(p_customer uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if (select count(*) from public.booking_tickets
      where customer_id = p_customer and status in ('pending', 'confirmed')
        and (scheduled_date + start_time) > (now() at time zone 'Asia/Bangkok')) >= 10 then
    raise exception 'มีตั๋วที่รอใช้งานครบ 10 ใบแล้ว กรุณายกเลิกหรือใช้ตั๋วเดิมก่อนจองเพิ่ม' using errcode = 'P0001';
  end if;
end $$;

revoke all on function public._check_future_slot(date, time) from public, anon, authenticated;
revoke all on function public._check_ticket_quota(uuid) from public, anon, authenticated;

-- 7.1 เวลาว่างของสปา (เปิด 10:00-21:00 ช่องละ 30 นาที) พนักงาน = staff.shop_type 'spa'
create function public.spa_available_slots(p_service_id bigint, p_date date)
returns table (therapist_id bigint, therapist_name text, slot_start time, slot_end time)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare dur int; now_bkk timestamp := now() at time zone 'Asia/Bangkok';
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน' using errcode = '42501'; end if;
  select i.duration_value into dur from public.items i
   where i.item_id = p_service_id and i.shop_type = 'spa' and i.duration_unit = 'minute';
  if dur is null or p_date > now_bkk::date + 90 then return; end if;
  return query
    select st.staff_id, u.full_name::text, g.t::time, (g.t + make_interval(mins => dur))::time
    from public.staff st
    join public.app_users u on u.user_id = st.user_id
    cross join lateral generate_series(timestamp '2000-01-01 10:00',
                                       timestamp '2000-01-01 21:00' - make_interval(mins => dur),
                                       interval '30 minutes') as g(t)
    where st.shop_type = 'spa' and st.status = 'active'
      and (p_date + g.t::time) > now_bkk
      and not exists (
        select 1 from public.orders o
        where o.staff_id = st.staff_id and o.shop_type = 'spa' and o.status <> 'cancelled' and o.end_at is not null
          and tstzrange(o.start_at, o.end_at) &&
              tstzrange((p_date + g.t::time) at time zone 'Asia/Bangkok',
                        (p_date + g.t::time + make_interval(mins => dur)) at time zone 'Asia/Bangkok'))
    order by u.full_name, g.t;
end $$;

-- 7.2 จองสปา: สร้างแถวใน orders (shop_type = spa, รอยืนยัน) พร้อมตั๋ว
create function public.book_spa(p_service_id bigint, p_therapist_id bigint, p_date date, p_start time, p_note text default null)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.my_user_id();
  mid bigint := public.current_member_id();
  dur int; sname text; tname text; v_end time; oid bigint; t public.booking_tickets;
begin
  if me is null then raise exception 'ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่' using errcode = '42501'; end if;
  if mid is null then raise exception 'บัญชีนี้ยังไม่ได้เป็นสมาชิก จึงจองคิวสปาไม่ได้ (เฉพาะบัญชีลูกค้า)' using errcode = 'P0001'; end if;
  perform public._check_future_slot(p_date, p_start);
  perform public._check_ticket_quota(me);

  select item_name, duration_value into sname, dur from public.items
   where item_id = p_service_id and shop_type = 'spa' and duration_unit = 'minute';
  if sname is null then raise exception 'ไม่พบบริการที่เลือก' using errcode = 'P0001'; end if;

  select u.full_name into tname from public.staff st join public.app_users u on u.user_id = st.user_id
   where st.staff_id = p_therapist_id and st.shop_type = 'spa' and st.status = 'active';
  if tname is null then raise exception 'ไม่พบพนักงานนวดที่เลือก หรือพนักงานไม่พร้อมให้บริการ' using errcode = 'P0001'; end if;

  if p_start < time '10:00' or (extract(epoch from p_start) / 60 + dur) > 21 * 60 then
    raise exception 'ร้านเปิดให้บริการ 10:00-21:00 เวลาที่เลือกเกินช่วงนี้' using errcode = 'P0001';
  end if;
  v_end := p_start + make_interval(mins => dur);

  begin
    insert into public.orders (shop_type, member_id, staff_id, item_id, start_at, end_at, status)
    values ('spa', mid, p_therapist_id, p_service_id,
            (p_date + p_start) at time zone 'Asia/Bangkok', (p_date + v_end) at time zone 'Asia/Bangkok', 'pending')
    returning order_id into oid;
  exception when exclusion_violation then
    raise exception 'พนักงานคนนี้มีคิวซ้อนเวลานี้แล้ว กรุณาเลือกเวลาหรือพนักงานคนอื่น' using errcode = '23P01';
  end;

  insert into public.booking_tickets (customer_id, module, ticket_type, title, item_id, order_id, scheduled_date, start_time, end_time, note)
  values (me, 'spa', 'spa_booking', sname || ' · ' || tname, p_service_id, oid, p_date, p_start, v_end, nullif(trim(p_note), ''))
  returning * into t;
  perform public.write_audit('create_ticket', 'booking_tickets', jsonb_build_object('code', t.ticket_code, 'type', t.ticket_type), 'spa');
  return t;
end $$;

-- 7.3 จองทดลองขับรถ (รอบละ 1 ชั่วโมง 10:00-17:00 ต้นชั่วโมงเท่านั้น) รถ = items.shop_type 'car', VIN = item_code
create function public.book_car_test_drive(p_vin text, p_date date, p_start time, p_note text default null)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.my_user_id();
  iid bigint; model text; t public.booking_tickets;
begin
  if me is null then raise exception 'ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่' using errcode = '42501'; end if;
  perform public._check_future_slot(p_date, p_start);
  perform public._check_ticket_quota(me);
  if p_start < time '10:00' or p_start > time '17:00' or extract(minute from p_start) <> 0 then
    raise exception 'ทดลองขับได้รอบละ 1 ชั่วโมง ตั้งแต่ 10:00 ถึง 17:00 (เริ่มต้นชั่วโมงตรง)' using errcode = 'P0001';
  end if;
  -- รถพร้อมให้ทดลองขับ = ยังไม่ถูกสั่งหรือขาย (นิยามเดียวกับ v_car_inventory)
  select i.item_id, i.item_name into iid, model from public.items i
   where i.shop_type = 'car' and i.item_code = p_vin
     and not exists (select 1 from public.orders o where o.item_id = i.item_id and o.status in ('completed', 'pending', 'confirmed'));
  if iid is null then raise exception 'รถคันนี้ไม่พร้อมให้ทดลองขับแล้ว' using errcode = 'P0001'; end if;

  begin
    insert into public.booking_tickets (customer_id, module, ticket_type, title, item_id, scheduled_date, start_time, end_time, note)
    values (me, 'car', 'car_test_drive', 'ทดลองขับ ' || model, iid, p_date, p_start, p_start + interval '1 hour', nullif(trim(p_note), ''))
    returning * into t;
  exception when unique_violation then
    raise exception 'รถคันนี้มีผู้จองทดลองขับในรอบนี้แล้ว กรุณาเลือกรอบอื่น' using errcode = '23P01';
  end;
  perform public.write_audit('create_ticket', 'booking_tickets', jsonb_build_object('code', t.ticket_code, 'type', t.ticket_type), 'car');
  return t;
end $$;

-- 7.4 จองทดลองเข้ายิม (06:00-20:00 รอบละ 1 ชั่วโมง, จุได้รอบละ 10 คนต่อสาขา, ลูกค้ามีตั๋วทดลองค้างได้ครั้งละ 1 ใบ)
--     สาขา = branches.shop_type 'gym' (ส่งชื่อสาขามา)
create function public.book_gym_trial(p_branch text, p_date date, p_start time, p_note text default null)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.my_user_id();
  bname text := trim(coalesce(p_branch, '')); bid bigint; t public.booking_tickets;
begin
  if me is null then raise exception 'ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่' using errcode = '42501'; end if;
  if bname = '' or char_length(bname) > 100 then raise exception 'กรุณาเลือกสาขา' using errcode = 'P0001'; end if;
  select branch_id into bid from public.branches where shop_type = 'gym' and branch_name = bname;
  if bid is null then raise exception 'ไม่พบสาขายิมที่เลือก' using errcode = 'P0001'; end if;
  perform public._check_future_slot(p_date, p_start);
  perform public._check_ticket_quota(me);
  if p_start < time '06:00' or p_start > time '20:00' or extract(minute from p_start) <> 0 then
    raise exception 'ยิมเปิด 06:00-21:00 เลือกรอบเริ่มต้นชั่วโมงตรง' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.booking_tickets where customer_id = me and ticket_type = 'gym_trial'
             and status in ('pending', 'confirmed') and (scheduled_date + start_time) > (now() at time zone 'Asia/Bangkok')) then
    raise exception 'คุณมีตั๋วทดลองเข้ายิมที่รอใช้งานอยู่แล้ว (ทดลองได้ครั้งละ 1 ใบ)' using errcode = 'P0001';
  end if;
  if (select count(*) from public.booking_tickets where ticket_type = 'gym_trial' and branch_id = bid
      and scheduled_date = p_date and start_time = p_start and status in ('pending', 'confirmed')) >= 10 then
    raise exception 'รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น' using errcode = 'P0001';
  end if;

  insert into public.booking_tickets (customer_id, module, ticket_type, title, branch_id, branch_name, scheduled_date, start_time, end_time, note)
  values (me, 'gym', 'gym_trial', 'ทดลองเข้ายิม ' || bname, bid, bname, p_date, p_start, p_start + interval '1 hour', nullif(trim(p_note), ''))
  returning * into t;
  perform public.write_audit('create_ticket', 'booking_tickets', jsonb_build_object('code', t.ticket_code, 'type', t.ticket_type), 'gym');
  return t;
end $$;

-- 7.5 ยกเลิกตั๋ว: เจ้าของตั๋ว (ก่อนถึงเวลานัด) หรือเจ้าหน้าที่/แอดมิน  ตั๋วสปาซิงก์สถานะไปที่ orders
create function public.cancel_ticket(p_ticket_id bigint)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare t public.booking_tickets; staffer boolean := public.is_staff_or_admin();
begin
  select * into t from public.booking_tickets where ticket_id = p_ticket_id for update;
  if not found then raise exception 'ไม่พบตั๋วนี้' using errcode = 'P0001'; end if;
  if not (staffer or t.customer_id = public.my_user_id()) then
    raise exception 'ไม่มีสิทธิ์ยกเลิกตั๋วนี้' using errcode = '42501';
  end if;
  if t.status not in ('pending', 'confirmed') then
    raise exception 'ยกเลิกไม่ได้ ตั๋วนี้อยู่ในสถานะที่สิ้นสุดแล้ว' using errcode = 'P0001';
  end if;
  if not staffer and (t.scheduled_date + t.start_time) <= (now() at time zone 'Asia/Bangkok') then
    raise exception 'เลยเวลานัดแล้ว ยกเลิกเองไม่ได้ กรุณาติดต่อเจ้าหน้าที่' using errcode = 'P0001';
  end if;
  update public.booking_tickets set status = 'cancelled', updated_at = now() where ticket_id = t.ticket_id returning * into t;
  if t.order_id is not null then update public.orders set status = 'cancelled' where order_id = t.order_id; end if;
  perform public.write_audit('cancel_ticket', 'booking_tickets', jsonb_build_object('code', t.ticket_code), t.module);
  return t;
end $$;

-- 7.6 เจ้าหน้าที่/แอดมินเปลี่ยนสถานะตั๋ว: รอยืนยัน -> ยืนยัน -> เสร็จสิ้น (ยกเลิกได้ก่อนเสร็จสิ้น)
create function public.set_ticket_status(p_ticket_id bigint, p_status text)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare t public.booking_tickets; old_status text;
begin
  if not public.is_staff_or_admin() then raise exception 'ไม่มีสิทธิ์จัดการตั๋ว' using errcode = '42501'; end if;
  select * into t from public.booking_tickets where ticket_id = p_ticket_id for update;
  if not found then raise exception 'ไม่พบตั๋วนี้' using errcode = 'P0001'; end if;
  old_status := t.status;
  if not ((old_status = 'pending' and p_status in ('confirmed', 'cancelled'))
       or (old_status = 'confirmed' and p_status in ('completed', 'cancelled'))) then
    raise exception 'เปลี่ยนสถานะจากนี้ไปเป็นสถานะที่เลือกไม่ได้' using errcode = 'P0001';
  end if;
  update public.booking_tickets set status = p_status, updated_at = now() where ticket_id = t.ticket_id returning * into t;
  if t.order_id is not null then update public.orders set status = p_status where order_id = t.order_id; end if;
  perform public.write_audit('ticket_status', 'booking_tickets',
    jsonb_build_object('code', t.ticket_code, 'from', old_status, 'to', p_status), t.module);
  return t;
end $$;

-- สิทธิ์เรียกใช้ฟังก์ชัน: เฉพาะผู้ที่ล็อกอิน
revoke all on function public.spa_available_slots(bigint, date) from public, anon;
revoke all on function public.book_spa(bigint, bigint, date, time, text) from public, anon;
revoke all on function public.book_car_test_drive(text, date, time, text) from public, anon;
revoke all on function public.book_gym_trial(text, date, time, text) from public, anon;
revoke all on function public.cancel_ticket(bigint) from public, anon;
revoke all on function public.set_ticket_status(bigint, text) from public, anon;
revoke all on function public.admin_view(text) from public, anon;
grant execute on function public.spa_available_slots(bigint, date) to authenticated;
grant execute on function public.book_spa(bigint, bigint, date, time, text) to authenticated;
grant execute on function public.book_car_test_drive(text, date, time, text) to authenticated;
grant execute on function public.book_gym_trial(text, date, time, text) to authenticated;
grant execute on function public.cancel_ticket(bigint) to authenticated;
grant execute on function public.set_ticket_status(bigint, text) to authenticated;
grant execute on function public.admin_view(text) to authenticated;

-- =====================================================================
-- ตั้งแอดมินคนแรก (รันแยกหลังสมัครบัญชีของตัวเองในเว็บแล้ว เปลี่ยนอีเมลให้ตรง):
--   update public.app_users set role = 'admin' where email = 'you@example.com';
-- หลังจากนั้นแอดมินเปลี่ยนบทบาทคนอื่นได้ที่เมนู "ผู้ใช้และสิทธิ์" ในเว็บ
-- บัญชีที่เป็น admin/staff ไม่มีแถวใน members จึงจองสปาไม่ได้ (ใช้บัญชีลูกค้าทดสอบ)
-- =====================================================================
