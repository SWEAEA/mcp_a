-- =====================================================================
-- ระบบจองตั๋ว (booking tickets) + สิทธิ์ตามบทบาท (customer / staff / admin)
--
-- รันครั้งเดียวใน Supabase Dashboard > SQL Editor (หรือ supabase db push)
-- ไฟล์นี้ปรับตามชนิดข้อมูลจริงของตารางเดิมอัตโนมัติ (user_id / staff_id / vin ฯลฯ)
-- และรันซ้ำได้ (idempotent)
--
-- หลังรันเสร็จ ต้องตั้งแอดมินคนแรกเอง (ดูท้ายไฟล์)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) ฟังก์ชันช่วยเช็กบทบาท (security definer เพื่อไม่ให้ RLS วนซ้ำตัวเอง)
-- ---------------------------------------------------------------------
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role::text from public.app_users where auth_user_id = auth.uid() limit 1
$$;

create or replace function public.my_user_id() returns public.app_users.user_id%type
language sql stable security definer set search_path = public as $$
  select user_id from public.app_users where auth_user_id = auth.uid() limit 1
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;

create or replace function public.is_staff_or_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('staff', 'admin'), false)
$$;

revoke all on function public.my_role(), public.my_user_id(), public.is_admin(), public.is_staff_or_admin() from public, anon;
grant execute on function public.my_role(), public.my_user_id(), public.is_admin(), public.is_staff_or_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 1) ตารางใหม่: booking_tickets (ตั๋วจอง) และ audit_logs (บันทึกกิจกรรม)
--    สร้างด้วย dynamic SQL เพื่อใช้ชนิดคอลัมน์เดียวกับตารางเดิม
-- ---------------------------------------------------------------------
do $mig$
declare
  t_user text; t_booking text; t_vin text;
begin
  select format_type(atttypid, atttypmod) into t_user from pg_attribute
    where attrelid = 'public.app_users'::regclass and attname = 'user_id' and not attisdropped;
  select format_type(atttypid, atttypmod) into t_booking from pg_attribute
    where attrelid = 'public.bookings'::regclass and attname = 'booking_id' and not attisdropped;
  select format_type(atttypid, atttypmod) into t_vin from pg_attribute
    where attrelid = 'public.cars'::regclass and attname = 'vin' and not attisdropped;

  execute format($t$
    create table if not exists public.booking_tickets (
      ticket_id      bigint generated always as identity primary key,
      ticket_code    text not null unique
                     default ('TK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
      customer_id    %1$s not null references public.app_users(user_id) on delete cascade,
      module         text not null check (module in ('spa', 'car', 'gym')),
      ticket_type    text not null check (ticket_type in ('spa_booking', 'car_test_drive', 'gym_trial')),
      title          text not null,
      branch_name    text,
      vin            %3$s references public.cars(vin) on delete set null,
      booking_id     %2$s references public.bookings(booking_id) on delete set null,
      scheduled_date date not null,
      start_time     time not null,
      end_time       time not null,
      note           text check (note is null or char_length(note) <= 500),
      status         text not null default 'pending'
                     check (status in ('pending', 'confirmed', 'completed', 'cancelled')),
      created_at     timestamptz not null default now(),
      updated_at     timestamptz not null default now()
    )$t$, t_user, t_booking, t_vin);

  execute $t$
    create table if not exists public.audit_logs (
      log_id        bigint generated always as identity primary key,
      actor_auth_id uuid,
      actor_name    text,
      action        text not null,
      entity        text not null,
      entity_id     text,
      detail        jsonb,
      created_at    timestamptz not null default now()
    )$t$;
end
$mig$;

create index if not exists ix_tickets_customer on public.booking_tickets (customer_id, created_at desc);
create index if not exists ix_tickets_status   on public.booking_tickets (status, scheduled_date);
create index if not exists ix_audit_created    on public.audit_logs (created_at desc);
-- รถคันเดียวกัน วัน-เวลาเดียวกัน จองทดลองขับซ้อนไม่ได้
create unique index if not exists uq_ticket_car_slot on public.booking_tickets (vin, scheduled_date, start_time)
  where ticket_type = 'car_test_drive' and status in ('pending', 'confirmed');

-- ---------------------------------------------------------------------
-- 2) บันทึกกิจกรรม
-- ---------------------------------------------------------------------
create or replace function public.write_audit(p_action text, p_entity text, p_entity_id text, p_detail jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (actor_auth_id, actor_name, action, entity, entity_id, detail)
  values (auth.uid(), (select full_name from public.app_users where auth_user_id = auth.uid() limit 1),
          p_action, p_entity, p_entity_id, p_detail);
end $$;
revoke all on function public.write_audit(text, text, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3) กันการยกระดับสิทธิ์: เปลี่ยนบทบาทได้เฉพาะแอดมิน และต้องเหลือแอดมินอย่างน้อย 1 คน
-- ---------------------------------------------------------------------
create or replace function public.guard_app_users_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.role::text is distinct from old.role::text) or (new.auth_user_id is distinct from old.auth_user_id) then
    -- auth.uid() เป็น null = รันจากฝั่งเซิร์ฟเวอร์ (SQL Editor / service role) อนุญาต
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'ไม่มีสิทธิ์เปลี่ยนบทบาทของผู้ใช้' using errcode = '42501';
    end if;
    if new.role::text is distinct from old.role::text then
      if old.role::text = 'admin' and not exists (
           select 1 from public.app_users where role::text = 'admin' and user_id <> old.user_id) then
        raise exception 'ต้องมีผู้ดูแลระบบอย่างน้อย 1 คน' using errcode = '23514';
      end if;
      perform public.write_audit('change_role', 'app_users', old.user_id::text,
        jsonb_build_object('email', old.email, 'from', old.role::text, 'to', new.role::text));
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_app_users_update on public.app_users;
create trigger trg_guard_app_users_update before update on public.app_users
  for each row execute function public.guard_app_users_update();

