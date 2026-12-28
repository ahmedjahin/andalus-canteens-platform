export type Role = 'admin' | 'general_manager' | 'phase_supervisor' | 'canteen_supervisor' | 'warehouse_manager' | 'accountant';

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'أدمن',
  general_manager: 'مدير عام',
  phase_supervisor: 'مشرف مرحلة',
  canteen_supervisor: 'مشرف مقصف',
  warehouse_manager: 'مسؤول مخزن',
  accountant: 'محاسب',
};

export type Branch = 'أهلي' | 'عالمي';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: Role;
  branch: Branch | null;
  phase_id: string | null;
  canteen_id: string | null;
  warehouse_id?: string | null;
  status: 'active' | 'pending' | 'disabled';
  last_login_at: string | null;
  created_at?: string;
}

export type Row = Record<string, any> & { id: string };

export interface Phase { id: string; name: string; branch: Branch; sort_order?: number }
export interface Canteen {
  id: string; name: string; branch: Branch; phase_id: string | null;
  annual_target: number; status: string; location?: string | null;
}
export interface Product {
  id: string; name: string; category: string | null; unit: string | null;
  cost_price: number; sale_price: number; stock_qty: number; min_stock: number;
  canteen_id: string | null; is_available: boolean;
}
export interface SupplyRequest {
  id: string; canteen_id: string | null; status: string; notes: string | null;
  created_at: string; requested_by?: string | null;
}
export interface DailyRevenue {
  id: string; canteen_id: string | null; revenue_date: string; amount: number;
  payment_method: string; status: string;
}
