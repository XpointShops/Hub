import type { ReactNode } from 'react';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ImageChoice } from './content-model';

export function reorderImages(items: ImageChoice[], active: string, over: string | null) {
  const from = items.findIndex(item => item.asset.id === active), to = items.findIndex(item => item.asset.id === over);
  return from < 0 || to < 0 || from === to ? items : arrayMove(items, from, to);
}
export function SortableGallery({ items, disabled, onChange, children }: {
  items: ImageChoice[]; disabled: boolean; onChange: (items: ImageChoice[]) => void; children: ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  return <DndContext sensors={sensors} collisionDetection={closestCenter}
    accessibility={{ screenReaderInstructions: { draggable: 'برای جابه‌جایی فاصله را بزنید، با کلیدهای جهت حرکت کنید، فاصله برای پایان و Escape برای لغو.' },
      announcements: { onDragStart: () => 'جابه‌جایی عکس شروع شد.', onDragOver: () => 'جایگاه تازه انتخاب شد؛ هنوز ذخیره نشده است.',
        onDragEnd: () => 'جابه‌جایی پایان یافت؛ ذخیره تصاویر کالا را بزنید.', onDragCancel: () => 'جابه‌جایی لغو شد.' } }}
    onDragEnd={({ active, over }) => { if (!disabled) onChange(reorderImages(items, String(active.id), over ? String(over.id) : null)); }}>
    <SortableContext items={items.map(item => item.asset.id)} strategy={rectSortingStrategy}><div className="gallery-grid">{children}</div></SortableContext>
  </DndContext>;
}
export function SortableImage({ item, disabled, children }: { item: ImageChoice; disabled: boolean; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.asset.id, disabled });
  return <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, position: 'relative', zIndex: isDragging ? 2 : undefined }}
    className={`media-card ${item.role === 'primary' ? 'primary-image' : ''}`}>
    {!disabled && <button ref={setActivatorNodeRef} type="button" className="secondary image-drag-handle" {...attributes} {...listeners}
      aria-label={`جابه‌جایی ${item.asset.original_name}`}>جابه‌جایی</button>}{children}</article>;
}
