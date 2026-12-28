-- ============================================================
-- منصة مقاصف الأندلس — تدفق المخازن (قرار أحمد 2026-12-28)
-- مخزن لكل قسم (أهلي/عالمي)، مسؤول مخازن لكل قسم يرى مخزنه ومقاصفه فقط،
-- طلب البضاعة يصل لمسؤول المخازن مباشرة وينفّذه فيخصم من المخزن ويضيف للمقصف،
-- مشرف المقصف يدخل الإيراد اليومي ومسؤول المخازن يؤكد الاستلام،
-- المحاسب يرى كل شيء قراءة فقط عدا الحسابات والصلاحيات، والأدمن وحده يعيّن الربط.
-- آمن للتكرار (idempotent). شغّله كاملًا في Supabase SQL Editor لمشروع andalus-canteens.
-- ============================================================

-- ---------- 1) جدول المخازن + مخزنا القسمين ----------
create table if not exists public.warehouses (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  branch text not null unique check (branch in ('أهلي','عالمي')),
  created_at timestamptz not null default now()
);
insert into public.warehouses (name, branch) values
  ('مخزن الأهلي', 'أهلي'),
  ('مخزن العالمي', 'عالمي')
on conflict (branch) do nothing;

-- ---------- 2) روابط المخزن ----------
alter table public.canteens        add column if not exists warehouse_id uuid references public.warehouses(id) on delete set null;
alter table public.profiles        add column if not exists warehouse_id uuid references public.warehouses(id) on delete set null;
alter table public.warehouse_items add column if not exists warehouse_id uuid references public.warehouses(id) on delete set null;
alter table public.warehouse_items add column if not exists sale_price numeric not null default 0;
alter table public.warehouse_movements add column if not exists warehouse_id uuid references public.warehouses(id) on delete set null;
alter table public.products        add column if not exists warehouse_item_id uuid references public.warehouse_items(id) on delete set null;
alter table public.supply_requests add column if not exists warehouse_id uuid references public.warehouses(id) on delete set null;
alter table public.supply_requests add column if not exists delivered_by uuid references auth.users(id);
alter table public.supply_requests add column if not exists delivered_at timestamptz;
alter table public.daily_revenue   add column if not exists received_by uuid references auth.users(id);
alter table public.daily_revenue   add column if not exists received_at timestamptz;

-- ربط المقاصف الحالية بمخزن قسمها، والطلبات الحالية بمخزن مقصفها
update public.canteens c set warehouse_id = w.id
  from public.warehouses w where w.branch = c.branch and c.warehouse_id is null;
update public.supply_requests s set warehouse_id = c.warehouse_id
  from public.canteens c where c.id = s.canteen_id and s.warehouse_id is null;
-- أصناف المخزن المركزي القديمة بلا مخزن: تبقى للأدمن حتى يعيّن مخزنها من قسم «المخزن»
-- (لا نخمّن قسمها حتى لا تظهر لمسؤول مخازن غير معني).

-- حالات طلب جديدة مع إبقاء القديمة صالحة
alter table public.supply_requests drop constraint if exists supply_requests_status_check;
alter table public.supply_requests add constraint supply_requests_status_check
  check (status in ('جديد','قيد المراجعة','قيد التجهيز','معتمد','تم التسليم','مرفوض'));

-- ---------- 3) أصناف طلب منظمة ----------
create table if not exists public.supply_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.supply_requests(id) on delete cascade,
  warehouse_item_id uuid references public.warehouse_items(id) on delete set null,
  name text not null,
  qty_requested numeric not null default 0 check (qty_requested > 0),
  qty_delivered numeric not null default 0 check (qty_delivered >= 0),
  created_at timestamptz not null default now()
);
create index if not exists idx_supply_items_request on public.supply_request_items(request_id);
create index if not exists idx_canteens_warehouse on public.canteens(warehouse_id);
create index if not exists idx_wh_items_warehouse on public.warehouse_items(warehouse_id);
create index if not exists idx_supply_warehouse on public.supply_requests(warehouse_id);

-- ---------- 4) دوال النطاق ----------
create or replace function public.my_warehouse_id() returns uuid
language sql stable security definer set search_path = public as $$
  select warehouse_id from public.profiles
  where id = auth.uid() and status = 'active' and role = 'warehouse_manager';
$$;

create or replace function public.is_my_warehouse(wid uuid) returns boolean
language sql stable as $$
  select public.is_admin()
      or (public.app_role() = 'warehouse_manager' and wid is not null and wid = public.my_warehouse_id());
$$;

