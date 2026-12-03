import { describe, expect, it } from 'vitest';
import type { ResolverOptions } from 'react-hook-form';
import { z } from 'zod';
import { schemaResolver } from './form-validation';

const schema = z.object({
  amount: z.string().min(1, 'مبلغ لازم است.').max(3, 'مبلغ طولانی است.'),
  confirmed: z.boolean().refine(value => value, 'تأیید لازم است.'),
});
const options: ResolverOptions<z.infer<typeof schema>> = {
  fields: {}, shouldUseNativeValidation: false,
};

describe('flat form schema resolver', () => {
  it('returns exact validated Persian text, not a numeric conversion', async () => {
    const result = await schemaResolver(schema)({ amount: '۱۲۳', confirmed: true }, undefined, options);
    expect(result).toEqual({ values: { amount: '۱۲۳', confirmed: true }, errors: {} });
  });
  it('maps each error to its own field and never returns invalid values', async () => {
    const result = await schemaResolver(schema)({ amount: '', confirmed: false }, undefined, options);
    expect(result.values).toEqual({});
    expect(result.errors.amount?.message).toBe('مبلغ لازم است.');
    expect(result.errors.confirmed?.message).toBe('تأیید لازم است.');
  });
  it('keeps the first actionable error for a field', async () => {
    const repeated = z.object({ amount: z.string(), confirmed: z.boolean() }).superRefine((_, context) => {
      context.addIssue({ code: 'custom', path: ['amount'], message: 'first' });
      context.addIssue({ code: 'custom', path: ['amount'], message: 'second' });
    });
    const result = await schemaResolver(repeated)({ amount: '', confirmed: true }, undefined, options);
    expect(result.errors.amount?.message).toBe('first');
  });
  it('exposes whole-form validation as a root error', async () => {
    const root = schema.refine(() => false, 'فرم معتبر نیست.');
    const result = await schemaResolver(root)({ amount: '1', confirmed: true }, undefined, options);
    expect(result.errors.root?.message).toBe('فرم معتبر نیست.');
  });
});