-- ---------------------------------------------------------------------
-- 4) ฟังก์ชันสมัครสมาชิก (trigger บน auth.users) ต้องเขียน app_users ได้แม้เปิด RLS
-- ---------------------------------------------------------------------
do $mig$
declare r record;
begin
  for r in
    select distinct p.oid::regprocedure as fn
    from pg_trigger tg
    join pg_proc p on p.oid = tg.tgfoid
    where tg.tgrelid = 'auth.users'::regclass and not tg.tgisinternal
      and pg_get_functiondef(p.oid) ilike '%app_users%'
  loop
    execute format('alter function %s security definer set search_path = public', r.fn);
  end loop;
end
$mig$;

-- ---------------------------------------------------------------------
-- 5) RLS: ล้างนโยบายเดิม (ที่ให้ทุกคนแก้ได้) แล้วตั้งใหม่ตามบทบาท
--      customer = เห็น/ทำได้เฉพาะของตัวเอง + ดูรายการบริการ
--      staff    = งานปฏิบัติการ (จอง/คำสั่งซื้อ/สมาชิก/เช็กอิน) ลบไม่ได้ ไม่เห็นเงิน
--      admin    = ทุกอย่าง รวมการชำระเงิน ผู้ใช้ บันทึกกิจกรรม แดชบอร์ด Chat
-- ---------------------------------------------------------------------
do $mig$
declare t text; p record;
begin
  foreach t in array array['bookings','services','car_orders','car_customizations','cars','subscriptions',
                           'membership_packages','check_in_logs','payments','feedbacks','staff','app_users',
                           'chat_logs','booking_tickets','audit_logs']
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

-- ผู้ใช้
create policy app_users_select on public.app_users for select to authenticated
  using (auth_user_id = auth.uid() or public.is_staff_or_admin());
create policy app_users_update on public.app_users for update to authenticated
  using (auth_user_id = auth.uid() or public.is_admin())
  with check (auth_user_id = auth.uid() or public.is_admin());
create policy app_users_insert on public.app_users for insert to authenticated with check (public.is_admin());
create policy app_users_delete on public.app_users for delete to authenticated using (public.is_admin());

-- รายการบริการ / แพ็กเกจ: ทุกคนที่ล็อกอินดูได้ แก้ได้เฉพาะแอดมิน
create policy services_select on public.services for select to authenticated using (true);
create policy services_write  on public.services for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy packages_select on public.membership_packages for select to authenticated using (true);
create policy packages_write  on public.membership_packages for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- รถ: ลูกค้าเห็นเฉพาะคันที่พร้อมขาย
create policy cars_select on public.cars for select to authenticated
  using (status::text = 'available' or public.is_staff_or_admin());