-- مسؤول المخازن: مقاصف مخزنه فقط (كان يرى كل المقاصف)
create or replace function public.can_access_canteen(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.app_role() in ('admin','general_manager','accountant') then true
    when public.app_role() = 'warehouse_manager' then
      exists (select 1 from public.canteens c
              where c.id = cid and c.warehouse_id is not null
                and c.warehouse_id = public.my_warehouse_id())
    when public.app_role() = 'canteen_supervisor' then
      cid is not null and cid = (select canteen_id from public.profiles where id = auth.uid())
    when public.app_role() = 'phase_supervisor' then
      exists (select 1 from public.canteens c
              where c.id = cid
                and c.phase_id = (select phase_id from public.profiles where id = auth.uid()))
    else false
  end;
$$;
-- can_write_canteen كما هي: أدمن/مشرف مرحلة/مشرف مقصف فقط (لا محاسب ولا مدير عام ولا مسؤول مخازن)

-- منع تغيير الربط ذاتيًا (يُضاف warehouse_id لقائمة النطاق)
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
    and warehouse_id is not distinct from (select warehouse_id from public.profiles where id = auth.uid())
  ));

-- ---------- 5) RLS: المخازن وأصنافها وحركاتها ----------
alter table public.warehouses enable row level security;
alter table public.supply_request_items enable row level security;
grant select, insert, update, delete on public.warehouses to authenticated;
grant select, insert, update, delete on public.supply_request_items to authenticated;

drop policy if exists warehouses_select on public.warehouses;
create policy warehouses_select on public.warehouses for select using (
  public.app_role() in ('admin','general_manager','accountant')
  or (public.app_role() = 'warehouse_manager' and id = public.my_warehouse_id())
  or exists (select 1 from public.canteens c where c.warehouse_id = warehouses.id
             and public.can_access_canteen(c.id))
);
drop policy if exists warehouses_write on public.warehouses;
create policy warehouses_write on public.warehouses for all
  using (public.is_admin()) with check (public.is_admin());

-- أصناف المخزن: مسؤول المخازن مخزنه فقط، المشرفون يرون كتالوج مخزن مقصفهم للطلب،
-- المحاسب/المدير العام قراءة الكل، الكتابة للأدمن أو مسؤول المخزن صاحب الصنف
drop policy if exists wh_items_select on public.warehouse_items;
create policy wh_items_select on public.warehouse_items for select using (
  public.app_role() in ('admin','general_manager','accountant')
  or (public.app_role() = 'warehouse_manager' and warehouse_id = public.my_warehouse_id())
  or exists (select 1 from public.canteens c where c.warehouse_id = warehouse_items.warehouse_id
             and public.can_access_canteen(c.id))
);
drop policy if exists wh_items_write on public.warehouse_items;
create policy wh_items_write on public.warehouse_items for all
  using (public.is_my_warehouse(warehouse_id))
  with check (public.is_my_warehouse(warehouse_id));

drop policy if exists wh_mov_select on public.warehouse_movements;
create policy wh_mov_select on public.warehouse_movements for select using (
  public.app_role() in ('admin','general_manager','accountant')
  or (public.app_role() = 'warehouse_manager' and warehouse_id = public.my_warehouse_id())
  or public.can_access_canteen(canteen_id)
);
drop policy if exists wh_mov_write on public.warehouse_movements;
create policy wh_mov_write on public.warehouse_movements for all
  using (public.is_my_warehouse(warehouse_id))
  with check (public.is_my_warehouse(warehouse_id));

-- المنتجات (مخزون المقصف وأسعاره): مسؤول المخازن مقاصف مخزنه فقط ويحدد سعر البيع،
-- المشرفون كمية/توفر مقصفهم فقط (حارس الأسعار الحالي باقٍ)
drop policy if exists products_select on public.products;
create policy products_select on public.products for select
  using ((canteen_id is null and public.app_role() in ('admin','general_manager','accountant'))
         or public.can_access_canteen(canteen_id));
drop policy if exists products_write on public.products;
create policy products_write on public.products for insert
  with check (public.is_admin() or public.can_access_canteen(canteen_id)
              and public.app_role() in ('warehouse_manager','phase_supervisor','canteen_supervisor'));
drop policy if exists products_update on public.products;
create policy products_update on public.products for update
  using (public.is_admin() or (public.can_access_canteen(canteen_id)
         and public.app_role() in ('warehouse_manager','phase_supervisor','canteen_supervisor')))
  with check (public.is_admin() or (public.can_access_canteen(canteen_id)
         and public.app_role() in ('warehouse_manager','phase_supervisor','canteen_supervisor')));
drop policy if exists products_delete on public.products;
create policy products_delete on public.products for delete
  using (public.is_admin() or (public.app_role() = 'warehouse_manager' and public.can_access_canteen(canteen_id)));

