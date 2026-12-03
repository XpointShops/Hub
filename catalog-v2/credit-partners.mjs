/** Only explicitly published snapshot entries; never fall back to private seed data. */
import seeds from './credit-seed.mjs';

export function creditPartners(published) {
  return (published?.data?.credit_partners ?? []).map(item => ({ ...item, title: item.name }));
}

export function creditSeedLogo(name) {
  return seeds.find(item => item.name === name) ?? null;
}

export function mountCreditPartners(root, { doc = document } = {}) {
  if (!root) return { update() {} };
  const rail = root.querySelector('.credit-strip');
  const entries = [...doc.querySelectorAll('[data-credit-open]')];
  const dialog = doc.querySelector('#creditPartnerDialog');
  const body = dialog.querySelector('.credit-dialog-body');
  const title = dialog.querySelector('#creditDialogTitle');
  const closeButton = dialog.querySelector('[data-credit-close]');
  let published, items = [], signature = '', opener = null;
  const node = (tag, className, text) => {
    const element = doc.createElement(tag); element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  function logo(partner) {
    const frame = node('span', 'credit-logo'); frame.setAttribute('aria-hidden', 'true');
    if (partner.image) {
      const image = node('img', 'credit-custom-logo'); image.alt = '';
      image.src = new URL(partner.image.main, published.dataUrl).href;
      image.loading = 'lazy'; image.width = 80; image.height = 48;
      image.addEventListener('error', () => { frame.replaceChildren(node('span', 'credit-monogram', partner.title.slice(0, 1))); }, { once: true });
      frame.append(image);
    } else {
      const seed = creditSeedLogo(partner.title);
      if (seed) {
        const scale = Math.min(72 / seed.width, 44 / seed.height);
        const mark = node('span', 'credit-logo-mark');
        mark.style.width = `${seed.width * scale}px`; mark.style.height = `${seed.height * scale}px`;
        mark.style.backgroundImage = `url("${new URL('./assets/credit-partners-source.png', import.meta.url).href}")`;
        mark.style.backgroundSize = `${478 * scale}px ${705 * scale}px`;
        mark.style.backgroundPosition = `${-seed.x * scale}px ${-seed.y * scale}px`;
        frame.append(mark);
      } else frame.append(node('span', 'credit-monogram', partner.title.slice(0, 1)));
    }
    return frame;
  }
  function tile(partner) {
    const button = node('button', 'credit-tile'); button.type = 'button';
    button.setAttribute('aria-label', `راهنمای خرید با ${partner.title}`);
    button.append(logo(partner), node('strong', '', partner.title), node('span', 'credit-tile-arrow', '↗'));
    button.addEventListener('click', () => showDetail(partner));
    return button;
  }
  function reveal() {
    if (!dialog.open) {
      opener = doc.activeElement;
      dialog.showModal();
    }
    closeButton.focus();
  }
  function showAll() {
    title.textContent = 'همکاران خرید اعتباری';
    const grid = node('div', 'credit-dialog-grid'); grid.append(...items.map(tile));
    body.replaceChildren(node('p', 'credit-dialog-intro', 'همکار موردنظرتان را انتخاب کنید و راهنمای خرید را ببینید.'), grid);
    reveal();
  }
  function showDetail(partner) {
    title.textContent = partner.title;
    const description = node('p', 'credit-description', partner.description || 'شرایط این همکار هنوز ثبت نشده است؛ پیش از مراجعه از امور مشتریان راهنمایی بگیرید.');
    const actions = node('div', 'credit-dialog-actions');
    const branches = node('a', 'credit-primary', 'شعب و محل خرید'); branches.href = '/branches/';
    const call = node('a', 'credit-secondary', 'امور مشتریان · داخلی ۲'); call.href = 'tel:0214170300;ext=2';
    const back = node('button', 'credit-back', 'همهٔ همکاران'); back.type = 'button'; back.addEventListener('click', showAll);
    actions.append(branches, call);
    body.replaceChildren(logo(partner), description,
      node('p', 'credit-advisory', 'برای اطمینان از پذیرش این اعتبار در شعبهٔ موردنظر، پیش از مراجعه تماس بگیرید. این صفحه ثبت درخواست وام یا پرداخت آنلاین نیست.'), actions, back);
    reveal();
  }
  function close() { dialog.close(); }
  closeButton.addEventListener('click', close);
  dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close(); } });
  dialog.addEventListener('close', () => { if (opener?.isConnected) opener.focus(); });
  for (const entry of entries) entry.addEventListener('click', showAll);
  return {
    update(value) {
      const next = JSON.stringify([value?.dataUrl, creditPartners(value)]);
      if (next === signature) return;
      signature = next; published = value; items = creditPartners(value);
      if (dialog.open) dialog.close();
      root.hidden = items.length === 0;
      for (const entry of entries) entry.hidden = items.length === 0;
      rail.replaceChildren(...items.map(tile));
      root.querySelector('.credit-count').textContent = new Intl.NumberFormat('fa-IR').format(items.length) + ' همکار خرید';
    },
  };
}