create policy cars_insert on public.cars for insert to authenticated with check (public.is_staff_or_admin());
create policy cars_update on public.cars for update to authenticated using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy cars_delete on public.cars for delete to authenticated using (public.is_admin());

-- การจองสปา
create policy bookings_select on public.bookings for select to authenticated
  using (customer_id = (select public.my_user_id()) or public.is_staff_or_admin());
create policy bookings_insert on public.bookings for insert to authenticated with check (public.is_staff_or_admin());
create policy bookings_update on public.bookings for update to authenticated using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy bookings_delete on public.bookings for delete to authenticated using (public.is_admin());

-- คำสั่งซื้อรถ / ตัวเลือกตกแต่ง
create policy car_orders_select on public.car_orders for select to authenticated
  using (customer_id = (select public.my_user_id()) or public.is_staff_or_admin());
create policy car_orders_insert on public.car_orders for insert to authenticated with check (public.is_staff_or_admin());
create policy car_orders_update on public.car_orders for update to authenticated using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy car_orders_delete on public.car_orders for delete to authenticated using (public.is_admin());

create policy car_cust_select on public.car_customizations for select to authenticated
  using (public.is_staff_or_admin() or exists (
    select 1 from public.car_orders o where o.order_id = car_customizations.order_id and o.customer_id = (select public.my_user_id())));
create policy car_cust_insert on public.car_customizations for insert to authenticated with check (public.is_staff_or_admin());
create policy car_cust_update on public.car_customizations for update to authenticated using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy car_cust_delete on public.car_customizations for delete to authenticated using (public.is_admin());

-- สมาชิกยิม / เช็กอิน
create policy subs_select on public.subscriptions for select to authenticated
  using (member_id = (select public.my_user_id()) or public.is_staff_or_admin());
create policy subs_insert on public.subscriptions for insert to authenticated with check (public.is_staff_or_admin());
create policy subs_update on public.subscriptions for update to authenticated using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy subs_delete on public.subscriptions for delete to authenticated using (public.is_admin());

create policy checkin_select on public.check_in_logs for select to authenticated
  using (member_id = (select public.my_user_id()) or public.is_staff_or_admin());
create policy checkin_insert on public.check_in_logs for insert to authenticated with check (public.is_staff_or_admin());
create policy checkin_update on public.check_in_logs for update to authenticated using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy checkin_delete on public.check_in_logs for delete to authenticated using (public.is_admin());

-- การชำระเงิน: แอดมินดูได้อย่างเดียว (รายการเกิดจากระบบหลังบ้านเท่านั้น)
create policy payments_select on public.payments for select to authenticated using (public.is_admin());

-- ฟีดแบ็ก: ลูกค้าเขียน/ดูของตัวเอง เจ้าหน้าที่ดูทั้งหมด แอดมินลบได้
create policy feedbacks_select on public.feedbacks for select to authenticated
  using (user_id = (select public.my_user_id()) or public.is_staff_or_admin());
create policy feedbacks_insert on public.feedbacks for insert to authenticated
  with check (user_id = (select public.my_user_id()) or public.is_staff_or_admin());
create policy feedbacks_delete on public.feedbacks for delete to authenticated using (public.is_admin());

-- พนักงาน
create policy staff_select on public.staff for select to authenticated using (public.is_staff_or_admin());
create policy staff_write  on public.staff for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ประวัติ Chat: เจ้าของเห็นของตัวเอง แอดมินเห็นทั้งหมด (เขียนผ่าน service role เท่านั้น)
create policy chat_logs_select on public.chat_logs for select to authenticated
  using (auth_user_id = auth.uid() or public.is_admin());

-- ตั๋วจอง: ลูกค้าเห็นของตัวเอง เจ้าหน้าที่เห็นทั้งหมด การสร้าง/แก้ไขทำผ่านฟังก์ชันด้านล่างเท่านั้น
create policy tickets_select on public.booking_tickets for select to authenticated
  using (customer_id = (select public.my_user_id()) or public.is_staff_or_admin());
create policy tickets_delete on public.booking_tickets for delete to authenticated using (public.is_admin());
revoke insert, update on public.booking_tickets from authenticated;

-- บันทึกกิจกรรม: แอดมินอ่านได้อย่างเดียว
create policy audit_select on public.audit_logs for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.audit_logs from authenticated;

