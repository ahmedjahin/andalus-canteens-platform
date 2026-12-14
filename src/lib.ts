import { supabase } from './supabaseClient';
import type { Row } from './types';

export const fmt = (n: number | string | null | undefined) =>
  new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(Number(n || 0));
export const money = (n: number | string | null | undefined) => `${fmt(n)} ر.س`;
export const todayISO = () => new Date().toISOString().slice(0, 10);
export const monthISO = () => new Date().toISOString().slice(0, 7);

export async function fetchAll(table: string, order = 'created_at'): Promise<Row[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from(table).select('*').order(order, { ascending: false }).limit(2000);
  if (error) throw error;
  return (data || []) as Row[];
}

export async function insertRow(table: string, values: Record<string, any>): Promise<void> {
  if (!supabase) throw new Error('Supabase غير مهيأ');
  const { error } = await supabase.from(table).insert(values);
  if (error) throw error;
}

export async function updateRow(table: string, id: string, values: Record<string, any>): Promise<void> {
  if (!supabase) throw new Error('Supabase غير مهيأ');
  const { error } = await supabase.from(table).update(values).eq('id', id);
  if (error) throw error;
}

export async function deleteRow(table: string, id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase غير مهيأ');
  const { error } = await supabase.from(table).delete().eq('id', id);
  if (error) throw error;
}

export function downloadCSV(filename: string, rows: Record<string, any>[]) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '\ufeff' + [headers.map(esc).join(',')]
    .concat(rows.map((r) => headers.map((h) => esc(r[h])).join(','))).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** تحويل أسطر نصية "الاسم,الكمية" إلى مصفوفة أصناف */
export function parseItems(text: string): { name: string; qty: number }[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, qty] = l.split(',').map((s) => s.trim());
    return { name: name || l, qty: Number(qty || 1) };
  });
}
export const itemsToText = (items: any): string =>
  Array.isArray(items) ? items.map((i: any) => `${i.name ?? i.product ?? ''},${i.qty ?? i.actual ?? ''}`).join('\n') : '';

/** أسطر الجرد: المنتج,المتوقع,الفعلي,تكلفة الوحدة */
export function parseCountItems(text: string) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [product, expected, actual, unit_cost] = l.split(',').map((s) => s.trim());
    return { product, expected: Number(expected || 0), actual: Number(actual || 0), unit_cost: Number(unit_cost || 0) };
  });
}
export const countVariance = (items: ReturnType<typeof parseCountItems>) =>
  items.reduce((sum, i) => sum + (i.expected - i.actual) * i.unit_cost, 0);
