export interface SnapshotImage { readonly id: string; readonly width: number; readonly height: number; readonly main: string; readonly thumbnail: string; readonly role: 'primary' | 'gallery'; readonly alt_text: string | null }
export interface SnapshotVideo { readonly id: string; readonly width: number; readonly height: number; readonly duration_ms: number; readonly has_audio: boolean; readonly main: string; readonly poster: string; readonly alt_text: string | null }
export interface SnapshotProduct {
  readonly id: string; readonly sku: string; readonly name: string; readonly brand_id: string | null; readonly brand_name: string | null;
  readonly category_id: string | null; readonly category_path: readonly string[]; readonly availability_status: 'موجود' | 'ناموجود';
  readonly price_rial: string | null; readonly price_business_date: string | null; readonly description: string | null;
  readonly specifications: Readonly<Record<string, unknown>>; readonly tags: readonly string[]; readonly images: readonly SnapshotImage[];
  readonly video?: SnapshotVideo | null;
}
export interface SnapshotData {
  readonly schema_version: 1 | 2 | 3 | 4; readonly products: readonly SnapshotProduct[];
  readonly credit_partners?: readonly { readonly id: string; readonly name: string; readonly description: string | null; readonly image: SnapshotImage | null }[];
  readonly brands: readonly { readonly id: string; readonly name: string }[];
  readonly categories: readonly { readonly id: string; readonly parent_id: string | null; readonly name: string; readonly slug: string; readonly level: number; readonly sort_order: number; readonly path: readonly string[]; readonly product_count: number; readonly thumbnail: SnapshotImage | null }[];
  readonly campaigns: readonly { readonly id: string; readonly title: string; readonly description: string | null; readonly cta_text: string | null; readonly cta_url: string | null; readonly placement: string; readonly starts_at: string | null; readonly ends_at: string | null; readonly image: SnapshotImage | null; readonly product_ids?: readonly string[] }[];
}
export interface SnapshotPointer { readonly format_version: 1; readonly version: string; readonly data_sha256: string; readonly product_count: number; readonly activated_at: string; readonly revision: string; readonly data_url: string }
export interface PublishedSnapshot { readonly pointer: SnapshotPointer; readonly data: SnapshotData; readonly dataUrl: string }
export class SnapshotError extends Error { readonly code: string; constructor(message: string, code?: string) }
export function createSnapshotClient(options?: {
  apiBaseUrl?: string; origin?: string; fetchImpl?: typeof fetch; cryptoImpl?: Pick<Crypto, 'subtle'>; timeoutMs?: number; allowInsecureLocalhost?: boolean;
}): Readonly<{ refresh(options?: { signal?: AbortSignal }): Promise<{ changed: boolean; value: PublishedSnapshot }>; current(): PublishedSnapshot | null }>;
export function validateSnapshot(value: unknown, productCount: number): SnapshotData;
export function formatSnapshotPrice(rial: string | null): string;
export function compareSnapshotPrices(left: string | null, right: string | null, direction?: 1 | -1): number;
