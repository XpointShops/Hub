/** Personal scenarios only. All monetary arithmetic is integer rial, never binary floats. */
const LIMIT = 9223372036854775807n;
const digits = new Intl.NumberFormat('fa-IR');
const latin = value => String(value).trim().replace(/[۰-۹٠-٩]/g, char => String(char.charCodeAt(0) - (char >= '۰' ? 1776 : 1632))).replace(/٫/g, '.');

export function parseToman(value) {
  const normalized = latin(value);
  if (normalized.length > 32 || !/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)(?:\.\d)?$/.test(normalized)) throw new RangeError('مبلغ معتبر به تومان وارد کنید؛ حداکثر یک رقم اعشار.');
  const [whole, fraction = '0'] = normalized.replace(/[,٬]/g, '').split('.');
  const amount = BigInt(whole) * 10n + BigInt(fraction);
  if (amount > LIMIT) throw new RangeError('مبلغ از محدودهٔ مجاز محاسبه بیشتر است.');
  return amount;
}

function rate(value, minimum = 0) {
  const normalized = latin(value);
  if (normalized.length > 8 || !/^-?\d+(?:\.\d{1,2})?$/.test(normalized)) throw new RangeError('درصد را با حداکثر دو رقم اعشار وارد کنید.');
  const negative = normalized.startsWith('-'), [whole, part = ''] = normalized.replace(/^-/, '').split('.');
  const basisPoints = Number(whole) * 100 + Number(part.padEnd(2, '0'));
  const result = negative ? -basisPoints : basisPoints;
  if (!Number.isSafeInteger(result) || result < minimum || result > 10000) throw new RangeError(`درصد باید بین ${minimum / 100} و ۱۰۰ باشد.`);
  return result;
}

export function productPriceInput(priceRial) {
  if (typeof priceRial !== 'string' || !/^\d{1,19}$/.test(priceRial) || BigInt(priceRial) > LIMIT) return '';
  const amount = BigInt(priceRial);
  return `${amount / 10n}${amount % 10n ? '.' + amount % 10n : ''}`;
}

export function formatToman(rial) {
  if (typeof rial !== 'bigint') throw new TypeError('An exact rial amount is required');
  const amount = rial < 0n ? -rial : rial;
  return `${rial < 0n ? '−' : ''}${digits.format(amount / 10n)}${amount % 10n ? '٫' + digits.format(amount % 10n) : ''}`;
}

const portion = (amount, basisPoints) => (amount * BigInt(basisPoints) + 5000n) / 10000n;

export function comparisonDisplay(plan) {
  const values = [plan.price, plan.future, plan.priceDifference];
  const millions = plan.price >= 10000000n && values.every(value => value % 10000n === 0n);
  function display(value) {
    if (!millions) return formatToman(value);
    const absolute = value < 0n ? -value : value;
    const fraction = String(absolute % 10000000n / 10000n).padStart(3, '0').replace(/0+$/, '');
    return `${value < 0n ? '−' : ''}${digits.format(absolute / 10000000n)}${fraction ? '٫' + fraction.replace(/[0-9]/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]) : ''}`;
  }
  return { unit: millions ? 'میلیون تومان' : 'تومان', now: display(plan.price), future: display(plan.future), difference: display(plan.priceDifference) };
}

export function calculatePurchase({ price, downPercent = '0', downPayment, feePercent = '0', growthPercent = '30', months = 12 }) {
  const priceRial = parseToman(price), downRate = rate(downPercent), feeRate = rate(feePercent), growthRate = rate(growthPercent, -5000);
  if (!Number.isInteger(months) || months < 1 || months > 60) throw new RangeError('تعداد اقساط باید بین ۱ و ۶۰ باشد.');
  const down = downPayment === undefined ? portion(priceRial, downRate) : parseToman(downPayment);
  if (down > priceRial) throw new RangeError('پیش‌پرداخت نمی‌تواند از قیمت محصول بیشتر باشد.');
  const financed = priceRial - down;
  const fee = portion(financed, feeRate), repay = financed + fee;
  const base = repay / BigInt(months), extra = Number(repay % BigInt(months));
  const schedule = Array.from({ length: months }, (_, index) => base + (index < extra ? 1n : 0n));
  const future = portion(priceRial, 10000 + growthRate), total = down + repay;
  return Object.freeze({ price: priceRial, down, financed, fee, repay, total, future, priceDifference: future - priceRial, netDifference: future - total, months, monthly: schedule[0], schedule: Object.freeze(schedule), growthRate });
}
