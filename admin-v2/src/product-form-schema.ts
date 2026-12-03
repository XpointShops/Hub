import { z } from 'zod';
import { largePriceChange, moneyRial, quantity } from './catalog-model';

export interface PriceFields {
  amount: string; currency: string; day: string; confirmed: boolean; largeConfirmed: boolean;
}
export interface InventoryFields {
  changeQuantity: boolean; count: string; status: string; confirmed: boolean;
}

export function priceFormSchema(previousRial: string | null, today: string): z.ZodType<PriceFields> {
  return z.object({
    amount: z.string().max(80, 'قیمت بیش از حد طولانی است.'),
    currency: z.string(), day: z.string(), confirmed: z.boolean(), largeConfirmed: z.boolean(),
  }).superRefine((value, context) => {
    let rial: string | null = null;
    if (!['rial', 'toman'].includes(value.currency)) {
      context.addIssue({ code: 'custom', path: ['currency'], message: 'واحد قیمت را صریح انتخاب کنید.' });
    }
    try { rial = moneyRial(value.amount, ['rial', 'toman'].includes(value.currency) ? value.currency : 'rial'); }
    catch (error) { context.addIssue({ code: 'custom', path: ['amount'], message: error instanceof Error ? error.message : 'قیمت معتبر وارد کنید.' }); }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value.day) ? new Date(`${value.day}T00:00:00Z`) : null;
    if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.day || value.day < '0001-01-01' || value.day > today) {
      context.addIssue({ code: 'custom', path: ['day'], message: 'تاریخ معتبر و حداکثر امروز را وارد کنید.' });
    }
    if (!value.confirmed) context.addIssue({ code: 'custom', path: ['confirmed'], message: 'مبلغ، واحد و تاریخ قیمت را تأیید کنید.' });
    if (rial !== null && largePriceChange(previousRial, rial) && !value.largeConfirmed) {
      context.addIssue({ code: 'custom', path: ['largeConfirmed'], message: 'تغییر بیش از ۵۰٪ را جداگانه تأیید کنید.' });
    }
  });
}

export const inventoryFormSchema: z.ZodType<InventoryFields> = z.object({
  changeQuantity: z.boolean(), count: z.string(),
  status: z.enum(['', 'موجود', 'ناموجود', 'عدم نمایش'], { error: 'وضعیت موجودی معتبر انتخاب کنید.' }),
  confirmed: z.boolean(),
}).superRefine((value, context) => {
  if (value.changeQuantity) {
    try {
      if (value.count.length > 30) throw new Error('تعداد بیش از حد طولانی است.');
      quantity(value.count);
    } catch (error) { context.addIssue({ code: 'custom', path: ['count'], message: error instanceof Error ? error.message : 'تعداد معتبر وارد کنید.' }); }
  }
  if (!value.changeQuantity && !value.status) context.addIssue({ code: 'custom', path: ['status'], message: 'تغییر تعداد یا وضعیت لازم است.' });
  if (!value.confirmed) context.addIssue({ code: 'custom', path: ['confirmed'], message: 'تغییر موجودی را تأیید کنید.' });
});
