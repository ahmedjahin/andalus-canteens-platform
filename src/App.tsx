import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './supabaseClient';
import { ROLE_LABELS, type Profile, type Role, type Row } from './types';
import {
  fmt, money, todayISO, monthISO, fetchAll, insertRow, updateRow, deleteRow,
  downloadCSV, parseItems, itemsToText, parseCountItems, countVariance,
} from './lib';

/* ================= الإعدادات والأقسام ================= */

type SectionId =
  | 'home' | 'canteens' | 'phases' | 'reports' | 'gm' | 'products' | 'warehouse'
  | 'stock_counts' | 'supply' | 'workers' | 'revenue' | 'expenses' | 'waste'
  | 'salaries' | 'external' | 'activity' | 'accounts';

interface Section { id: SectionId; label: string; icon: string; roles: Role[] }
const ALL: Role[] = ['admin', 'general_manager', 'phase_supervisor', 'canteen_supervisor', 'warehouse_manager', 'accountant'];
const SECTIONS: Section[] = [
  { id: 'home', label: 'الرئيسية', icon: '⌂', roles: ALL },
  { id: 'canteens', label: 'المقاصف', icon: '▦', roles: ALL },
  { id: 'phases', label: 'المراحل', icon: '☰', roles: ['admin', 'general_manager', 'phase_supervisor', 'accountant'] },
  { id: 'reports', label: 'التقارير', icon: '◧', roles: ['admin', 'general_manager', 'phase_supervisor', 'accountant'] },
  { id: 'gm', label: 'لوحة المدير العام', icon: '★', roles: ['admin', 'general_manager', 'accountant'] },
  { id: 'products', label: 'المنتجات', icon: '◉', roles: ALL },
  { id: 'warehouse', label: 'مخزني', icon: '▤', roles: ['admin', 'general_manager', 'warehouse_manager', 'accountant'] },
  { id: 'stock_counts', label: 'الجرد اليومي', icon: '✓', roles: ['admin', 'general_manager', 'phase_supervisor', 'canteen_supervisor', 'accountant'] },
  { id: 'supply', label: 'طلبات البضاعة', icon: '⇪', roles: ALL },
  { id: 'workers', label: 'العمال', icon: '☺', roles: ['admin', 'general_manager', 'phase_supervisor', 'accountant'] },
  { id: 'revenue', label: 'الإيراد اليومي', icon: '﷼', roles: ALL },
  { id: 'expenses', label: 'المصروفات', icon: '−', roles: ['admin', 'general_manager', 'phase_supervisor', 'canteen_supervisor', 'accountant'] },
  { id: 'waste', label: 'الفاقد', icon: '✕', roles: ['admin', 'general_manager', 'phase_supervisor', 'canteen_supervisor', 'accountant'] },
  { id: 'salaries', label: 'الرواتب', icon: '◔', roles: ['admin', 'general_manager', 'phase_supervisor', 'accountant'] },
  { id: 'external', label: 'طلبات الطلاب الخارجية', icon: '✎', roles: ['admin', 'general_manager', 'phase_supervisor', 'canteen_supervisor', 'accountant'] },
  { id: 'activity', label: 'سجل العمليات', icon: '↺', roles: ['admin', 'general_manager', 'accountant'] },
  { id: 'accounts', label: 'الحسابات والصلاحيات', icon: '⚿', roles: ['admin'] },
];


/* تجميع الأقسام السبعة عشر في 6 تبويبات رئيسية (إعادة تصميم 2026-12-27، معتمدة من أحمد)
   طبقة عرض فقط: لا تغيّر الأقسام ولا مصفوفة الصلاحيات ولا منطق البيانات */
interface SectionGroup { id: string; label: string; icon: string; sections: SectionId[] }
const GROUPS: SectionGroup[] = [
  { id: 'overview', label: 'نظرة عامة', icon: '⌂', sections: ['home', 'gm'] },
  { id: 'daily', label: 'العمليات اليومية', icon: '◷', sections: ['revenue', 'stock_counts', 'external'] },
  { id: 'stock', label: 'المخزون والمشتريات', icon: '▤', sections: ['products', 'warehouse', 'supply', 'waste'] },
  { id: 'finance', label: 'المالية والموارد', icon: '﷼', sections: ['expenses', 'salaries', 'workers'] },
  { id: 'reports-group', label: 'التقارير', icon: '◧', sections: ['reports', 'activity'] },
  { id: 'admin-group', label: 'الإدارة', icon: '⚿', sections: ['canteens', 'phases', 'accounts'] },
];

interface Field {
  key: string; label: string;
  type?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'checkbox' | 'ref' | 'items' | 'count_items' | 'month';
  options?: string[]; ref?: 'phases' | 'canteens' | 'workers' | 'warehouses'; required?: boolean; hint?: string;
}
interface EntityConfig {
  table: string; title: string; singular: string;
  fields: Field[]; columns: { key: string; label: string; money?: boolean; ref?: string; date?: boolean }[];
  writeRoles: Role[]; orderBy?: string; statusKey?: string;
}
const BRANCHES = ['أهلي', 'عالمي'];
const canteenField: Field = { key: 'canteen_id', label: 'المقصف', type: 'ref', ref: 'canteens' };
const phaseField: Field = { key: 'phase_id', label: 'المرحلة', type: 'ref', ref: 'phases' };
const canteenCol = { key: 'canteen_id', label: 'المقصف', ref: 'canteens' };
const warehouseField: Field = { key: 'warehouse_id', label: 'المخزن المورِّد', type: 'ref', ref: 'warehouses' };
const warehouseCol = { key: 'warehouse_id', label: 'المخزن', ref: 'warehouses' };

