export type ImportMode = 'add' | 'prices' | 'inventory' | 'combined' | 'categories';
export type InventoryPolicy = 'match_only' | 'mark_available' | 'complete_snapshot';
export type Mapping = Record<string, string>;
export interface Issue { code: string; message: string }
export interface Inspection {
  headers: string[]; row_count: number; sheet_name: string | null;
  sheet_names: string[]; file_checksum: string; sample: Record<string, unknown>[];
}
export interface PreviewOptions {
  mode: ImportMode; mapping: Mapping; currency?: 'rial' | 'toman';
  price_date?: string; inventory_policy?: InventoryPolicy;
  snapshot_scope_skus?: string[]; snapshot_confirmed?: boolean;
  sheet_name?: string;
}
export interface Batch {
  id: string; mode: ImportMode; status: string; original_filename: string;
  file_checksum: string; currency_unit: string | null;
  mapping_json: Mapping; scope_json: Record<string, unknown>;
  summary_json: Record<string, unknown>; created_by_id: string | null;
  created_at: string; applied_at: string | null; rolled_back_at: string | null;
}
export interface ImportRow {
  row_number: number; sku: string | null; action: string;
  normalized_data: { changes?: Record<string, unknown>; warnings?: Issue[];
    category_suggestions?: string[][]; source_row?: number | null };
  errors: Issue[]; before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null; applied_at: string | null;
}
export interface RowPage {
  batch: Batch; items: ImportRow[]; total: number;
  offset: number; limit: number; can_apply: boolean;
}
export interface BatchPage { items: Batch[]; total: number; offset: number; limit: number }
