import { useMemo } from 'react';
import { flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import type { SessionData } from '@xpoint/catalog-client';
import { can, formatMoney } from './catalog-model';
import type { ProductSummary } from './catalog-model';
import { date, Value } from './ui';

const businessDay = (value: string | null) => value ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeZone: 'Asia/Tehran' }).format(new Date(`${value}T12:00:00+03:30`)) : 'ثبت نشده';
export function ProductTable({ rows, session, selection, select, quick, offset, total }: {
  rows: ProductSummary[]; session: SessionData; selection: Map<string, ProductSummary>;
  select: (items: ProductSummary[], checked: boolean) => void; quick: (id: string) => void; offset: number; total: number;
}) {
  const manage = can(session, 'products.manage');
  const columns = useMemo<ColumnDef<ProductSummary>[]>(() => {
    const selectable = rows.filter(item => !item.archived_at);
    return [
      ...(manage ? [{ id: 'selection', header: () => <label className="check"><input aria-label="انتخاب کالاهای غیرآرشیو این صفحه" type="checkbox" disabled={!selectable.length} checked={selectable.length > 0 && selectable.every(item => selection.has(item.id))} onChange={event => select(selectable, event.target.checked)} />انتخاب</label>, cell: ({ row }: { row: { original: ProductSummary } }) => <input type="checkbox" aria-label={`انتخاب کالای ${row.original.sku}`} disabled={Boolean(row.original.archived_at)} checked={selection.has(row.original.id)} onChange={event => select([row.original], event.target.checked)} /> }] : []),
      { id: 'product', header: 'کالا', cell: ({ row: { original: item } }) => <><a href={`#/products/${item.id}`} aria-label={`مشاهده و ویرایش ${item.sku}`}><strong>{item.name}</strong></a><bdi className="code block">{item.sku}</bdi><small>{item.brand_name ?? 'بدون برند'}</small>{!item.archived_at && (can(session, 'imports.prices') || can(session, 'imports.inventory')) && <button type="button" className="quick-edit-button" aria-label={`ویرایش سریع ${item.sku}`} title="قیمت و موجودی" onClick={() => quick(item.id)}>ویرایش سریع</button>}</> },
      { id: 'category', header: 'مسیر دسته', cell: ({ row }) => row.original.category_path.join(' / ') || 'دسته تعیین نشده' },
      { id: 'price', header: 'قیمت به ریال', cell: ({ row }) => <><span className="money">{formatMoney(row.original.current_price_rial)}</span><small className="block">{businessDay(row.original.price_business_date)}</small></> },
      { id: 'inventory', header: 'موجودی', cell: ({ row }) => <>{row.original.availability_status}<small className="block">تعداد ستاد: <Value value={row.original.hq_quantity} /></small></> },
      { id: 'visibility', header: 'نمایش', cell: ({ row: { original: item } }) => item.archived_at ? 'آرشیوشده' : item.is_draft ? 'پیش‌نویس' : item.public_visible ? 'آماده نمایش پس از انتشار' : 'پنهان' },
      { id: 'updated', header: 'آخرین تغییر', cell: ({ row }) => date(row.original.updated_at) },
    ];
  }, [rows, manage, session, selection, select, quick]);
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel(), getRowId: row => row.id,
    manualPagination: true, manualFiltering: true, manualSorting: true, enableSorting: false, rowCount: total,
    state: { pagination: { pageIndex: Math.floor(offset / 25), pageSize: 25 }, rowSelection: Object.fromEntries([...selection.keys()].map(id => [id, true])) } });
  return <div className="table-scroll product-results" tabIndex={0} role="region" aria-label="فهرست کالاها، قیمت و موجودی"><table className="product-table" role="table">
    <thead role="rowgroup">{table.getHeaderGroups().map(group => <tr role="row" key={group.id}>{group.headers.map(header => <th key={header.id} className={header.id === 'selection' ? 'selection-heading' : undefined}>{flexRender(header.column.columnDef.header, header.getContext())}</th>)}</tr>)}</thead>
    <tbody role="rowgroup">{table.getRowModel().rows.map(row => <tr role="row" key={row.id}>{row.getVisibleCells().map(cell => <td role="cell" key={cell.id}
      className={cell.column.id === 'product' ? 'product-cell' : cell.column.id === 'selection' ? 'selection-cell' : undefined}
      data-label={typeof cell.column.columnDef.header === 'string' ? cell.column.columnDef.header : undefined}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}</tbody>
  </table></div>;
}