const ENTITIES: Partial<Record<SectionId, EntityConfig>> = {
  canteens: {
    table: 'canteens', title: 'المقاصف', singular: 'مقصف',
    writeRoles: ['admin', 'phase_supervisor'],
    fields: [
      { key: 'name', label: 'اسم المقصف', required: true },
      { key: 'branch', label: 'القسم', type: 'select', options: BRANCHES, required: true },
      phaseField,
      warehouseField,
      { key: 'location', label: 'الموقع' },
      { key: 'annual_target', label: 'الهدف السنوي (ر.س)', type: 'number' },
      { key: 'status', label: 'الحالة', type: 'select', options: ['نشط', 'مغلق', 'صيانة'] },
    ],
    columns: [
      { key: 'name', label: 'المقصف' }, { key: 'branch', label: 'القسم' },
      { key: 'phase_id', label: 'المرحلة', ref: 'phases' }, warehouseCol,
      { key: 'annual_target', label: 'الهدف السنوي', money: true }, { key: 'status', label: 'الحالة' },
    ],
    statusKey: 'status',
  },
  phases: {
    table: 'phases', title: 'المراحل', singular: 'مرحلة', writeRoles: ['admin'],
    fields: [
      { key: 'name', label: 'اسم المرحلة', required: true },
      { key: 'branch', label: 'القسم', type: 'select', options: BRANCHES, required: true },
      { key: 'sort_order', label: 'الترتيب', type: 'number' },
    ],
    columns: [{ key: 'name', label: 'المرحلة' }, { key: 'branch', label: 'القسم' }, { key: 'sort_order', label: 'الترتيب' }],
    orderBy: 'sort_order',
  },
  products: {
    table: 'products', title: 'المنتجات', singular: 'منتج',
    writeRoles: ['admin', 'warehouse_manager', 'phase_supervisor', 'canteen_supervisor'],
    fields: [
      { key: 'name', label: 'اسم المنتج', required: true },
      { key: 'category', label: 'التصنيف' },
      { key: 'unit', label: 'الوحدة' },
      { key: 'cost_price', label: 'سعر التكلفة', type: 'number' },
      { key: 'sale_price', label: 'سعر البيع', type: 'number' },
      { key: 'stock_qty', label: 'الكمية بالمخزون', type: 'number' },
      { key: 'min_stock', label: 'الحد الأدنى', type: 'number' },
      canteenField,
      { key: 'is_available', label: 'متاح للبيع', type: 'checkbox' },
    ],
    columns: [
      { key: 'name', label: 'المنتج' }, { key: 'category', label: 'التصنيف' }, canteenCol,
      { key: 'cost_price', label: 'التكلفة', money: true }, { key: 'sale_price', label: 'البيع', money: true },
      { key: 'stock_qty', label: 'المخزون' }, { key: 'min_stock', label: 'الحد الأدنى' },
    ],
  },
  warehouse: {
    table: 'warehouse_items', title: 'مخزني', singular: 'صنف مخزن',
    writeRoles: ['admin', 'warehouse_manager'],
    fields: [
      { key: 'name', label: 'اسم الصنف', required: true },
      { key: 'warehouse_id', label: 'المخزن', type: 'ref', ref: 'warehouses' },
      { key: 'unit', label: 'الوحدة', type: 'select', options: ['حبة', 'كرتونة', 'علبة', 'كيس', 'عبوة', 'لتر', 'كجم'] },
      { key: 'qty', label: 'الكمية الموجودة في المخزن الآن', type: 'number' },
      { key: 'cost_price', label: 'سعر التكلفة', type: 'number', hint: 'تكلفة الصنف على المدرسة' },
      { key: 'sale_price', label: 'سعر البيع', type: 'number', hint: 'السعر اللي هيتباع به في المقصف' },
    ],
    columns: [
      { key: 'name', label: 'الصنف' }, warehouseCol, { key: 'unit', label: 'الوحدة' },
      { key: 'qty', label: 'الموجود في المخزن الآن' },
      { key: '__withdrawn', label: 'اتسحب للمقاصف' },
      { key: '__in_canteens', label: 'الموجود في المقاصف الآن' },
      { key: '__total_stock', label: 'الإجمالي الموجود الآن' },
      { key: 'cost_price', label: 'التكلفة', money: true }, { key: 'sale_price', label: 'سعر البيع', money: true },
    ],
  },
  stock_counts: {
    table: 'daily_stock_counts', title: 'الجرد اليومي', singular: 'جرد',
    writeRoles: ['admin', 'phase_supervisor', 'canteen_supervisor'],
    fields: [
      canteenField,
      { key: 'count_date', label: 'تاريخ الجرد', type: 'date' },
      { key: 'items', label: 'الأصناف', type: 'count_items', hint: 'سطر لكل صنف: المنتج,المتوقع,الفعلي,تكلفة الوحدة' },
      { key: 'status', label: 'الحالة', type: 'select', options: ['قيد المراجعة', 'معتمد', 'مرفوض'] },
      { key: 'notes', label: 'ملاحظات', type: 'textarea' },
    ],
    columns: [
      canteenCol, { key: 'count_date', label: 'التاريخ', date: true },
      { key: 'variance_value', label: 'قيمة الفرق', money: true }, { key: 'status', label: 'الحالة' },
    ],
    statusKey: 'status',
  },
  supply: {
    table: 'supply_requests', title: 'طلبات البضاعة', singular: 'طلب بضاعة',
    writeRoles: ['admin', 'phase_supervisor', 'canteen_supervisor', 'warehouse_manager'],
    fields: [
      canteenField,
      { key: 'items', label: 'الأصناف المطلوبة من كتالوج المخزن', type: 'items', hint: 'سطر لكل صنف بنفس اسمه في المخزن: الاسم,الكمية' },
      { key: 'status', label: 'الحالة', type: 'select', options: ['جديد', 'قيد التجهيز', 'مرفوض'] },
      { key: 'notes', label: 'ملاحظات', type: 'textarea' },
    ],
    columns: [canteenCol, warehouseCol, { key: 'items', label: 'الأصناف' }, { key: 'created_at', label: 'تاريخ الطلب', date: true }, { key: 'status', label: 'الحالة' }, { key: 'notes', label: 'ملاحظات' }],
    statusKey: 'status',
  },
  workers: {
    table: 'workers', title: 'العمال', singular: 'عامل',
    writeRoles: ['admin', 'phase_supervisor'],
    fields: [
      { key: 'full_name', label: 'الاسم', required: true },
      { key: 'job_title', label: 'المسمى الوظيفي' },
      { key: 'phone', label: 'الجوال' },
      canteenField,
      { key: 'base_salary', label: 'الراتب الأساسي', type: 'number' },
      { key: 'hire_date', label: 'تاريخ التعيين', type: 'date' },
      { key: 'status', label: 'الحالة', type: 'select', options: ['على رأس العمل', 'إجازة', 'منتهي'] },
    ],
    columns: [
      { key: 'full_name', label: 'العامل' }, { key: 'job_title', label: 'الوظيفة' }, canteenCol,
      { key: 'base_salary', label: 'الراتب', money: true }, { key: 'status', label: 'الحالة' },
    ],
    statusKey: 'status',
  },
  revenue: {
    table: 'daily_revenue', title: 'الإيراد اليومي', singular: 'إيراد',
    writeRoles: ['admin', 'phase_supervisor', 'canteen_supervisor'],
    fields: [
      canteenField,
      { key: 'revenue_date', label: 'التاريخ', type: 'date' },
      { key: 'amount', label: 'المبلغ', type: 'number', required: true },
      { key: 'payment_method', label: 'طريقة الدفع', type: 'select', options: ['نقدي', 'شبكة', 'تحويل', 'مختلط'] },
      { key: 'status', label: 'الحالة', type: 'select', options: ['مسجل', 'معتمد', 'مرفوض'] },
      { key: 'notes', label: 'ملاحظات', type: 'textarea' },
    ],
    columns: [
      canteenCol, { key: 'revenue_date', label: 'التاريخ', date: true },
      { key: 'amount', label: 'المبلغ', money: true }, { key: 'payment_method', label: 'الدفع' }, { key: 'status', label: 'الحالة' },
      { key: 'received_at', label: 'استلام المخازن', date: true },
    ],
    statusKey: 'status',
  },
  expenses: {
    table: 'expenses', title: 'المصروفات', singular: 'مصروف',
    writeRoles: ['admin', 'phase_supervisor', 'canteen_supervisor'],
    fields: [
      canteenField,
      { key: 'expense_date', label: 'التاريخ', type: 'date' },
      { key: 'category', label: 'التصنيف' },
      { key: 'description', label: 'الوصف' },
      { key: 'amount', label: 'المبلغ', type: 'number', required: true },
      { key: 'payment_method', label: 'طريقة الدفع', type: 'select', options: ['نقدي', 'شبكة', 'تحويل'] },
    ],
    columns: [
      canteenCol, { key: 'expense_date', label: 'التاريخ', date: true },
      { key: 'category', label: 'التصنيف' }, { key: 'description', label: 'الوصف' }, { key: 'amount', label: 'المبلغ', money: true },
    ],
  },
  waste: {
    table: 'waste', title: 'الفاقد', singular: 'فاقد',
    writeRoles: ['admin', 'phase_supervisor', 'canteen_supervisor'],
    fields: [
      canteenField,
      { key: 'waste_date', label: 'التاريخ', type: 'date' },
      { key: 'product_name', label: 'المنتج' },
      { key: 'qty', label: 'الكمية', type: 'number' },
      { key: 'unit_cost', label: 'تكلفة الوحدة', type: 'number' },
      { key: 'reason', label: 'السبب', type: 'select', options: ['تالف', 'منتهي الصلاحية', 'فرق جرد', 'أخرى'] },
      { key: 'notes', label: 'ملاحظات', type: 'textarea' },
    ],
    columns: [
      canteenCol, { key: 'waste_date', label: 'التاريخ', date: true }, { key: 'product_name', label: 'المنتج' },
      { key: 'qty', label: 'الكمية' }, { key: 'total_value', label: 'القيمة', money: true }, { key: 'reason', label: 'السبب' },
    ],
  },
  salaries: {
    table: 'salaries', title: 'الرواتب', singular: 'راتب',
    writeRoles: ['admin'],
    fields: [
      { key: 'worker_id', label: 'العامل', type: 'ref', ref: 'workers' },
      canteenField,
      { key: 'month', label: 'الشهر', type: 'month' },
      { key: 'base_salary', label: 'الأساسي', type: 'number' },
      { key: 'allowances', label: 'البدلات', type: 'number' },
      { key: 'deductions', label: 'الخصومات', type: 'number' },
      { key: 'status', label: 'الحالة', type: 'select', options: ['قيد المراجعة', 'معتمد', 'تم الصرف'] },
    ],
    columns: [
      { key: 'worker_id', label: 'العامل', ref: 'workers' }, canteenCol, { key: 'month', label: 'الشهر' },
      { key: 'net_salary', label: 'الصافي', money: true }, { key: 'status', label: 'الحالة' },
    ],
    statusKey: 'status',
  },
  external: {
    table: 'external_orders', title: 'طلبات الطلاب الخارجية', singular: 'طلب خارجي',
    writeRoles: ['admin', 'phase_supervisor', 'canteen_supervisor', 'warehouse_manager'],
    fields: [
      { key: 'student_name', label: 'اسم الطالب', required: true },
      { key: 'branch', label: 'القسم', type: 'select', options: BRANCHES },
      phaseField,
      { key: 'class_name', label: 'الصف / الفصل' },
      canteenField,
      { key: 'items', label: 'الأصناف', type: 'items', hint: 'سطر لكل صنف: الاسم,الكمية' },
      { key: 'amount', label: 'المبلغ', type: 'number' },
      { key: 'profit', label: 'الربح', type: 'number' },
      { key: 'order_status', label: 'حالة الطلب', type: 'select', options: ['جديد', 'قيد التجهيز', 'جاهز', 'تم التسليم', 'ملغي'] },
      { key: 'payment_status', label: 'حالة الدفع', type: 'select', options: ['غير مدفوع', 'مدفوع'] },
      { key: 'delivery_status', label: 'حالة التسليم', type: 'select', options: ['لم يسلم', 'تم التسليم'] },
      { key: 'order_date', label: 'التاريخ', type: 'date' },
      { key: 'notes', label: 'ملاحظات', type: 'textarea' },
    ],
    columns: [
      { key: 'student_name', label: 'الطالب' }, { key: 'branch', label: 'القسم' },
      { key: 'phase_id', label: 'المرحلة', ref: 'phases' }, { key: 'amount', label: 'المبلغ', money: true },
      { key: 'profit', label: 'الربح', money: true }, { key: 'order_status', label: 'الطلب' },
      { key: 'payment_status', label: 'الدفع' }, { key: 'delivery_status', label: 'التسليم' },
    ],
    statusKey: 'order_status',
  },
};

