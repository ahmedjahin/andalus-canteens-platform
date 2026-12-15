-- تقوية الصلاحيات 2026-12-15
-- 1) دور المحاسب
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin','general_manager','phase_supervisor','canteen_supervisor','warehouse_manager','accountant'));

-- 2) الوصول للقراءة: المحاسب يرى كل المقاصف (قراءة فقط)
create or replace function public.can_access_canteen(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.app_role() in ('admin','general_manager','warehouse_manager','accountant') then true
    when public.app_role() = 'canteen_supervisor' then
      cid is not null and cid = (select canteen_id from public.profiles where id = auth.uid())
    when public.app_role() = 'phase_supervisor' then
      exists (select 1 from public.canteens c
              where c.id = cid
                and c.phase_id = (select phase_id from public.profiles where id = auth.uid()))
    else false
  end;
$$;

-- 3) الكتابة على بيانات مقصف: لا مدير عام ولا محاسب ولا مسؤول مخزن
create or replace function public.can_write_canteen(cid uuid) returns boolean
language sql stable as $$
  select public.app_role() in ('admin','phase_supervisor','canteen_supervisor')
     and public.can_access_canteen(cid);
$$;

-- مسؤول المخزن ينشئ طلبات بضاعة ويعتمدها ويسلّمها
drop policy if exists supply_insert on public.supply_requests;
create policy supply_insert on public.supply_requests for insert
  with check (public.app_role() in ('admin','warehouse_manager') or public.can_write_canteen(canteen_id));

-- 4) الرواتب: كتابة للأدمن فقط، قراءة ضمن النطاق
drop policy if exists salaries_insert on public.salaries;
create policy salaries_insert on public.salaries for insert with check (public.is_admin());
drop policy if exists salaries_update on public.salaries;
create policy salaries_update on public.salaries for update
  using (public.is_admin()) with check (public.is_admin());

-- 5) منع تغيير النطاق ذاتيًا
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (public.is_admin() or id = auth.uid())
  with check (public.is_admin() or (
    id = auth.uid()
    and role = (select role from public.profiles where id = auth.uid())
    and status = (select status from public.profiles where id = auth.uid())
    and branch is not distinct from (select branch from public.profiles where id = auth.uid())
    and phase_id is not distinct from (select phase_id from public.profiles where id = auth.uid())
    and canteen_id is not distinct from (select canteen_id from public.profiles where id = auth.uid())
  ));

-- 6) منع اعتماد الذات
create or replace function public.guard_approval() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.app_role();
begin
  if tg_table_name = 'supply_requests' then
    if new.status in ('معتمد','تم التسليم','مرفوض')
       and (tg_op = 'INSERT' or old.status is distinct from new.status)
       and r not in ('admin','warehouse_manager') then
      raise exception 'اعتماد طلبات البضاعة وتسليمها للأدمن أو مسؤول المخزن فقط';
    end if;
  elsif tg_table_name in ('daily_revenue','daily_stock_counts') then
    if new.status in ('معتمد','مرفوض')
       and (tg_op = 'INSERT' or old.status is distinct from new.status)
       and r not in ('admin','phase_supervisor') then
      raise exception 'الاعتماد للأدمن أو مشرف المرحلة فقط';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_approval on public.supply_requests;
create trigger trg_guard_approval before insert or update on public.supply_requests
  for each row execute function public.guard_approval();
drop trigger if exists trg_guard_approval on public.daily_revenue;
create trigger trg_guard_approval before insert or update on public.daily_revenue
  for each row execute function public.guard_approval();
drop trigger if exists trg_guard_approval on public.daily_stock_counts;
create trigger trg_guard_approval before insert or update on public.daily_stock_counts
  for each row execute function public.guard_approval();

-- 7) أسعار المنتجات: المشرفون يعدّلون الكمية والتوفر فقط
create or replace function public.guard_product_prices() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() in ('phase_supervisor','canteen_supervisor')
     and (new.cost_price is distinct from old.cost_price
       or new.sale_price is distinct from old.sale_price
       or new.name is distinct from old.name
       or new.category is distinct from old.category
       or new.unit is distinct from old.unit
       or new.min_stock is distinct from old.min_stock
       or new.canteen_id is distinct from old.canteen_id) then
    raise exception 'تعديل الأسعار وبيانات المنتج للأدمن أو مسؤول المخزن فقط؛ يمكنك تعديل الكمية والتوفر';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_product_prices on public.products;
create trigger trg_guard_product_prices before update on public.products
  for each row execute function public.guard_product_prices();

-- 8) سجل العمليات لا يُكتب يدويًا
drop policy if exists activity_insert on public.activity_log;
create policy activity_insert on public.activity_log for insert with check (false);

-- المحاسب يطّلع على كل شيء قراءة فقط بما فيه سجل العمليات
create or replace function public.is_reader() returns boolean
language sql stable as $$ select public.app_role() in ('admin','general_manager','accountant'); $$;
