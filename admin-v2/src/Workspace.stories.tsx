import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Busy, Notice, Value } from './ui';
import { DescriptionEditor } from './DescriptionEditor';
import { ProductTable } from './ProductTable';
import type { ProductSummary } from './catalog-model';
const product: ProductSummary = { id: 'synthetic-1', sku: '00000123', name: 'محصول ساختگی؛ برای نمایش اجزا',
  brand_id: null, brand_name: 'برند نمونه', category_id: null, category_path: ['لوازم خانگی', 'یخچال', 'چهار درب'],
  availability_status: 'ناموجود', visibility_override: 'hidden', is_draft: true, archived_at: null, public_visible: false,
  current_price_rial: '9000000000000000000', price_business_date: '2026-11-16', hq_quantity: 0, updated_at: '2026-11-16T06:00:00Z', revision: 'a'.repeat(64) };
const meta = { title: 'پنل/حالت‌های واقعی اجزا', parameters: { docs: { description: { component: 'داده کاملاً ساختگی؛ هیچ API، حساب، انتشار یا نوشتن دیتابیس وجود ندارد.' } } } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
export const Loading: Story = { name: 'بارگذاری', render: () => <Busy /> };
export const Error: Story = { name: 'خطای قابل اقدام', render: () => <Notice error>نتیجه عملیات نامشخص است؛ پیش از تلاش بعدی بازخوانی کنید.<button type="button" className="secondary">بازخوانی نتیجه</button></Notice> };
export const Empty: Story = { name: 'بی‌داده', render: () => <Notice>کالایی مطابق فیلترها نیست؛ فیلتر را تغییر دهید.</Notice> };
export const ExactValues: Story = { name: 'صفر و نامشخص', render: () => <dl><dt>تعداد صفر</dt><dd><Value value={0} /></dd><dt>تعداد نامشخص</dt><dd><Value value={null} /></dd></dl> };
function EditorStory() { const [value, setValue] = useState('متن فارسی قبلی\n\n<script>این فقط متن است</script>'); return <DescriptionEditor value={value} onChange={setValue} disabled={false} />; }
export const Editor: Story = { name: 'توضیحات فارسی امن', render: () => <EditorStory /> };
function TableStory({ readonly = false }: { readonly?: boolean }) {
  const [selection, setSelection] = useState<Map<string, ProductSummary>>(new Map());
  return <ProductTable rows={[product, { ...product, id: 'synthetic-2', sku: '00000124', hq_quantity: null, current_price_rial: null }]}
    session={{ user_id: 'synthetic-owner', username: 'synthetic', display_name: 'نمایش ساختگی', is_owner: !readonly, permissions: [], csrf_token: '' }}
    selection={selection} select={(items, checked) => setSelection(current => { const next = new Map(current); items.forEach(item => checked ? next.set(item.id, item) : next.delete(item.id)); return next; })}
    quick={() => {}} offset={0} total={2} />;
}
export const Products: Story = { name: 'جدول کالا و انتخاب', render: () => <TableStory /> };
export const ReadOnlyProducts: Story = { name: 'جدول فقط‌خواندنی', render: () => <TableStory readonly /> };
