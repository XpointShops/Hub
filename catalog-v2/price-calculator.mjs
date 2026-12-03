import { calculatePurchase, comparisonDisplay, productPriceInput } from './price-calculator-model.mjs';

/** The supplied one-slider comparison, scoped to this product. No form, save or network. */
export function mountPriceCalculator(root, { product }) {
  const doc = root.ownerDocument, numbers = new Intl.NumberFormat('fa-IR');
  const node = (tag, className = '', text = '') => { const element = doc.createElement(tag); element.className = className; if (text) element.textContent = text; return element; };
  const box = node('section', 'price-calculator'); box.setAttribute('aria-labelledby', 'productCalculatorTitle');
  const title = node('h4', 'calc-title', 'قیمت امروز، قیمت احتمالی آینده'); title.id = 'productCalculatorTitle';
  const label = node('label', 'calc-growth-label', 'افزایش فرضی قیمت تا پایان اقساط');
  const percentage = node('strong', 'calc-growth-value', '۳۰٪');
  const growth = node('input', 'calc-growth'); growth.type = 'range'; growth.min = '0'; growth.max = '100'; growth.step = '5'; growth.value = '30'; growth.dir = 'ltr'; growth.setAttribute('aria-label', 'افزایش فرضی قیمت تا پایان اقساط');
  label.append(percentage, growth);
  const ticks = node('div', 'calc-ticks'); ticks.setAttribute('aria-hidden', 'true'); ticks.append(node('span', '', '۰٪'), node('span', '', '۵۰٪'), node('span', '', '۱۰۰٪'));
  const results = node('div', 'calc-results'), cards = node('div', 'calc-comparison');
  const now = node('strong', 'calc-price-number'), future = node('strong', 'calc-price-number');
  const nowUnit = node('small', 'calc-unit'), futureUnit = node('small', 'calc-unit');
  for (const [heading, value, unit] of [['خرید امروز', now, nowUnit], ['قیمت فرضی آینده', future, futureUnit]]) { const card = node('div', 'calc-price-card'); card.append(node('span', 'calc-price-label', heading), value, unit); cards.append(card); }
  const difference = node('div', 'calc-difference'); difference.append(node('span', '', 'اختلاف احتمالی قیمت'));
  const differenceValue = node('strong'), differenceUnit = node('small', 'calc-unit'); difference.append(differenceValue, differenceUnit);
  const note = node('p', 'calc-note', 'قیمت آینده فرضی است؛ این اختلاف سود قطعی نیست و کارمزد اقساط در آن لحاظ نشده است.');
  const missing = node('p', 'calc-missing', 'قیمت این کالا هنوز ثبت نشده؛ برای استعلام، گزینهٔ تماس را انتخاب کنید.'); missing.hidden = true;
  const live = node('span', 'calc-live'); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
  results.append(cards, difference, note); box.append(title, label, ticks, results, missing, live); root.append(box);
  const price = productPriceInput(product.price_rial); let timer;
  function render(announce = true) {
    if (!price || /^0(?:\.0)?$/.test(price)) { results.hidden = true; missing.hidden = false; growth.disabled = true; return; }
    const result = calculatePurchase({ price, growthPercent: growth.value });
    const display = comparisonDisplay(result), percent = `${numbers.format(result.growthRate / 100)}٪`;
    percentage.textContent = percent; growth.setAttribute('aria-valuetext', `${percent} افزایش فرضی`);
    now.textContent = display.now; future.textContent = display.future; differenceValue.textContent = display.difference;
    for (const unit of [nowUnit, futureUnit, differenceUnit]) unit.textContent = display.unit;
    if (announce) { clearTimeout(timer); timer = setTimeout(() => { live.textContent = `با فرض ${percent} افزایش، قیمت آینده ${display.future} ${display.unit} و اختلاف ${display.difference} ${display.unit} است.`; }, 350); }
  }
  growth.addEventListener('input', () => render()); render(false);
  return () => { clearTimeout(timer); root.replaceChildren(); };
}