-- طلبات البضاعة: تصل لمسؤول مخزن المقصف مباشرة
drop policy if exists supply_select on public.supply_requests;
create policy supply_select on public.supply_requests for select
  using (public.can_access_canteen(canteen_id));
drop policy if exists supply_insert on public.supply_requests;
create policy supply_insert on public.supply_requests for insert
  with check (public.is_admin() or public.can_write_canteen(canteen_id));
drop policy if exists supply_update on public.supply_requests;
create policy supply_update on public.supply_requests for update
  using (public.is_admin()
         or (public.app_role() = 'warehouse_manager' and warehouse_id = public.my_warehouse_id())
         or public.can_write_canteen(canteen_id))
  with check (public.is_admin()
         or (public.app_role() = 'warehouse_manager' and warehouse_id = public.my_warehouse_id())
         or public.can_write_canteen(canteen_id));
drop policy if exists supply_delete on public.supply_requests;
create policy supply_delete on public.supply_requests for delete using (public.is_admin());

drop policy if exists supply_items_select on public.supply_request_items;
create policy supply_items_select on public.supply_request_items for select using (
  exists (select 1 from public.supply_requests s where s.id = request_id
          and public.can_access_canteen(s.canteen_id)));
drop policy if exists supply_items_write on public.supply_request_items;
create policy supply_items_write on public.supply_request_items for all using (
  exists (select 1 from public.supply_requests s where s.id = request_id
          and (public.is_admin() or public.can_write_canteen(s.canteen_id)
               or (public.app_role() = 'warehouse_manager' and s.warehouse_id = public.my_warehouse_id()))))
  with check (
  exists (select 1 from public.supply_requests s where s.id = request_id
          and (public.is_admin() or public.can_write_canteen(s.canteen_id)
               or (public.app_role() = 'warehouse_manager' and s.warehouse_id = public.my_warehouse_id()))));

-- الإيراد اليومي: إدخال مشرف المقصف/المرحلة، مسؤول المخازن يرى مقاصفه ويؤكد الاستلام فقط
-- (سياسات الجدول العامة الحالية تعتمد can_access_canteen/can_write_canteen فتصبح مقيدة تلقائيًا؛
--  نضيف سياسة تحديث ضيقة لتأكيد الاستلام وحارسًا يمنع تعديل المبلغ)
drop policy if exists daily_revenue_receipt_update on public.daily_revenue;
create policy daily_revenue_receipt_update on public.daily_revenue for update
  using (public.app_role() = 'warehouse_manager' and public.can_access_canteen(canteen_id))
  with check (public.app_role() = 'warehouse_manager' and public.can_access_canteen(canteen_id)
              and received_by = auth.uid());

create or replace function public.guard_revenue_receipt() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() = 'warehouse_manager' then
    if new.amount is distinct from old.amount
       or new.canteen_id is distinct from old.canteen_id
       or new.revenue_date is distinct from old.revenue_date
       or new.payment_method is distinct from old.payment_method
       or new.status is distinct from old.status then
      raise exception 'مسؤول المخازن يؤكد استلام الإيراد فقط ولا يعدّل بياناته';
    end if;
    new.received_by := auth.uid();
    new.received_at := coalesce(new.received_at, now());
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_revenue_receipt on public.daily_revenue;
create trigger trg_guard_revenue_receipt before update on public.daily_revenue
  for each row execute function public.guard_revenue_receipt();

-- ---------- 6) حارس التسليم: لا «تم التسليم» إلا عبر دالة التنفيذ ----------
create or replace function public.guard_approval() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.app_role();
begin
  if tg_table_name = 'supply_requests' then
    if new.status in ('معتمد','قيد التجهيز','تم التسليم','مرفوض')
       and (tg_op = 'INSERT' or old.status is distinct from new.status)
       and r not in ('admin','warehouse_manager') then
      raise exception 'تجهيز طلبات البضاعة وتسليمها للأدمن أو مسؤول المخازن فقط';
    end if;
    if new.status = 'تم التسليم'
       and (tg_op = 'INSERT' or old.status is distinct from new.status)
       and coalesce(current_setting('app.fulfill_supply', true), '') <> 'on' then
      raise exception 'استخدم زر «تنفيذ وتسليم» حتى يُخصم من المخزن ويُضاف للمقصف';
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

