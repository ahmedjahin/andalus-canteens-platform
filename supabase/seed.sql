-- بيانات تجريبية اختيارية (أمثلة فقط — ليست بيانات حقيقية)
-- شغّلها بعد schema.sql إذا أردت تجربة المنصة بسرعة، واحذفها لاحقاً من الجداول.
insert into public.phases (name, branch, sort_order) values
  ('روضة','أهلي',1),('ابتدائية','أهلي',2),('متوسطة','أهلي',3),('ثانوية','أهلي',4),
  ('روضة','عالمي',1),('ابتدائية','عالمي',2),('متوسطة','عالمي',3),('ثانوية','عالمي',4)
on conflict (name, branch) do nothing;

insert into public.canteens (name, branch, phase_id, annual_target, status)
select 'مقصف ' || p.name || ' ' || p.branch, p.branch, p.id, 150000, 'نشط'
from public.phases p
where not exists (select 1 from public.canteens c where c.phase_id = p.id);

insert into public.warehouse_items (name, category, unit, qty, min_qty, cost_price) values
  ('مياه معدنية 330مل','مشروبات','كرتون',120,30,12),
  ('عصير برتقال','مشروبات','كرتون',18,25,24),
  ('ساندويتش جبن','مخبوزات','حبة',200,50,2.5)
on conflict do nothing;
