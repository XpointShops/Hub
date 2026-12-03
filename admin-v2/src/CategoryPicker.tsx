import { categoryChain } from './catalog-model';
import type { Category } from './catalog-model';
import { Notice } from './ui';

export function CategoryPicker({ categories, value, onChange, disabled = false, prefix = '', includeDisabled = false }: {
  categories: Category[]; value: string; onChange: (id: string) => void; disabled?: boolean; prefix?: string; includeDisabled?: boolean;
}) {
  let chain: Category[];
  try { chain = categoryChain(categories, value); }
  catch (error) { return <Notice error>{error instanceof Error ? error.message : 'دسته‌ها را بازخوانی کنید.'}
    <button type="button" className="secondary" disabled={disabled} onClick={() => onChange('')}>انتخاب دوباره مسیر دسته</button></Notice>; }
  const labels = ['گروه اصلی', 'دسته‌بندی', 'زیرمجموعه'];
  return <div className="classification"><div className="classification-fields">{labels.map((label, index) => {
    const parent = index ? chain[index - 1]?.id : null;
    const options = categories.filter(item => item.level === index + 1 && item.parent_id === parent);
    return <label key={label}>{prefix}{label}<select disabled={disabled || (index > 0 && !parent)} value={chain[index]?.id ?? ''}
      onChange={event => onChange(event.target.value || (index ? chain[index - 1]?.id ?? '' : ''))}>
      <option value="">{index ? `بدون ${label}؛ همان سطح قبل` : 'بدون گروه اصلی'}</option>
      {options.map(item => <option key={item.id} value={item.id} disabled={!includeDisabled && !item.effective_enabled}>{item.name}{!item.effective_enabled ? ' (غیرفعال)' : ''}</option>)}
    </select></label>;
  })}</div><p className="category-breadcrumb" aria-live="polite"><span>{chain.length ? chain.map(item => item.name).join(' / ') : 'هنوز دسته‌ای انتخاب نشده است'}</span>
    <small>انتخاب در هر سطح مجاز است؛ زیرمجموعه فقط از دسته انتخاب‌شده می‌آید.</small></p></div>;
}