-- ---------------------------------------------------------------------
-- 6) วิว v_* (ใช้ทำแดชบอร์ด/Chat) ข้าม RLS จึงต้องปิดไม่ให้ผู้ใช้ทั่วไปอ่านตรง ๆ
--    แอดมินอ่านผ่าน admin_view() ส่วน role chat_readonly ของ Chat ยังอ่านได้ตามเดิม
-- ---------------------------------------------------------------------
do $mig$
declare v record; f record;
begin
  for v in select viewname from pg_views where schemaname = 'public' and viewname like 'v\_%' escape '\' loop
    execute format('revoke all on public.%I from public, anon, authenticated', v.viewname);
  end loop;
  -- RPC ของ Chat ต้องเรียกได้เฉพาะ service role (Edge Function) ไม่ใช่ผู้ใช้ตรง ๆ
  for f in select p.oid::regprocedure as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'chat_run_select' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.fn);
  end loop;
end
$mig$;

create or replace function public.admin_view(p_name text) returns jsonb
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
-- 7) ฟังก์ชันจอง (ทุกอย่างตรวจที่ฝั่งฐานข้อมูล เบราว์เซอร์แก้ค่าเองไม่ได้)
-- ---------------------------------------------------------------------
create or replace function public._check_future_slot(p_date date, p_start time) returns void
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

create or replace function public._check_ticket_quota(p_customer public.app_users.user_id%type) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if (select count(*) from public.booking_tickets
      where customer_id = p_customer and status in ('pending', 'confirmed')
        and (scheduled_date + start_time) > (now() at time zone 'Asia/Bangkok')) >= 10 then
    raise exception 'มีตั๋วที่รอใช้งานครบ 10 ใบแล้ว กรุณายกเลิกหรือใช้ตั๋วเดิมก่อนจองเพิ่ม' using errcode = 'P0001';
  end if;
end $$;

revoke all on function public._check_future_slot(date, time) from public, anon, authenticated;
revoke all on function public._check_ticket_quota(public.app_users.user_id%type) from public, anon, authenticated;

-- 7.1 เวลาว่างของสปา (เปิด 10:00-21:00 ช่องละ 30 นาที)
create or replace function public.spa_available_slots(p_service_id public.services.service_id%type, p_date date)
returns table (therapist_id public.staff.staff_id%type, therapist_name text, slot_start time, slot_end time)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare dur int; now_bkk timestamp := now() at time zone 'Asia/Bangkok';
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน' using errcode = '42501'; end if;
  select s.duration_minutes into dur from public.services s where s.service_id = p_service_id;
  if dur is null or p_date > now_bkk::date + 90 then return; end if;
  return query
    select st.staff_id, u.full_name::text, g.t::time, (g.t + make_interval(mins => dur))::time
    from public.staff st
    join public.app_users u on u.user_id = st.user_id
    cross join lateral generate_series(timestamp '2000-01-01 10:00',
                                       timestamp '2000-01-01 21:00' - make_interval(mins => dur),
                                       interval '30 minutes') as g(t)
    where st.staff_type::text = 'therapist' and st.status::text = 'active'
      and (p_date + g.t::time) > now_bkk
      and not exists (
        select 1 from public.bookings b
        where b.therapist_id = st.staff_id and b.booking_date = p_date and b.status::text <> 'cancelled'
          and b.start_time < (g.t + make_interval(mins => dur))::time and b.end_time > g.t::time)
    order by u.full_name, g.t;
end $$;

-- 7.2 จองสปา: สร้างแถวใน bookings (รอยืนยัน) พร้อมตั๋ว
create or replace function public.book_spa(
  p_service_id public.services.service_id%type, p_therapist_id public.staff.staff_id%type,
  p_date date, p_start time, p_note text default null)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare
  me public.app_users.user_id%type := public.my_user_id();
  dur int; sname text; tname text; v_end time; bid public.bookings.booking_id%type; t public.booking_tickets;