interface Refs { phases: Row[]; canteens: Row[]; workers: Row[]; warehouses: Row[] }
const refName = (refs: Refs, ref: string, id: any) => {
  const list = (refs as any)[ref] as Row[] | undefined;
  const row = list?.find((r) => r.id === id);
  return row ? (row.name || row.full_name || '—') : '—';
};

/* ================= صفحة كيان عامة (CRUD) ================= */

function EntityPage({ config, profile, refs, branch, notify }: {
  config: EntityConfig; profile: Profile; refs: Refs; branch: string;
  notify: (msg: string, err?: boolean) => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [showForm, setShowForm] = useState(false);
  // صورة المخزون في «مخزني»: المسحوب للمقاصف + الموجود فيها لكل صنف
  const [stockInfo, setStockInfo] = useState<Record<string, { withdrawn: number; inCanteens: number; breakdown: string }>>({});
  // مسؤول المخازن: لا يدخل إيرادًا (يؤكد الاستلام فقط) ولا ينشئ طلبات لمقاصفه
  const canWrite = config.writeRoles.includes(profile.role)
    && !(profile.role === 'warehouse_manager' && ['daily_revenue', 'supply_requests'].includes(config.table));
  const canDelete = profile.role === 'admin' || (profile.role === 'warehouse_manager' && ['products', 'warehouse_items'].includes(config.table));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await fetchAll(config.table, config.orderBy || 'created_at'));
      if (config.table === 'warehouse_items') {
        const [movements, products] = await Promise.all([
          fetchAll('warehouse_movements').catch(() => []),
          fetchAll('products').catch(() => []),
        ]);
        const info: Record<string, { withdrawn: number; inCanteens: number; breakdown: string }> = {};
        const entry = (id: string) => (info[id] ||= { withdrawn: 0, inCanteens: 0, breakdown: '' });
        movements.filter((m) => m.movement_type === 'صرف' && m.item_id)
          .forEach((m) => { entry(m.item_id).withdrawn += Number(m.qty || 0); });
        const parts: Record<string, string[]> = {};
        products.filter((pr) => pr.warehouse_item_id)
          .forEach((pr) => {
            entry(pr.warehouse_item_id).inCanteens += Number(pr.stock_qty || 0);
            const cname = refs.canteens.find((c) => c.id === pr.canteen_id)?.name || 'مقصف';
            (parts[pr.warehouse_item_id] ||= []).push(`${cname}: ${fmt(pr.stock_qty)}`);
          });
        Object.entries(parts).forEach(([id, list]) => { entry(id).breakdown = list.join('، '); });
        setStockInfo(info);
      }
    } catch (e: any) { notify(e.message || 'تعذر تحميل البيانات', true); }
    setLoading(false);
  }, [config.table, config.orderBy, notify, refs.canteens]);
  useEffect(() => { load(); }, [load]);

  const branchOf = (r: Row): string | null => {
    if (r.branch) return r.branch;
    const w = refs.warehouses.find((x) => x.id === r.warehouse_id);
    if (w?.branch) return w.branch;
    const c = refs.canteens.find((x) => x.id === r.canteen_id);
    return c?.branch ?? null;
  };
  const visible = rows.filter((r) => {
    if (branch !== 'الكل' && branchOf(r) && branchOf(r) !== branch) return false;
    if (!search) return true;
    return JSON.stringify(r).includes(search);
  });

  const save = async (values: Record<string, any>) => {
    try {
      const payload = { ...values };
      for (const f of config.fields) {
        if (f.type === 'items') payload[f.key] = parseItems(String(values[f.key] || ''));
        if (f.type === 'count_items') {
          const items = parseCountItems(String(values[f.key] || ''));
          payload[f.key] = items;
          payload.variance_value = countVariance(items);
          // ربط الفاقد بفرق الجرد: تسجيل فاقد تلقائي عند اعتماد جرد بفرق موجب
          if (payload.status === 'معتمد' && payload.variance_value > 0 && !editing) {
            await insertRow('waste', {
              canteen_id: payload.canteen_id || null, waste_date: payload.count_date || todayISO(),
              product_name: 'فرق جرد يومي', qty: 1, unit_cost: payload.variance_value,
              reason: 'فرق جرد', notes: 'مسجل تلقائياً من اعتماد الجرد اليومي',
            }).catch(() => undefined);
          }
        }
        if (f.type === 'number') payload[f.key] = Number(values[f.key] || 0);
        if (f.type === 'ref') payload[f.key] = values[f.key] || null;
        if (f.type === 'date' || f.type === 'month') payload[f.key] = values[f.key] || null;
      }
      if (config.table === 'warehouse_items' && profile.role === 'warehouse_manager') {
        if (!profile.warehouse_id) throw new Error('حسابك غير مربوط بمخزن بعد؛ اطلب من الأدمن ربطه من الحسابات والصلاحيات');
        payload.warehouse_id = profile.warehouse_id;
      }
      if (config.table === 'supply_requests') {
        const canteen = refs.canteens.find((c) => c.id === payload.canteen_id);
        if (!canteen?.warehouse_id) throw new Error('هذا المقصف غير مربوط بمخزن مورِّد؛ اطلب من الأدمن ربطه');
        payload.warehouse_id = canteen.warehouse_id;
        if (!editing) { payload.requested_by = profile.id; payload.status = 'جديد'; }
        // أصناف منظمة مربوطة بكتالوج مخزن المقصف
        const catalog = await fetchAll('warehouse_items');
        const wanted = (payload.items || []) as { name: string; qty: number }[];
        if (!wanted.length) throw new Error('أضف صنفًا واحدًا على الأقل');
        const lines = wanted.map((i) => {
          const item = catalog.find((w) => w.warehouse_id === canteen.warehouse_id
            && String(w.name).trim() === String(i.name).trim());
          if (!item) throw new Error(`الصنف «${i.name}» غير موجود في كتالوج مخزن هذا المقصف؛ اكتبه بنفس اسمه في المخزن`);
          return { warehouse_item_id: item.id, name: item.name, qty_requested: Number(i.qty || 0) };
        });
        let requestId = editing?.id;
        if (editing) { await updateRow(config.table, editing.id, payload); await supabase!.from('supply_request_items').delete().eq('request_id', editing.id); }
        else {
          const { data, error } = await supabase!.from('supply_requests').insert(payload).select('id').single();
          if (error) throw error;
          requestId = data.id;
        }
        const { error: itemsError } = await supabase!.from('supply_request_items')
          .insert(lines.map((l) => ({ ...l, request_id: requestId })));
        if (itemsError) throw itemsError;
        notify(editing ? 'تم حفظ التعديلات' : 'تم إرسال الطلب لمسؤول المخازن');
        setShowForm(false); setEditing(null); load();
        return;
      }
      if (['daily_revenue', 'expenses', 'waste', 'daily_stock_counts'].includes(config.table) && !editing) payload.created_by = profile.id;
      if (editing) await updateRow(config.table, editing.id, payload);
      else await insertRow(config.table, payload);
      notify(editing ? 'تم حفظ التعديلات' : 'تمت الإضافة بنجاح');
      setShowForm(false); setEditing(null); load();
    } catch (e: any) { notify(e.message || 'تعذر الحفظ', true); }
  };

  const remove = async (r: Row) => {
    if (!confirm('هل أنت متأكد من الحذف؟')) return;
    try { await deleteRow(config.table, r.id); notify('تم الحذف'); load(); }
    catch (e: any) { notify(e.message || 'تعذر الحذف', true); }
  };

  const setStatus = async (r: Row, value: string) => {
    if (!config.statusKey) return;
    try { await updateRow(config.table, r.id, { [config.statusKey]: value }); notify('تم تحديث الحالة'); load(); }
    catch (e: any) { notify(e.message || 'تعذر تحديث الحالة', true); }
  };

  const statusOptions = config.fields.find((f) => f.key === config.statusKey)?.options || [];
  const canSetStatus = canWrite && !(config.table === 'daily_revenue' && profile.role === 'canteen_supervisor')
    && !(config.table === 'supply_requests' && !['admin', 'warehouse_manager'].includes(profile.role));
  const fulfill = async (r: Row) => {
    if (!confirm('تنفيذ الطلب وتسليمه؟ سيُخصم من المخزن ويُضاف لمخزون المقصف.')) return;
    try {
      const { error } = await supabase!.rpc('fulfill_supply_request', { p_request_id: r.id });
      if (error) throw error;
      notify('تم تنفيذ الطلب وتسليمه وتحديث المخزونين'); load();
    } catch (e: any) { notify(e.message || 'تعذر تنفيذ الطلب', true); }
  };
  const confirmReceipt = async (r: Row) => {
    try {
      const { error } = await supabase!.rpc('confirm_revenue_receipt', { p_revenue_id: r.id });
      if (error) throw error;
      notify('تم تأكيد استلام الإيراد'); load();
    } catch (e: any) { notify(e.message || 'تعذر تأكيد الاستلام', true); }
  };
  const lowStock = (r: Row) =>
    (config.table === 'products' && Number(r.stock_qty) <= Number(r.min_stock)) ||
    (config.table === 'warehouse_items' && Number(r.qty) <= 0);
  const stockOf = (r: Row) => stockInfo[r.id] || { withdrawn: 0, inCanteens: 0, breakdown: '' };

  return (
    <div>
      <div className="page-head">
        <h2>{config.title}</h2>
        <div className="head-actions">
          <input className="search" placeholder="بحث…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn ghost" onClick={() => downloadCSV(`${config.table}.csv`, visible)}>تصدير CSV</button>
          {canWrite && <button className="btn primary" onClick={() => { setEditing(null); setShowForm(true); }}>+ إضافة {config.singular}</button>}
        </div>
      </div>
      {config.table === 'warehouse_items' && !loading && visible.length > 0 && (
        <div className="stats-grid">
          <StatCard label="الموجود في المخزن الآن" value={fmt(visible.reduce((a, r) => a + Number(r.qty || 0), 0))} />
          <StatCard label="اتسحب للمقاصف" value={fmt(visible.reduce((a, r) => a + stockOf(r).withdrawn, 0))} />
          <StatCard label="الموجود في المقاصف الآن" value={fmt(visible.reduce((a, r) => a + stockOf(r).inCanteens, 0))} />
          <StatCard label="الإجمالي الموجود الآن (مخزن + مقاصف)" value={fmt(visible.reduce((a, r) => a + Number(r.qty || 0) + stockOf(r).inCanteens, 0))} />
        </div>
      )}
      {loading ? <div className="card empty">جارٍ التحميل…</div> : visible.length === 0 ? (
        <div className="card empty">لا توجد بيانات بعد في {config.title}.{canWrite ? ` اضغط «إضافة ${config.singular}» للبدء.` : ''}</div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead><tr>{config.columns.map((c) => <th key={c.key}>{c.label}</th>)}<th></th></tr></thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className={lowStock(r) ? 'row-warn' : ''}>
                  {config.columns.map((c) => (
                    <td key={c.key}>
                      {c.key === config.statusKey && canSetStatus ? (
                        <select className="status-select" value={r[c.key] || ''} onChange={(e) => setStatus(r, e.target.value)}>
                          {statusOptions.map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : c.key === '__withdrawn' ? <span className="stock-num">{fmt(stockOf(r).withdrawn)}</span>
                      : c.key === '__in_canteens' ? (
                        <span><span className="stock-num">{fmt(stockOf(r).inCanteens)}</span>
                        {stockOf(r).breakdown && <small className="stock-break">{stockOf(r).breakdown}</small>}</span>
                      ) : c.key === '__total_stock' ? <span className="stock-num">{fmt(Number(r.qty || 0) + stockOf(r).inCanteens)}</span>
                      : c.key === 'qty' && config.table === 'warehouse_items' ? <span className="stock-num">{fmt(r.qty)}</span>
                      : c.key === 'items' && Array.isArray(r.items)
                        ? r.items.map((i: any) => `${i.name} × ${fmt(i.qty)}`).join('، ')
                      : c.ref ? refName(refs, c.ref, r[c.key])
                        : c.money ? money(r[c.key])
                        : c.date ? String(r[c.key] || '—').slice(0, 10)
                        : String(r[c.key] ?? '—')}
                      {config.table === 'warehouse_items' && c.key === 'name' && lowStock(r) ? <span className="badge danger">نفد من المخزن</span> : null}
                    </td>
                  ))}
                  <td className="row-actions">
                    {config.table === 'supply_requests' && ['admin', 'warehouse_manager'].includes(profile.role)
                      && !['تم التسليم', 'مرفوض'].includes(r.status) && (
                      <>
                        <button className="btn small primary" onClick={() => fulfill(r)}>تنفيذ وتسليم</button>
                        <button className="btn small danger-ghost" onClick={() => setStatus(r, 'مرفوض')}>رفض</button>
                      </>
                    )}
                    {config.table === 'daily_revenue' && ['admin', 'warehouse_manager'].includes(profile.role)
                      && !r.received_at && (
                      <button className="btn small primary" onClick={() => confirmReceipt(r)}>تأكيد الاستلام</button>
                    )}
                    {canWrite && <button className="btn small ghost" onClick={() => { setEditing(r); setShowForm(true); }}>تعديل</button>}
                    {canDelete && <button className="btn small danger-ghost" onClick={() => remove(r)}>حذف</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showForm && (
        <EntityForm config={config} refs={refs} initial={editing} profile={profile}
          onClose={() => { setShowForm(false); setEditing(null); }} onSave={save} />
      )}
    </div>
  );
}

function EntityForm({ config, refs, initial, profile, onClose, onSave }: {
  config: EntityConfig; refs: Refs; initial: Row | null; profile: Profile;
  onClose: () => void; onSave: (v: Record<string, any>) => void;
}) {
  // مسؤول المخازن لا يختار المخزن: صنفه يروح مخزنه تلقائيًا
  const fields = config.fields.filter((f) =>
    !(config.table === 'warehouse_items' && profile.role === 'warehouse_manager' && f.key === 'warehouse_id'));
  const [values, setValues] = useState<Record<string, any>>(() => {
    const v: Record<string, any> = {};
    for (const f of config.fields) {
      if (initial) v[f.key] = (f.type === 'items' || f.type === 'count_items')
        ? (f.type === 'items' ? itemsToText(initial[f.key])
          : Array.isArray(initial[f.key]) ? initial[f.key].map((i: any) => `${i.product},${i.expected},${i.actual},${i.unit_cost}`).join('\n') : '')
        : initial[f.key] ?? '';
      else if (f.type === 'date') v[f.key] = todayISO();
      else if (f.type === 'month') v[f.key] = monthISO();
      else if (f.type === 'select') v[f.key] = f.options?.[0] || '';
      else if (f.type === 'checkbox') v[f.key] = true;
      else v[f.key] = '';
    }
    return v;
  });
  const set = (k: string, val: any) => setValues((s) => ({ ...s, [k]: val }));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{initial ? `تعديل ${config.singular}` : `إضافة ${config.singular}`}</h3>
        <form onSubmit={(e) => { e.preventDefault(); onSave(values); }}>
          <div className="form-grid">
            {fields.map((f) => (
              <label key={f.key} className={f.type === 'textarea' || f.type === 'items' || f.type === 'count_items' ? 'full' : ''}>
                <span>{f.label}{f.required ? ' *' : ''}</span>
                {f.type === 'select' ? (
                  <select value={values[f.key]} onChange={(e) => set(f.key, e.target.value)}>
                    {values[f.key] && !f.options?.includes(values[f.key]) && <option value={values[f.key]}>{values[f.key]}</option>}
                    {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : f.type === 'ref' ? (
                  <select value={values[f.key] || ''} onChange={(e) => set(f.key, e.target.value)}>
                    <option value="">— اختر —</option>
                    {(refs[f.ref!] || []).map((r) => <option key={r.id} value={r.id}>{r.name || r.full_name}{r.branch ? ` (${r.branch})` : ''}</option>)}
                  </select>
                ) : f.type === 'textarea' || f.type === 'items' || f.type === 'count_items' ? (
                  <textarea rows={4} value={values[f.key]} onChange={(e) => set(f.key, e.target.value)} placeholder={f.hint || ''} />
                ) : f.type === 'checkbox' ? (
                  <input type="checkbox" checked={Boolean(values[f.key])} onChange={(e) => set(f.key, e.target.checked)} />
                ) : (
                  <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'month' ? 'month' : 'text'}
                    step="any" required={f.required} value={values[f.key]}
                    onChange={(e) => set(f.key, e.target.value)} />
                )}
                {f.hint && <small>{f.hint}</small>}
              </label>
            ))}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>إلغاء</button>
            <button type="submit" className="btn primary">حفظ</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ================= لوحة المعلومات ================= */

interface DashData {
  revenue: Row[]; expenses: Row[]; waste: Row[]; salaries: Row[]; supply: Row[];
  warehouse: Row[]; products: Row[]; external: Row[]; activity: Row[];
}
const sum = (rows: Record<string, any>[], key: string) => rows.reduce((s, r) => s + Number(r[key] || 0), 0);

function useDashData(notify: (m: string, e?: boolean) => void) {
  const [data, setData] = useState<DashData | null>(null);
  useEffect(() => {
    (async () => {
      try {
        const [revenue, expenses, waste, salaries, supply, warehouse, products, external, activity] =
          await Promise.all([
            fetchAll('daily_revenue'), fetchAll('expenses'), fetchAll('waste'), fetchAll('salaries'),
            fetchAll('supply_requests'), fetchAll('warehouse_items'), fetchAll('products'),
            fetchAll('external_orders'), fetchAll('activity_log').catch(() => []),
          ]);
        setData({ revenue, expenses, waste, salaries, supply, warehouse, products, external, activity });
      } catch (e: any) { notify(e.message || 'تعذر تحميل مؤشرات اللوحة', true); setData({ revenue: [], expenses: [], waste: [], salaries: [], supply: [], warehouse: [], products: [], external: [], activity: [] }); }
    })();
  }, [notify]);
  return data;
}

function StatCard({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return <div className={`card stat ${tone || ''}`}><span>{label}</span><strong>{value}</strong>{sub && <small>{sub}</small>}</div>;
}

function Dashboard({ refs, branch, go, notify }: { refs: Refs; branch: string; go: (s: SectionId) => void; notify: (m: string, e?: boolean) => void }) {
  const data = useDashData(notify);
  const canteens = refs.canteens.filter((c) => branch === 'الكل' || c.branch === branch);
  const canteenIds = new Set(canteens.map((c) => c.id));
  const inBranch = (rows: Row[]) => branch === 'الكل' ? rows : rows.filter((r) => !r.canteen_id || canteenIds.has(r.canteen_id));
  if (!data) return <div className="card empty">جارٍ تحميل لوحة المعلومات…</div>;
  const today = todayISO(), month = monthISO();
  const revenue = inBranch(data.revenue), expenses = inBranch(data.expenses), waste = inBranch(data.waste);
  const todayRevenue = sum(revenue.filter((r) => String(r.revenue_date).slice(0, 10) === today), 'amount');
  const monthRevenue = sum(revenue.filter((r) => String(r.revenue_date).startsWith(month)), 'amount');
  const monthExpenses = sum(expenses.filter((r) => String(r.expense_date).startsWith(month)), 'amount');
  const monthWaste = sum(waste.filter((r) => String(r.waste_date).startsWith(month)), 'total_value');
  const monthSalaries = sum(inBranch(data.salaries).filter((r) => r.month === month), 'net_salary');
  const monthNet = monthRevenue - monthExpenses - monthWaste - monthSalaries;
  const pendingSupply = inBranch(data.supply).filter((r) => ['جديد', 'قيد المراجعة', 'قيد التجهيز'].includes(r.status)).length;
  const target = sum(canteens, 'annual_target');
  const yearRevenue = sum(revenue.filter((r) => String(r.revenue_date).startsWith(today.slice(0, 4))), 'amount');
  const targetPct = target > 0 ? Math.min(100, Math.round((yearRevenue / target) * 100)) : 0;
  const submittedToday = new Set(revenue.filter((r) => String(r.revenue_date).slice(0, 10) === today).map((r) => r.canteen_id));
  const lowWarehouse = data.warehouse.filter((r) => Number(r.qty) <= 0);
  const extMonth = inBranch(data.external).filter((r) => String(r.order_date).startsWith(month));
  const phases = refs.phases.filter((p) => branch === 'الكل' || p.branch === branch);

  return (
    <div>
      <div className="page-head"><h2>الرئيسية</h2>
        <div className="head-actions">
          <button className="btn primary" onClick={() => go('revenue')}>+ تسجيل إيراد</button>
          <button className="btn ghost" onClick={() => go('supply')}>طلب بضاعة</button>
          <button className="btn ghost" onClick={() => go('stock_counts')}>جرد اليوم</button>
          <button className="btn ghost" onClick={() => go('external')}>طلب طالب خارجي</button>
        </div>
      </div>
      <div className="stats-grid">
        <StatCard label="إيراد اليوم" value={money(todayRevenue)} tone="emerald" />
        <StatCard label="صافي ربح الشهر" value={money(monthNet)} sub={`إيراد ${money(monthRevenue)}`} tone={monthNet >= 0 ? 'emerald' : 'danger'} />
        <StatCard label="طلبات بضاعة واردة" value={fmt(pendingSupply)} tone="gold" />
        <StatCard label="طلبات الطلاب الخارجية (الشهر)" value={fmt(extMonth.length)} sub={`ربحها ${money(sum(extMonth, 'profit'))}`} />
        <StatCard label="أصناف نفدت من المخزن" value={fmt(lowWarehouse.length)} sub={lowWarehouse.slice(0, 3).map((r) => r.name).join('، ') || 'لا يوجد نفاد'} tone={lowWarehouse.length ? 'danger' : ''} />
        <StatCard label="مقاصف سلّمت إيراد اليوم" value={`${submittedToday.size} / ${canteens.length}`} />
      </div>

      <div className="card">
        <div className="card-head"><h3>تقدم الهدف السنوي</h3><span>{money(yearRevenue)} من {money(target)} ({targetPct}٪)</span></div>
        <div className="progress"><div style={{ width: `${targetPct}%` }} /></div>
      </div>

      <div className="card">
        <div className="card-head"><h3>حالة المقاصف اليوم</h3></div>
        {canteens.length === 0 ? <p className="muted">لا توجد مقاصف بعد. أضف المراحل ثم المقاصف للبدء.</p> : (
          <div className="chips">
            {canteens.map((c) => (
              <span key={c.id} className={`chip ${submittedToday.has(c.id) ? 'ok' : 'pending'}`}>
                {c.name} — {submittedToday.has(c.id) ? 'سلّم الإيراد ✓' : 'لم يسلّم بعد'}
              </span>
            ))}
          </div>
        )}
      </div>

      {phases.map((p) => {
        const pcs = canteens.filter((c) => c.phase_id === p.id);
        if (!pcs.length) return null;
        return (
          <div className="card" key={p.id}>
            <div className="card-head"><h3>{p.name} — {p.branch}</h3></div>
            <div className="table-wrap"><table>
              <thead><tr><th>المقصف</th><th>إيراد الشهر</th><th>مصروفات الشهر</th><th>صافي الشهر</th><th>الحالة</th></tr></thead>
              <tbody>
                {pcs.map((c) => {
                  const rev = sum(revenue.filter((r) => r.canteen_id === c.id && String(r.revenue_date).startsWith(month)), 'amount');
                  const exp = sum(expenses.filter((r) => r.canteen_id === c.id && String(r.expense_date).startsWith(month)), 'amount')
                    + sum(waste.filter((r) => r.canteen_id === c.id && String(r.waste_date).startsWith(month)), 'total_value');
                  return <tr key={c.id}><td>{c.name}</td><td>{money(rev)}</td><td>{money(exp)}</td><td>{money(rev - exp)}</td><td>{c.status}</td></tr>;
                })}
              </tbody>
            </table></div>
          </div>
        );
      })}

      <div className="card">
        <div className="card-head"><h3>أحدث الحركات</h3></div>
        {data.activity.length === 0 ? <p className="muted">لا توجد حركات مسجلة بعد.</p> : (
          <ul className="activity-list">
            {data.activity.slice(0, 8).map((a) => (
              <li key={a.id}><span>{a.actor_email || 'النظام'} — {a.action} في {a.entity}</span>
                <small>{String(a.created_at).slice(0, 16).replace('T', ' ')}</small></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ================= التقارير ولوحة المدير العام ================= */

function Reports({ refs, branch, notify, gmOnly }: { refs: Refs; branch: string; notify: (m: string, e?: boolean) => void; gmOnly?: boolean }) {
  const data = useDashData(notify);
  const [from, setFrom] = useState(`${monthISO()}-01`);
  const [to, setTo] = useState(todayISO());
  const [phaseId, setPhaseId] = useState('');
  const [canteenId, setCanteenId] = useState('');
  if (!data) return <div className="card empty">جارٍ التحميل…</div>;
  const canteens = refs.canteens.filter((c) =>
    (branch === 'الكل' || c.branch === branch) && (!phaseId || c.phase_id === phaseId) && (!canteenId || c.id === canteenId));
  const ids = new Set(canteens.map((c) => c.id));
  const inRange = (rows: Row[], key: string, f: string, t: string) =>
    rows.filter((r) => (!r.canteen_id || ids.has(r.canteen_id)) && String(r[key]).slice(0, 10) >= f && String(r[key]).slice(0, 10) <= t);
  const totals = (f: string, t: string) => {
    const rev = sum(inRange(data.revenue, 'revenue_date', f, t), 'amount');
    const exp = sum(inRange(data.expenses, 'expense_date', f, t), 'amount');
    const wst = sum(inRange(data.waste, 'waste_date', f, t), 'total_value');
    const sal = sum(data.salaries.filter((r) => (!r.canteen_id || ids.has(r.canteen_id)) && r.month >= f.slice(0, 7) && r.month <= t.slice(0, 7)), 'net_salary');
    const ext = inRange(data.external, 'order_date', f, t);
    return { rev, exp, wst, sal, net: rev - exp - wst - sal, extCount: ext.length, extProfit: sum(ext, 'profit') };
  };
  const cur = totals(from, to);
  const days = Math.max(1, (new Date(to).getTime() - new Date(from).getTime()) / 86400000 + 1);
  const prevTo = new Date(new Date(from).getTime() - 86400000).toISOString().slice(0, 10);
  const prevFrom = new Date(new Date(prevTo).getTime() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const prev = totals(prevFrom, prevTo);
  const delta = (a: number, b: number) => b === 0 ? '—' : `${a >= b ? '▲' : '▼'} ${fmt(Math.abs(((a - b) / Math.abs(b)) * 100))}٪ عن الفترة السابقة`;
  const perCanteen = canteens.map((c) => ({
    name: c.name, branch: c.branch,
    rev: sum(data.revenue.filter((r) => r.canteen_id === c.id && String(r.revenue_date).slice(0, 10) >= from && String(r.revenue_date).slice(0, 10) <= to), 'amount'),
  })).sort((a, b) => b.rev - a.rev);
  const maxRev = Math.max(1, ...perCanteen.map((c) => c.rev));

  return (
    <div>
      <div className="page-head"><h2>{gmOnly ? 'لوحة المدير العام' : 'التقارير'}</h2>
        <div className="head-actions no-print">
          <button className="btn ghost" onClick={() => downloadCSV('report.csv', perCanteen.map((c) => ({ المقصف: c.name, القسم: c.branch, الإيراد: c.rev })))}>تصدير CSV</button>
          <button className="btn ghost" onClick={() => window.print()}>طباعة</button>
        </div>
      </div>
      <div className="card filters no-print">
        <label>من<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>إلى<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label>المرحلة<select value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
          <option value="">كل المراحل</option>
          {refs.phases.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.branch})</option>)}
        </select></label>
        <label>المقصف<select value={canteenId} onChange={(e) => setCanteenId(e.target.value)}>
          <option value="">كل المقاصف</option>
          {refs.canteens.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
      </div>
      <div className="stats-grid">
        <StatCard label="الإيرادات" value={money(cur.rev)} sub={delta(cur.rev, prev.rev)} tone="emerald" />
        <StatCard label="المصروفات" value={money(cur.exp)} sub={delta(cur.exp, prev.exp)} />
        <StatCard label="الفاقد" value={money(cur.wst)} sub={delta(cur.wst, prev.wst)} tone="danger" />
        <StatCard label="الرواتب" value={money(cur.sal)} sub={delta(cur.sal, prev.sal)} />
        <StatCard label="صافي الربح" value={money(cur.net)} sub={delta(cur.net, prev.net)} tone={cur.net >= 0 ? 'emerald' : 'danger'} />
        <StatCard label="طلبات خارجية" value={fmt(cur.extCount)} sub={`ربحها ${money(cur.extProfit)}`} tone="gold" />
      </div>
      <div className="card">
        <div className="card-head"><h3>إيراد كل مقصف في الفترة</h3></div>
        {perCanteen.length === 0 ? <p className="muted">لا توجد مقاصف مطابقة للفلاتر.</p> : perCanteen.map((c) => (
          <div className="bar-row" key={c.name}>
            <span>{c.name} ({c.branch})</span>
            <div className="progress grow"><div style={{ width: `${(c.rev / maxRev) * 100}%` }} /></div>
            <strong>{money(c.rev)}</strong>
          </div>
        ))}
      </div>
      {gmOnly && (
        <div className="card">
          <div className="card-head"><h3>مقارنة القسمين</h3></div>
          <div className="table-wrap"><table>
            <thead><tr><th>القسم</th><th>عدد المقاصف</th><th>إيراد الفترة</th></tr></thead>
            <tbody>
              {BRANCHES.map((b) => (
                <tr key={b}><td>{b}</td>
                  <td>{fmt(refs.canteens.filter((c) => c.branch === b).length)}</td>
                  <td>{money(sum(perCanteen.filter((c) => c.branch === b), 'rev'))}</td></tr>
              ))}
            </tbody>
          </table></div>
          <p className="muted">لوحة المدير العام للاطلاع والتقارير فقط — لا يمكن تعديل البيانات منها.</p>
        </div>
      )}
    </div>
  );
}

/* ================= الحسابات والصلاحيات + سجل العمليات + حركات المخزن ================= */

function Accounts({ refs, notify }: { refs: Refs; notify: (m: string, e?: boolean) => void }) {
  const [profiles, setProfiles] = useState<Row[]>([]);
  const load = useCallback(async () => {
    try { setProfiles(await fetchAll('profiles')); } catch (e: any) { notify(e.message, true); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);
  const patch = async (id: string, values: Record<string, any>) => {
    try { await updateRow('profiles', id, values); notify('تم تحديث الحساب'); load(); }
    catch (e: any) { notify(e.message || 'تعذر التحديث', true); }
  };
  return (
    <div>
      <div className="page-head"><h2>الحسابات والصلاحيات</h2></div>
      <p className="muted">الحسابات الجديدة تظهر بحالة «قيد الانتظار». فعّل الحساب وحدد دوره ونطاقه (مرحلة أو مقصف أو مخزن لمسؤول المخازن) ليتمكن من الدخول.</p>
      {profiles.length === 0 ? <div className="card empty">لا توجد حسابات بعد.</div> : (
        <div className="card table-wrap"><table>
          <thead><tr><th>المستخدم</th><th>الدور</th><th>القسم</th><th>المرحلة</th><th>المقصف</th><th>المخزن</th><th>الحالة</th><th>آخر دخول</th></tr></thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id}>
                <td>{p.full_name || '—'}<br /><small>{p.email}</small></td>
                <td><select value={p.role} onChange={(e) => patch(p.id, { role: e.target.value })}>
                  {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select></td>
                <td><select value={p.branch || ''} onChange={(e) => patch(p.id, { branch: e.target.value || null })}>
                  <option value="">الكل</option>{BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
                </select></td>
                <td><select value={p.phase_id || ''} onChange={(e) => patch(p.id, { phase_id: e.target.value || null })}>
                  <option value="">—</option>
                  {refs.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.name} ({ph.branch})</option>)}
                </select></td>
                <td><select value={p.canteen_id || ''} onChange={(e) => patch(p.id, { canteen_id: e.target.value || null })}>
                  <option value="">—</option>
                  {refs.canteens.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></td>
                <td><select value={p.warehouse_id || ''} onChange={(e) => patch(p.id, { warehouse_id: e.target.value || null })}>
                  <option value="">—</option>
                  {refs.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select></td>
                <td><select value={p.status} onChange={(e) => patch(p.id, { status: e.target.value })}>
                  <option value="pending">قيد الانتظار</option>
                  <option value="active">مفعّل</option>
                  <option value="disabled">موقوف</option>
                </select></td>
                <td>{p.last_login_at ? String(p.last_login_at).slice(0, 16).replace('T', ' ') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

function ActivityLog({ notify }: { notify: (m: string, e?: boolean) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { fetchAll('activity_log').then(setRows).catch((e) => notify(e.message, true)); }, [notify]);
  return (
    <div>
      <div className="page-head"><h2>سجل العمليات</h2>
        <button className="btn ghost" onClick={() => downloadCSV('activity.csv', rows.map((r) => ({ المستخدم: r.actor_email, العملية: r.action, الجدول: r.entity, الوقت: r.created_at })))}>تصدير CSV</button>
      </div>
      {rows.length === 0 ? <div className="card empty">لا توجد عمليات مسجلة بعد.</div> : (
        <div className="card table-wrap"><table>
          <thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>الجدول</th></tr></thead>
          <tbody>{rows.slice(0, 200).map((r) => (
            <tr key={r.id}><td>{String(r.created_at).slice(0, 16).replace('T', ' ')}</td>
              <td>{r.actor_email || 'النظام'}</td><td>{r.action}</td><td>{r.entity}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

function WarehouseMovements({ refs, profile, notify }: { refs: Refs; profile: Profile; notify: (m: string, e?: boolean) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [items, setItems] = useState<Row[]>([]);
  const [form, setForm] = useState({ item_id: '', canteen_id: '', movement_type: 'صرف', qty: '', notes: '' });
  const canWrite = ['admin', 'warehouse_manager'].includes(profile.role);
  const load = useCallback(async () => {
    try {
      setRows(await fetchAll('warehouse_movements'));
      setItems(await fetchAll('warehouse_items'));
    } catch (e: any) { notify(e.message, true); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const qty = Number(form.qty || 0);
      const movementItem = items.find((i) => i.id === form.item_id);
      await insertRow('warehouse_movements', {
        item_id: form.item_id || null, warehouse_id: movementItem?.warehouse_id || profile.warehouse_id || null,
        canteen_id: form.canteen_id || null,
        movement_type: form.movement_type, qty, notes: form.notes || null, created_by: profile.id,
      });
      const item = items.find((i) => i.id === form.item_id);
      if (item) {
        const delta = form.movement_type === 'إدخال' ? qty : form.movement_type === 'صرف' ? -qty : 0;
        if (delta !== 0) await updateRow('warehouse_items', item.id, { qty: Number(item.qty) + delta });
      }
      notify('تم تسجيل الحركة وتحديث المخزون');
      setForm({ item_id: '', canteen_id: '', movement_type: 'صرف', qty: '', notes: '' });
      load();
    } catch (err: any) { notify(err.message || 'تعذر تسجيل الحركة', true); }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>حركات المخزن</h3></div>
      {canWrite && (
        <form className="filters" onSubmit={submit}>
          <label>الصنف<select required value={form.item_id} onChange={(e) => setForm({ ...form, item_id: e.target.value })}>
            <option value="">— اختر —</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name} (المتوفر {fmt(i.qty)})</option>)}
          </select></label>
          <label>النوع<select value={form.movement_type} onChange={(e) => setForm({ ...form, movement_type: e.target.value })}>
            <option>إدخال</option><option>صرف</option><option>تسوية</option>
          </select></label>
          <label>المقصف المستلم<select value={form.canteen_id} onChange={(e) => setForm({ ...form, canteen_id: e.target.value })}>
            <option value="">—</option>
            {refs.canteens.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
          <label>الكمية<input type="number" step="any" required value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></label>
          <label>ملاحظات<input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          <button className="btn primary" type="submit">تسجيل حركة</button>
        </form>
      )}
      {rows.length === 0 ? <p className="muted">لا توجد حركات مخزن بعد.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>التاريخ</th><th>الصنف</th><th>النوع</th><th>الكمية</th><th>المقصف</th><th>ملاحظات</th></tr></thead>
          <tbody>{rows.slice(0, 50).map((r) => (
            <tr key={r.id}><td>{String(r.created_at).slice(0, 10)}</td>
              <td>{items.find((i) => i.id === r.item_id)?.name || '—'}</td>
              <td>{r.movement_type}</td><td>{fmt(r.qty)}</td>
              <td>{refName(refs, 'canteens', r.canteen_id)}</td><td>{r.notes || '—'}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

/* ================= تسجيل الدخول والهيكل العام ================= */

function SetupScreen() {
  return (
    <div className="auth-wrap"><div className="card auth-card">
      <div className="logo"><img src="/alandalus-logo.png" alt="الأندلس ALANDALUS" />مقاصف الأندلس</div>
      <h2>إعداد المنصة</h2>
      <p>لم يتم ربط المنصة بقاعدة البيانات بعد. لإكمال الإعداد:</p>
      <ol className="setup-steps">
        <li>أنشئ مشروعاً في Supabase وشغّل ملف <code>supabase/schema.sql</code> في SQL Editor.</li>
        <li>انسخ <code>.env.example</code> إلى <code>.env</code> وضع <code>VITE_SUPABASE_URL</code> و<code>VITE_SUPABASE_ANON_KEY</code> من إعدادات المشروع (API).</li>
        <li>أعد تشغيل المنصة، أنشئ حسابك، ثم فعّل نفسك كأدمن بسطر SQL الموجود في نهاية schema.sql.</li>
      </ol>
      <p className="muted">التفاصيل الكاملة في ملف README.</p>
    </div></div>
  );
}

function Login({ notify }: { notify: (m: string, e?: boolean) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!supabase) return; setBusy(true);
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signUp({
          email, password, options: { data: { full_name: name } },
        });
        if (error) throw error;
        notify('تم إنشاء الحساب. بانتظار تفعيل الأدمن وتحديد صلاحياتك.');
      }
    } catch (err: any) { notify(err.message || 'تعذر تسجيل الدخول', true); }
    setBusy(false);
  };
  return (
    <div className="auth-wrap"><div className="card auth-card">
      <div className="logo"><img src="/alandalus-logo.png" alt="الأندلس ALANDALUS" />مقاصف الأندلس</div>
      <h2>{mode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب'}</h2>
      <form onSubmit={submit} className="auth-form">
        {mode === 'signup' && <label>الاسم الكامل<input value={name} onChange={(e) => setName(e.target.value)} required /></label>}
        <label>البريد الإلكتروني<input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>كلمة المرور<input type="password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <button className="btn primary big" disabled={busy}>{busy ? 'جارٍ…' : mode === 'login' ? 'دخول' : 'إنشاء الحساب'}</button>
      </form>
      <button className="link-btn" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
        {mode === 'login' ? 'ليس لديك حساب؟ أنشئ حساباً' : 'لديك حساب؟ سجّل الدخول'}
      </button>
    </div></div>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [section, setSection] = useState<SectionId>('home');
  const [branch, setBranch] = useState('الكل');
  const [refs, setRefs] = useState<Refs>({ phases: [], canteens: [], workers: [], warehouses: [] });
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [showAlerts, setShowAlerts] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [alerts, setAlerts] = useState<string[]>([]);

  const notify = useCallback((msg: string, err?: boolean) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => {
    if (!supabase) { setAuthLoading(false); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthLoading(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !session) { setProfile(null); return; }
    (async () => {
      const { data } = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
      if (data) {
        setProfile(data as Profile);
        supabase.from('profiles').update({ last_login_at: new Date().toISOString() }).eq('id', session.user.id).then(() => undefined);
      }
    })();
  }, [session]);

  const loadRefs = useCallback(async () => {
    try {
      const [phases, canteens, workers, warehouses] = await Promise.all([
        fetchAll('phases', 'sort_order'), fetchAll('canteens'), fetchAll('workers').catch(() => []),
        fetchAll('warehouses').catch(() => []),
      ]);
      setRefs({ phases, canteens, workers, warehouses });
    } catch { /* تظهر رسائل الأقسام عند التحميل */ }
  }, []);
  useEffect(() => { if (profile?.status === 'active') loadRefs(); }, [profile, section, loadRefs]);

  useEffect(() => {
    if (profile?.status !== 'active') return;
    (async () => {
      const list: string[] = [];
      try {
        const [products, warehouse, supply] = await Promise.all([
          fetchAll('products'), fetchAll('warehouse_items').catch(() => []), fetchAll('supply_requests'),
        ]);
        products.filter((p) => Number(p.stock_qty) <= Number(p.min_stock))
          .forEach((p) => list.push(`مخزون منخفض: ${p.name} (${fmt(p.stock_qty)})`));
        warehouse.filter((w) => Number(w.qty) <= 0)
          .forEach((w) => list.push(`نفد من المخزن: ${w.name}`));
        const pending = supply.filter((s) => ['جديد', 'قيد المراجعة', 'قيد التجهيز'].includes(s.status)).length;
        if (pending) list.push(`${fmt(pending)} طلب بضاعة قيد المراجعة`);
      } catch { /* تجاهل */ }
      setAlerts(list);
    })();
  }, [profile, section]);

  const allowed = useMemo(
    () => (profile ? SECTIONS.filter((s) => s.roles.includes(profile.role)) : []),
    [profile],
  );
  useEffect(() => {
    if (profile && !allowed.some((s) => s.id === section)) setSection('home');
  }, [allowed, section, profile]);

  if (!isSupabaseConfigured) return <><SetupScreen />{toast && <div className="toast">{toast.msg}</div>}</>;
  if (authLoading) return <div className="auth-wrap"><div className="card auth-card">جارٍ التحميل…</div></div>;
  if (!session) return <><Login notify={notify} />{toast && <div className={`toast ${toast.err ? 'err' : ''}`}>{toast.msg}</div>}</>;
  if (!profile) return <div className="auth-wrap"><div className="card auth-card">جارٍ تحميل ملفك الشخصي…</div></div>;
  if (profile.status !== 'active') {
    return (
      <div className="auth-wrap"><div className="card auth-card">
        <div className="logo"><img src="/alandalus-logo.png" alt="الأندلس ALANDALUS" />مقاصف الأندلس</div>
        <h2>{profile.status === 'pending' ? 'الحساب قيد الانتظار' : 'الحساب موقوف'}</h2>
        <p>{profile.status === 'pending'
          ? 'تم إنشاء حسابك بنجاح. بانتظار تفعيل الأدمن وتحديد دورك ونطاق صلاحياتك.'
          : 'تم إيقاف هذا الحساب. تواصل مع إدارة المنصة.'}</p>
        <button className="btn ghost" onClick={() => supabase?.auth.signOut()}>تسجيل الخروج</button>
      </div></div>
    );
  }

  const visibleGroups = GROUPS.filter((g) => g.sections.some((id) => allowed.some((s) => s.id === id)));
  const activeGroup = visibleGroups.find((g) => g.sections.includes(section));
  const entityConfig = ENTITIES[section];
  return (
    <div className="layout">
      <header className="topbar">
        <div className="brand"><span className="brand-mark"><img src="/alandalus-logo.png" alt="الأندلس" /></span><div>
          <strong>مقاصف الأندلس</strong><small>مدارس الأندلس الأهلية، فرع أبها</small>
        </div></div>
        <div className="branch-filter" role="tablist" aria-label="تصفية القسم">
          {['الكل', ...BRANCHES].map((b) => (
            <button key={b} className={branch === b ? 'active' : ''} onClick={() => setBranch(b)}>{b}</button>
          ))}
        </div>
        <div className="top-actions">
          <div className="pop-wrap">
            <button className="icon-btn" aria-label="التنبيهات" onClick={() => { setShowAlerts(!showAlerts); setShowMenu(false); }}>
              🔔{alerts.length > 0 && <span className="dot">{alerts.length}</span>}
            </button>
            {showAlerts && (
              <div className="popover">
                <strong>التنبيهات</strong>
                {alerts.length === 0 ? <p className="muted">لا توجد تنبيهات.</p>
                  : alerts.map((a, i) => <p key={i} className="alert-item">⚠ {a}</p>)}
              </div>
            )}
          </div>
          <div className="pop-wrap">
            <button className="account-btn" onClick={() => { setShowMenu(!showMenu); setShowAlerts(false); }}>
              {profile.full_name || profile.email} · {ROLE_LABELS[profile.role]} ▾
            </button>
            {showMenu && (
              <div className="popover">
                <p><strong>{profile.full_name || '—'}</strong><br /><small dir="ltr">{profile.email}</small><br />
                  <small>الدور: {ROLE_LABELS[profile.role]}</small></p>
                <button className="btn danger-ghost" onClick={() => supabase?.auth.signOut()}>تسجيل الخروج</button>
              </div>
            )}
          </div>
        </div>
      </header>

      <nav className="group-tabs" aria-label="أقسام المنصة">
        {visibleGroups.map((g) => (
          <button key={g.id} className={activeGroup?.id === g.id ? 'active' : ''}
            onClick={() => { const first = g.sections.find((id) => allowed.some((s) => s.id === id)); if (first) setSection(first); }}>
            <span className="nav-icon">{g.icon}</span>{g.label}
          </button>
        ))}
      </nav>

      <main className="content">
        {activeGroup && activeGroup.sections.filter((id) => allowed.some((s) => s.id === id)).length > 1 && (
          <nav className="sub-tabs" aria-label={activeGroup.label}>
            {activeGroup.sections
              .map((id) => allowed.find((s) => s.id === id))
              .filter((s): s is Section => Boolean(s))
              .map((s) => (
                <button key={s.id} className={section === s.id ? 'active' : ''} onClick={() => setSection(s.id)}>
                  <span className="nav-icon">{s.icon}</span>{s.label}
                </button>
              ))}
          </nav>
        )}
        {section === 'home' && <Dashboard refs={refs} branch={branch} go={setSection} notify={notify} />}
        {section === 'reports' && <Reports refs={refs} branch={branch} notify={notify} />}
        {section === 'gm' && <Reports refs={refs} branch={branch} notify={notify} gmOnly />}
        {section === 'accounts' && <Accounts refs={refs} notify={notify} />}
        {section === 'activity' && <ActivityLog notify={notify} />}
        {entityConfig && (
          <>
            <EntityPage key={section} config={entityConfig} profile={profile} refs={refs} branch={branch} notify={notify} />
            {section === 'warehouse' && <WarehouseMovements refs={refs} profile={profile} notify={notify} />}
          </>
        )}
      </main>

      <nav className="bottom-nav" aria-label="تنقل سريع">
        {visibleGroups.map((g) => (
          <button key={g.id} className={activeGroup?.id === g.id ? 'active' : ''}
            onClick={() => { const first = g.sections.find((id) => allowed.some((s) => s.id === id)); if (first) setSection(first); }}>
            <span>{g.icon}</span><small>{g.label}</small>
          </button>
        ))}
      </nav>
      {toast && <div className={`toast ${toast.err ? 'err' : ''}`}>{toast.msg}</div>}
    </div>
  );
}
