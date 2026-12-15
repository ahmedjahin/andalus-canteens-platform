-- ============================================================
-- مقاصف الأندلس — مخطط قاعدة البيانات + سياسات الصلاحيات (RLS)
-- شغّل هذا الملف كاملاً في Supabase: SQL Editor > New query > Run
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- الأدوار ----------
-- admin = أدمن | general_manager = مدير عام | phase_supervisor = مشرف مرحلة
-- canteen_supervisor = مشرف مقصف | warehouse_manager = مسؤول مخزن

create table if not exists public.phases (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  branch text not null check (branch in ('أهلي','عالمي')),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (name, branch)
);

create table if not exists public.canteens (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  branch text not null check (branch in ('أهلي','عالمي')),
  phase_id uuid references public.phases(id) on delete set null,
  location text,
  annual_target numeric not null default 0,
  status text not null default 'نشط' check (status in ('نشط','مغلق','صيانة')),
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'canteen_supervisor'
    check (role in ('admin','general_manager','phase_supervisor','canteen_supervisor','warehouse_manager')),
  branch text check (branch in ('أهلي','عالمي')),
  phase_id uuid references public.phases(id) on delete set null,
  canteen_id uuid references public.canteens(id) on delete set null,
  status text not null default 'pending' check (status in ('active','pending','disabled')),
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text,
  unit text default 'حبة',
  cost_price numeric not null default 0,
  sale_price numeric not null default 0,
  stock_qty numeric not null default 0,
  min_stock numeric not null default 0,
  canteen_id uuid references public.canteens(id) on delete set null,
  is_available boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.warehouse_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text,
  unit text default 'حبة',
  qty numeric not null default 0,
  min_qty numeric not null default 0,
  cost_price numeric not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.warehouse_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.warehouse_items(id) on delete cascade,
  canteen_id uuid references public.canteens(id) on delete set null,
  movement_type text not null check (movement_type in ('إدخال','صرف','تسوية')),
  qty numeric not null default 0,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.daily_stock_counts (
  id uuid primary key default gen_random_uuid(),
  canteen_id uuid references public.canteens(id) on delete cascade,
  count_date date not null default current_date,
  items jsonb not null default '[]'::jsonb, -- [{product, expected, actual, unit_cost}]
  variance_value numeric not null default 0,
  status text not null default 'قيد المراجعة' check (status in ('قيد المراجعة','معتمد','مرفوض')),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.supply_requests (
  id uuid primary key default gen_random_uuid(),
  canteen_id uuid references public.canteens(id) on delete cascade,
  items jsonb not null default '[]'::jsonb, -- [{name, qty, unit}]
  status text not null default 'قيد المراجعة'
    check (status in ('قيد المراجعة','معتمد','تم التسليم','مرفوض')),
  notes text,
  requested_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  job_title text,
  phone text,
  canteen_id uuid references public.canteens(id) on delete set null,
  base_salary numeric not null default 0,
  status text not null default 'على رأس العمل' check (status in ('على رأس العمل','إجازة','منتهي')),
  hire_date date,
  created_at timestamptz not null default now()
);

create table if not exists public.daily_revenue (
  id uuid primary key default gen_random_uuid(),
  canteen_id uuid references public.canteens(id) on delete cascade,
  revenue_date date not null default current_date,
  amount numeric not null default 0,
  payment_method text not null default 'نقدي' check (payment_method in ('نقدي','شبكة','تحويل','مختلط')),
  status text not null default 'مسجل' check (status in ('مسجل','معتمد','مرفوض')),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  canteen_id uuid references public.canteens(id) on delete set null,
  expense_date date not null default current_date,
  category text,
  description text,
  amount numeric not null default 0,
  payment_method text default 'نقدي',
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.waste (
  id uuid primary key default gen_random_uuid(),
  canteen_id uuid references public.canteens(id) on delete set null,
  waste_date date not null default current_date,
  product_name text,
  qty numeric not null default 0,
  unit_cost numeric not null default 0,
  total_value numeric generated always as (qty * unit_cost) stored,
  reason text not null default 'تالف' check (reason in ('تالف','منتهي الصلاحية','فرق جرد','أخرى')),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.salaries (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid references public.workers(id) on delete cascade,
  canteen_id uuid references public.canteens(id) on delete set null,
  month text not null, -- YYYY-MM
  base_salary numeric not null default 0,
  allowances numeric not null default 0,
  deductions numeric not null default 0,
  net_salary numeric generated always as (base_salary + allowances - deductions) stored,
  status text not null default 'قيد المراجعة' check (status in ('قيد المراجعة','معتمد','تم الصرف')),
  created_at timestamptz not null default now()
);

create table if not exists public.external_orders (
  id uuid primary key default gen_random_uuid(),
  student_name text not null,
  branch text check (branch in ('أهلي','عالمي')),
  phase_id uuid references public.phases(id) on delete set null,
  class_name text,
  canteen_id uuid references public.canteens(id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  amount numeric not null default 0,
  profit numeric not null default 0,
  order_status text not null default 'جديد' check (order_status in ('جديد','قيد التجهيز','جاهز','تم التسليم','ملغي')),
  payment_status text not null default 'غير مدفوع' check (payment_status in ('غير مدفوع','مدفوع')),
  delivery_status text not null default 'لم يسلم' check (delivery_status in ('لم يسلم','تم التسليم')),
  order_date date not null default current_date,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id),
  actor_email text,
  action text not null,
  entity text,
  entity_id text,
  details jsonb,
  created_at timestamptz not null default now()
);

-- ---------- دوال الصلاحيات ----------
create or replace function public.app_profile()
returns public.profiles language sql stable security definer set search_path = public as $$
  select * from public.profiles where id = auth.uid();
$$;

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select case when status = 'active' then role else null end
  from public.profiles where id = auth.uid();
$$;

create or replace function public.is_admin() returns boolean
language sql stable as $$ select public.app_role() = 'admin'; $$;

create or replace function public.is_reader() returns boolean
language sql stable as $$ select public.app_role() in ('admin','general_manager'); $$;

-- هل يستطيع المستخدم الحالي الوصول لهذا المقصف؟
create or replace function public.can_access_canteen(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.app_role() in ('admin','general_manager','warehouse_manager') then true
    when public.app_role() = 'canteen_supervisor' then
      cid is not null and cid = (select canteen_id from public.profiles where id = auth.uid())
    when public.app_role() = 'phase_supervisor' then
      exists (select 1 from public.canteens c
              where c.id = cid
                and c.phase_id = (select phase_id from public.profiles where id = auth.uid()))
    else false
  end;
$$;

-- كتابة (إضافة/تعديل) على بيانات مقصف: المدير العام قراءة فقط
create or replace function public.can_write_canteen(cid uuid) returns boolean
language sql stable as $$
  select public.app_role() <> 'general_manager' and public.can_access_canteen(cid);
$$;

-- ---------- إنشاء ملف شخصي تلقائياً عند التسجيل ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role, status)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name', 'canteen_supervisor', 'pending')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- سجل العمليات التلقائي ----------
create or replace function public.log_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.activity_log (actor_id, actor_email, action, entity, entity_id, details)
  values (auth.uid(),
          (select email from public.profiles where id = auth.uid()),
          tg_op, tg_table_name,
          coalesce((to_jsonb(new)->>'id'), (to_jsonb(old)->>'id')),
          jsonb_build_object('new', to_jsonb(new), 'old', to_jsonb(old)));
  return coalesce(new, old);
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['canteens','phases','products','warehouse_items','supply_requests',
    'daily_revenue','expenses','waste','salaries','external_orders','daily_stock_counts','workers','profiles']
  loop
    execute format('drop trigger if exists trg_log_%I on public.%I', t, t);
    execute format('create trigger trg_log_%I after insert or update or delete on public.%I
                    for each row execute function public.log_change()', t, t);
  end loop;
end $$;

-- ---------- تفعيل RLS ----------
do $$
declare t text;
begin
  foreach t in array array['profiles','phases','canteens','products','warehouse_items',
    'warehouse_movements','daily_stock_counts','supply_requests','workers','daily_revenue',
    'expenses','waste','salaries','external_orders','activity_log']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------- سياسات عامة ----------
-- المراحل والمقاصف: قراءة لكل حساب مفعّل ضمن نطاقه، كتابة للأدمن (ومشرف المرحلة لمقاصف مرحلته تعديلاً)
drop policy if exists phases_select on public.phases;
create policy phases_select on public.phases for select using (public.app_role() is not null);
drop policy if exists phases_write on public.phases;
create policy phases_write on public.phases for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists canteens_select on public.canteens;
create policy canteens_select on public.canteens for select using (public.can_access_canteen(id));
drop policy if exists canteens_insert on public.canteens;
create policy canteens_insert on public.canteens for insert with check (public.is_admin());
drop policy if exists canteens_update on public.canteens;
create policy canteens_update on public.canteens for update
  using (public.is_admin() or (public.app_role() = 'phase_supervisor' and public.can_access_canteen(id)))
  with check (public.is_admin() or (public.app_role() = 'phase_supervisor' and public.can_access_canteen(id)));
drop policy if exists canteens_delete on public.canteens;
create policy canteens_delete on public.canteens for delete using (public.is_admin());

-- الملفات الشخصية: المستخدم يرى ملفه، الأدمن يدير الكل
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert with check (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (public.is_admin() or id = auth.uid())
  with check (public.is_admin() or (id = auth.uid() and role = (select role from public.profiles where id = auth.uid())
              and status = (select status from public.profiles where id = auth.uid())));
drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles for delete using (public.is_admin());

-- جداول مرتبطة بمقصف: قراءة ضمن النطاق، كتابة ضمن النطاق (المدير العام قراءة فقط)، حذف للأدمن
do $$
declare t text;
begin
  foreach t in array array['daily_revenue','expenses','waste','daily_stock_counts','external_orders','workers','salaries']
  loop
    execute format('drop policy if exists %I_select on public.%I', t, t);
    execute format('create policy %I_select on public.%I for select
                    using (canteen_id is null and public.is_reader() or public.can_access_canteen(canteen_id))', t, t);
    execute format('drop policy if exists %I_insert on public.%I', t, t);
    execute format('create policy %I_insert on public.%I for insert
                    with check (public.can_write_canteen(canteen_id))', t, t);
    execute format('drop policy if exists %I_update on public.%I', t, t);
    execute format('create policy %I_update on public.%I for update
                    using (public.can_write_canteen(canteen_id))
                    with check (public.can_write_canteen(canteen_id))', t, t);
    execute format('drop policy if exists %I_delete on public.%I', t, t);
    execute format('create policy %I_delete on public.%I for delete using (public.is_admin())', t, t);
  end loop;
end $$;

-- المنتجات: مسؤول المخزن والأدمن كتابة كاملة، المشرفون قراءة/تعديل مخزون مقصفهم
drop policy if exists products_select on public.products;
create policy products_select on public.products for select
  using (canteen_id is null and public.app_role() is not null or public.can_access_canteen(canteen_id));
drop policy if exists products_write on public.products;
create policy products_write on public.products for insert
  with check (public.app_role() in ('admin','warehouse_manager') or public.can_write_canteen(canteen_id));
drop policy if exists products_update on public.products;
create policy products_update on public.products for update
  using (public.app_role() in ('admin','warehouse_manager') or public.can_write_canteen(canteen_id))
  with check (public.app_role() in ('admin','warehouse_manager') or public.can_write_canteen(canteen_id));
drop policy if exists products_delete on public.products;
create policy products_delete on public.products for delete
  using (public.app_role() in ('admin','warehouse_manager'));

-- المخزن المركزي وحركاته: مسؤول المخزن والأدمن، والمدير العام قراءة
drop policy if exists wh_items_select on public.warehouse_items;
create policy wh_items_select on public.warehouse_items for select using (public.app_role() is not null);
drop policy if exists wh_items_write on public.warehouse_items;
create policy wh_items_write on public.warehouse_items for all
  using (public.app_role() in ('admin','warehouse_manager'))
  with check (public.app_role() in ('admin','warehouse_manager'));

drop policy if exists wh_mov_select on public.warehouse_movements;
create policy wh_mov_select on public.warehouse_movements for select
  using (public.app_role() in ('admin','general_manager','warehouse_manager') or public.can_access_canteen(canteen_id));
drop policy if exists wh_mov_write on public.warehouse_movements;
create policy wh_mov_write on public.warehouse_movements for all
  using (public.app_role() in ('admin','warehouse_manager'))
  with check (public.app_role() in ('admin','warehouse_manager'));

-- طلبات البضاعة: المشرف يطلب لمقصف/مرحلته، مسؤول المخزن والأدمن يعتمدان ويسلّمان
drop policy if exists supply_select on public.supply_requests;
create policy supply_select on public.supply_requests for select using (public.can_access_canteen(canteen_id));
drop policy if exists supply_insert on public.supply_requests;
create policy supply_insert on public.supply_requests for insert with check (public.can_write_canteen(canteen_id));
drop policy if exists supply_update on public.supply_requests;
create policy supply_update on public.supply_requests for update
  using (public.app_role() in ('admin','warehouse_manager') or public.can_write_canteen(canteen_id))
  with check (public.app_role() in ('admin','warehouse_manager') or public.can_write_canteen(canteen_id));
drop policy if exists supply_delete on public.supply_requests;
create policy supply_delete on public.supply_requests for delete using (public.is_admin());

-- سجل العمليات: الأدمن والمدير العام فقط
drop policy if exists activity_select on public.activity_log;
create policy activity_select on public.activity_log for select using (public.is_reader());
drop policy if exists activity_insert on public.activity_log;
create policy activity_insert on public.activity_log for insert with check (auth.uid() is not null);

-- ============================================================
-- إنشاء أول أدمن (Bootstrap):
-- 1) أنشئ حسابك من صفحة تسجيل الدخول في المنصة (إنشاء حساب)
--    أو من Supabase: Authentication > Users > Add user
-- 2) ثم شغّل السطر التالي مع استبدال البريد ببريدك:
--
-- update public.profiles
-- set role = 'admin', status = 'active'
-- where email = 'YOUR-EMAIL@example.com';
-- ============================================================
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
