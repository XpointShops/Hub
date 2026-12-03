import assert from 'node:assert/strict';
import test from 'node:test';
import { calculatePurchase, comparisonDisplay, formatToman, parseToman, productPriceInput } from '../price-calculator-model.mjs';

test('matches supplied 100-million/30-percent comparison without treating growth as guaranteed profit', () => {
  const plan = calculatePurchase({price:'100000000'});
  assert.equal(plan.price,1000000000n); assert.equal(plan.future,1300000000n);
  assert.equal(plan.priceDifference,300000000n); assert.equal(plan.total,plan.price);
  assert.equal(plan.fee,0n); assert.equal(plan.monthly,83333334n);
  assert.equal(plan.schedule.reduce((sum,value)=>sum+value,0n),plan.repay);
  assert.deepEqual(comparisonDisplay(plan),{unit:'میلیون تومان',now:'۱۰۰',future:'۱۳۰',difference:'۳۰'});
});

test('compact millions are used only when exact, otherwise full tomans retain all digits',()=>{
  const large=calculatePurchase({price:'922337203685477580.7'});
  assert.equal(comparisonDisplay(large).unit,'تومان');
  assert.equal(comparisonDisplay(large).now,'۹۲۲٬۳۳۷٬۲۰۳٬۶۸۵٬۴۷۷٬۵۸۰٫۷');
  assert.deepEqual(comparisonDisplay(calculatePurchase({price:'1230000',growthPercent:'0'})),{unit:'میلیون تومان',now:'۱٫۲۳',future:'۱٫۲۳',difference:'۰'});
});

test('down payment and total-period fee apply only to the financed portion', () => {
  const plan=calculatePurchase({price:'100000000',downPercent:'20',feePercent:'10',months:10,growthPercent:'30'});
  assert.equal(plan.down,200000000n); assert.equal(plan.financed,800000000n);
  assert.equal(plan.fee,80000000n); assert.equal(plan.monthly,88000000n);
  assert.equal(plan.total,1080000000n); assert.equal(plan.netDifference,220000000n);
});

test('simple UI down payment is an exact amount in tomans, not a percent',()=>{
  const plan=calculatePurchase({price:'100000000',downPayment:'۲۰٬۰۰۰٬۰۰۰',feePercent:'10',months:12});
  assert.equal(plan.down,200000000n);assert.equal(plan.fee,80000000n);
  assert.equal(plan.total,1080000000n);
  assert.throws(()=>calculatePurchase({price:'100',downPayment:'101'}));
  assert.throws(()=>calculatePurchase({price:'100',downPayment:'-1'}));
});

test('Persian/Arabic digits, grouped tomans and exact one-rial precision are accepted', () => {
  for(const price of ['۱۰۰٬۰۰۰٬۰۰۰','١٠٠٬٠٠٠٬٠٠٠','100,000,000']) assert.equal(parseToman(price),1000000000n);
  assert.equal(parseToman('۱۲٫۳'),123n);
  assert.equal(productPriceInput('123'),'12.3'); assert.equal(productPriceInput(null),'');
  assert.equal(formatToman(123n),'۱۲٫۳'); assert.equal(formatToman(-123n),'−۱۲٫۳');
  const plan=calculatePurchase({price:'۱۰۰',downPercent:'۲۵',feePercent:'۱۰٫۵',growthPercent:'−۲۰'.replace('−','-'),months:3});
  assert.equal(plan.fee,79n); assert.equal(plan.future,800n);
});

test('BIGINT prices never pass through floating-point currency conversions', () => {
  const input=productPriceInput('9223372036854775807');
  assert.equal(input,'922337203685477580.7'); assert.equal(parseToman(input),9223372036854775807n);
  const plan=calculatePurchase({price:input,feePercent:'100',growthPercent:'100',months:60});
  assert.equal(plan.total,18446744073709551614n); assert.equal(plan.netDifference,0n);
  assert.equal(plan.schedule.reduce((sum,value)=>sum+value,0n),plan.repay);
});

test('declining prices and a fee larger than the assumed increase yield a negative difference',()=>{
  const falling=calculatePurchase({price:'100',growthPercent:'-50'});
  assert.equal(falling.future,500n);assert.equal(falling.netDifference,-500n);
  const flat=calculatePurchase({price:'100',feePercent:'10',growthPercent:'0'});
  assert.equal(flat.netDifference,-100n);
});

test('full down payment, zero-price and tiny-price installments reconcile without negative final installments',()=>{
  for(const input of [{price:'100',downPercent:'100',feePercent:'10'},{price:'0'},{price:'0.1',months:60}]) {
    const plan=calculatePurchase(input);
    assert.ok(plan.schedule.every(value=>value>=0n));
    assert.equal(plan.down+plan.schedule.reduce((sum,value)=>sum+value,0n),plan.total);
    assert.ok(plan.schedule[0]-plan.schedule.at(-1)<=1n);
  }
});

test('invalid inputs never silently become zero or retain a successful stale result',()=>{
  for(const price of ['',null,'NaN','Infinity','-1','1e9','1,5','1.23','900000000000000000000','<script>','1 00']) assert.throws(()=>calculatePurchase({price}));
  for(const value of ['-1','100.01','NaN','','1e2','1.234']) {
    assert.throws(()=>calculatePurchase({price:'100',downPercent:value}));
    assert.throws(()=>calculatePurchase({price:'100',feePercent:value}));
  }
  for(const months of [0,61,1.5,NaN,'12']) assert.throws(()=>calculatePurchase({price:'100',months}));
  for(const growth of ['-50.01','100.01','NaN']) assert.throws(()=>calculatePurchase({price:'100',growthPercent:growth}));
  assert.equal(productPriceInput('9223372036854775808'),'');
});

test('rounded schedules always reconcile for varied cents, percentages and durations',()=>{
  for(const price of ['0.1','13.7','9999.9','100000000']) for(const months of [1,3,12,60]) for(const downPercent of ['0','5.25','100']) {
    const plan=calculatePurchase({price,months,downPercent,feePercent:'2.75'});
    assert.equal(plan.schedule.reduce((sum,value)=>sum+value,plan.down),plan.total);
    assert.equal(plan.total,plan.price+plan.fee);
  }
});