begin
  if me is null then raise exception 'ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่' using errcode = '42501'; end if;
  perform public._check_future_slot(p_date, p_start);
  perform public._check_ticket_quota(me);

  select service_name, duration_minutes into sname, dur from public.services where service_id = p_service_id;
  if sname is null then raise exception 'ไม่พบบริการที่เลือก' using errcode = 'P0001'; end if;

  select u.full_name into tname from public.staff st join public.app_users u on u.user_id = st.user_id
   where st.staff_id = p_therapist_id and st.staff_type::text = 'therapist' and st.status::text = 'active';
  if tname is null then raise exception 'ไม่พบพนักงานนวดที่เลือก หรือพนักงานไม่พร้อมให้บริการ' using errcode = 'P0001'; end if;

  if p_start < time '10:00' or (extract(epoch from p_start) / 60 + dur) > 21 * 60 then
    raise exception 'ร้านเปิดให้บริการ 10:00-21:00 เวลาที่เลือกเกินช่วงนี้' using errcode = 'P0001';
  end if;
  v_end := p_start + make_interval(mins => dur);

  begin
    insert into public.bookings (customer_id, therapist_id, service_id, booking_date, start_time, end_time, status)
    values (me, p_therapist_id, p_service_id, p_date, p_start, v_end, 'pending')
    returning booking_id into bid;
  exception when exclusion_violation then
    raise exception 'พนักงานคนนี้มีคิวซ้อนเวลานี้แล้ว กรุณาเลือกเวลาหรือพนักงานคนอื่น' using errcode = '23P01';
  end;

  insert into public.booking_tickets (customer_id, module, ticket_type, title, booking_id, scheduled_date, start_time, end_time, note)
  values (me, 'spa', 'spa_booking', sname || ' · ' || tname, bid, p_date, p_start, v_end, nullif(trim(p_note), ''))
  returning * into t;
  perform public.write_audit('create_ticket', 'booking_tickets', t.ticket_id::text, jsonb_build_object('code', t.ticket_code, 'type', t.ticket_type));
  return t;
end $$;

-- 7.3 จองทดลองขับรถ (รอบละ 1 ชั่วโมง 10:00-17:00 ต้นชั่วโมงเท่านั้น)
create or replace function public.book_car_test_drive(
  p_vin public.cars.vin%type, p_date date, p_start time, p_note text default null)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare
  me public.app_users.user_id%type := public.my_user_id();
  model text; t public.booking_tickets;
begin
  if me is null then raise exception 'ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่' using errcode = '42501'; end if;
  perform public._check_future_slot(p_date, p_start);
  perform public._check_ticket_quota(me);
  if p_start < time '10:00' or p_start > time '17:00' or extract(minute from p_start) <> 0 then
    raise exception 'ทดลองขับได้รอบละ 1 ชั่วโมง ตั้งแต่ 10:00 ถึง 17:00 (เริ่มต้นชั่วโมงตรง)' using errcode = 'P0001';
  end if;
  select model_name into model from public.cars where vin = p_vin and status::text = 'available';
  if model is null then raise exception 'รถคันนี้ไม่พร้อมให้ทดลองขับแล้ว' using errcode = 'P0001'; end if;

  begin
    insert into public.booking_tickets (customer_id, module, ticket_type, title, vin, scheduled_date, start_time, end_time, note)
    values (me, 'car', 'car_test_drive', 'ทดลองขับ ' || model, p_vin, p_date, p_start, p_start + interval '1 hour', nullif(trim(p_note), ''))
    returning * into t;
  exception when unique_violation then
    raise exception 'รถคันนี้มีผู้จองทดลองขับในรอบนี้แล้ว กรุณาเลือกรอบอื่น' using errcode = '23P01';
  end;
  perform public.write_audit('create_ticket', 'booking_tickets', t.ticket_id::text, jsonb_build_object('code', t.ticket_code, 'type', t.ticket_type));
  return t;
end $$;

-- 7.4 จองทดลองเข้ายิม (06:00-20:00 รอบละ 1 ชั่วโมง, จุได้รอบละ 10 คนต่อสาขา, ลูกค้ามีตั๋วทดลองค้างได้ครั้งละ 1 ใบ)
create or replace function public.book_gym_trial(p_branch text, p_date date, p_start time, p_note text default null)
returns public.booking_tickets
language plpgsql security definer set search_path = public as $$
declare
  me public.app_users.user_id%type := public.my_user_id();
  branch text := trim(coalesce(p_branch, '')); t public.booking_tickets;