-- ---------- 7) تنفيذ الطلب ذريًا: خصم المخزن + إضافة المقصف + حركة ----------
create or replace function public.fulfill_supply_request(p_request_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  req public.supply_requests%rowtype;
  it record;
  wh public.warehouse_items%rowtype;
begin
  select * into req from public.supply_requests where id = p_request_id for update;
  if not found then raise exception 'الطلب غير موجود'; end if;
  if not (public.is_admin()
          or (public.app_role() = 'warehouse_manager' and req.warehouse_id = public.my_warehouse_id())) then
    raise exception 'تنفيذ هذا الطلب لمسؤول مخزنه أو الأدمن فقط';
  end if;
  if req.status = 'تم التسليم' then raise exception 'هذا الطلب تم تسليمه من قبل'; end if;
  if req.status = 'مرفوض' then raise exception 'هذا الطلب مرفوض'; end if;
  if not exists (select 1 from public.supply_request_items where request_id = p_request_id) then
    raise exception 'الطلب بلا أصناف منظمة؛ عدّل الطلب واختر أصنافًا من كتالوج المخزن أولًا';
  end if;

  for it in select * from public.supply_request_items where request_id = p_request_id loop
    if it.warehouse_item_id is null then
      raise exception 'الصنف «%» غير مربوط بكتالوج المخزن', it.name;
    end if;
    select * into wh from public.warehouse_items where id = it.warehouse_item_id for update;
    if wh.warehouse_id is distinct from req.warehouse_id then
      raise exception 'الصنف «%» ليس من مخزن هذا الطلب', it.name;
    end if;
    if wh.qty < it.qty_requested then
      raise exception 'كمية «%» في المخزن (%) أقل من المطلوب (%)', it.name, wh.qty, it.qty_requested;
    end if;
    update public.warehouse_items set qty = qty - it.qty_requested where id = wh.id;
    -- إضافة لمخزون المقصف: تحديث منتج مربوط بالصنف أو إنشاء منتج بسعر بيع المخزن
    update public.products
       set stock_qty = stock_qty + it.qty_requested,
           sale_price = case when wh.sale_price > 0 then wh.sale_price else sale_price end,
           cost_price = case when wh.cost_price > 0 then wh.cost_price else cost_price end,
           is_available = true
     where canteen_id = req.canteen_id and warehouse_item_id = wh.id;
    if not found then
      insert into public.products (name, category, unit, cost_price, sale_price, stock_qty, min_stock, canteen_id, warehouse_item_id, is_available)
      values (wh.name, wh.category, coalesce(wh.unit,'حبة'), wh.cost_price, wh.sale_price,
              it.qty_requested, wh.min_qty, req.canteen_id, wh.id, true);
    end if;
    insert into public.warehouse_movements (item_id, warehouse_id, canteen_id, movement_type, qty, notes, created_by)
    values (wh.id, req.warehouse_id, req.canteen_id, 'صرف', it.qty_requested,
            'تنفيذ طلب بضاعة ' || p_request_id::text, auth.uid());
    update public.supply_request_items set qty_delivered = qty_requested where id = it.id;
  end loop;

  perform set_config('app.fulfill_supply', 'on', true);
  update public.supply_requests
     set status = 'تم التسليم', delivered_by = auth.uid(), delivered_at = now(), updated_at = now()
   where id = p_request_id;
end;
$$;
revoke all on function public.fulfill_supply_request(uuid) from public, anon;
grant execute on function public.fulfill_supply_request(uuid) to authenticated;

create or replace function public.confirm_revenue_receipt(p_revenue_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare rev public.daily_revenue%rowtype;
begin
  select * into rev from public.daily_revenue where id = p_revenue_id for update;
  if not found then raise exception 'الإيراد غير موجود'; end if;
  if not (public.is_admin()
          or (public.app_role() = 'warehouse_manager' and public.can_access_canteen(rev.canteen_id))) then
    raise exception 'تأكيد الاستلام لمسؤول مخازن مقاصف هذا الإيراد أو الأدمن فقط';
  end if;
  if rev.received_at is not null then raise exception 'تم تأكيد استلام هذا الإيراد من قبل'; end if;
  update public.daily_revenue set received_by = auth.uid(), received_at = now() where id = p_revenue_id;
end;
$$;
revoke all on function public.confirm_revenue_receipt(uuid) from public, anon;
grant execute on function public.confirm_revenue_receipt(uuid) to authenticated;

-- سجل عمليات للمخازن الجديدة
drop trigger if exists trg_log_warehouses on public.warehouses;
create trigger trg_log_warehouses after insert or update or delete on public.warehouses
  for each row execute function public.log_change();

-- ============================================================
-- تحقق بعد التشغيل (شغّلها وحدها، المتوقع: مخزنان، وكل مقصف مربوط بمخزن قسمه):
-- select name, branch from public.warehouses order by branch;
-- select c.name, c.branch, w.name as warehouse from public.canteens c
--   left join public.warehouses w on w.id = c.warehouse_id order by c.branch, c.name;
-- select count(*) as unassigned_warehouse_items from public.warehouse_items where warehouse_id is null;
-- ============================================================