begin
  if me is null then raise exception 'ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่' using errcode = '42501'; end if;
  if branch = '' or char_length(branch) > 100 then raise exception 'กรุณาเลือกสาขา' using errcode = 'P0001'; end if;
  perform public._check_future_slot(p_date, p_start);
  perform public._check_ticket_quota(me);
  if p_start < time '06:00' or p_start > time '20:00' or extract(minute from p_start) <> 0 then
    raise exception 'ยิมเปิด 06:00-21:00 เลือกรอบเริ่มต้นชั่วโมงตรง' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.booking_tickets where customer_id = me and ticket_type = 'gym_trial'
             and status in ('pending', 'confirmed') and (scheduled_date + start_time) > (now() at time zone 'Asia/Bangkok')) then
    raise exception 'คุณมีตั๋วทดลองเข้ายิมที่รอใช้งานอยู่แล้ว (ทดลองได้ครั้งละ 1 ใบ)' using errcode = 'P0001';
  end if;
  if (select count(*) from public.booking_tickets where ticket_type = 'gym_trial' and branch_name = branch
      and scheduled_date = p_date and start_time = p_start and status in ('pending', 'confirmed')) >= 10 then
    raise exception 'รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น' using errcode = 'P0001';
  end if;

  insert into public.booking_tickets (customer_id, module, ticket_type, title, branch_name, scheduled_date, start_time, end_time, note)
  values (me, 'gym', 'gym_trial', 'ทดลองเข้ายิม ' || branch, branch, p_date, p_start, p_start + interval '1 hour', nullif(trim(p_note), ''))
  returning * into t;
  perform public.write_audit('create_ticket', 'booking_tickets', t.ticket_id::text, jsonb_build_object('code', t.ticket_code, 'type', t.ticket_type));
  return t;
end $$;

-- 7.5 ยกเลิกตั๋ว: เจ้าของตั๋ว (ก่อนถึงเวลานัด) หรือเจ้าหน้าที่/แอดมิน
create or replace function public.cancel_ticket(p_ticket_id bigint)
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
  if t.booking_id is not null then update public.bookings set status = 'cancelled' where booking_id = t.booking_id; end if;
  perform public.write_audit('cancel_ticket', 'booking_tickets', t.ticket_id::text, jsonb_build_object('code', t.ticket_code));
  return t;
end $$;

-- 7.6 เจ้าหน้าที่/แอดมินเปลี่ยนสถานะตั๋ว: รอยืนยัน -> ยืนยัน -> เสร็จสิ้น (ยกเลิกได้ก่อนเสร็จสิ้น)
create or replace function public.set_ticket_status(p_ticket_id bigint, p_status text)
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
  if t.booking_id is not null then update public.bookings set status = p_status where booking_id = t.booking_id; end if;
  perform public.write_audit('ticket_status', 'booking_tickets', t.ticket_id::text,
    jsonb_build_object('code', t.ticket_code, 'from', old_status, 'to', p_status));
  return t;
end $$;

-- สิทธิ์เรียกใช้ฟังก์ชัน: เฉพาะผู้ที่ล็อกอิน
revoke all on function public.spa_available_slots(public.services.service_id%type, date) from public, anon;
revoke all on function public.book_spa(public.services.service_id%type, public.staff.staff_id%type, date, time, text) from public, anon;
revoke all on function public.book_car_test_drive(public.cars.vin%type, date, time, text) from public, anon;
revoke all on function public.book_gym_trial(text, date, time, text) from public, anon;
revoke all on function public.cancel_ticket(bigint) from public, anon;
revoke all on function public.set_ticket_status(bigint, text) from public, anon;
revoke all on function public.admin_view(text) from public, anon;
grant execute on function public.spa_available_slots(public.services.service_id%type, date) to authenticated;
grant execute on function public.book_spa(public.services.service_id%type, public.staff.staff_id%type, date, time, text) to authenticated;
grant execute on function public.book_car_test_drive(public.cars.vin%type, date, time, text) to authenticated;
grant execute on function public.book_gym_trial(text, date, time, text) to authenticated;
grant execute on function public.cancel_ticket(bigint) to authenticated;
grant execute on function public.set_ticket_status(bigint, text) to authenticated;
grant execute on function public.admin_view(text) to authenticated;

-- =====================================================================
-- ตั้งแอดมินคนแรก (รันแยกหลังสมัครบัญชีของตัวเองในเว็บแล้ว เปลี่ยนอีเมลให้ตรง):
--   update public.app_users set role = 'admin' where email = 'you@example.com';
-- หลังจากนั้นแอดมินเปลี่ยนบทบาทคนอื่นได้ที่เมนู "ผู้ใช้และสิทธิ์" ในเว็บ
-- =====================================================================
