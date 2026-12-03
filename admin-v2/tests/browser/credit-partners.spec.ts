import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const width of [375,1440]) test(`marketing edits credit partners without publishing at ${width}px`, async({page})=>{
  let document={partners:[] as any[]},revision='a'.repeat(64);
  const writes:{path:string,body:any}[]=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/me') return route.fulfill({json:{user_id:'a0000000-0000-4000-8000-000000000001',username:'marketing-test',display_name:'بازاریابی آزمون',is_owner:false,permissions:['campaigns.manage'],csrf_token:'e'.repeat(64)}});
    if(path==='/admin/credit-partners') {
      if(request.method()==='PUT') {const body=request.postDataJSON();expect(request.headers()['x-csrf-token']).toBe('e'.repeat(64));expect(body.expected_revision).toBe(revision);expect(body.confirmed).toBe(true);document=body.document;revision='b'.repeat(64);writes.push({path,body});}
      return route.fulfill({json:{document,revision}});
    }
    if(request.method()!=='GET') throw new Error('Unexpected write '+path);
    return route.fulfill({json:{items:[],total:0,offset:0,limit:25}});
  });
  await page.setViewportSize({width,height:1000});await page.goto('/#/campaigns');
  await page.getByRole('button',{name:'لندتک‌های ما',exact:true}).click();
  await page.getByRole('button',{name:'آماده‌سازی ۱۱ همکار تصویر'}).click();
  await expect(page.locator('.credit-editor-card')).toHaveCount(11);expect(writes).toEqual([]);
  await page.getByRole('button',{name:'آماده‌سازی ۱۱ همکار تصویر'}).click();await expect(page.locator('.credit-editor-card')).toHaveCount(11);
  await page.locator('.credit-editor-card').first().getByLabel('راهنمای خرید و شرایط تأییدشده').fill('متن بررسی‌شدهٔ آزمون');
  await page.getByRole('button',{name:'بالا بردن کارت رفاهی',exact:true}).click();
  await expect(page.locator('.credit-editor-card').first().getByLabel('نام همکار',{exact:true})).toHaveValue('کارت رفاهی');
  await page.locator('.credit-editor-card').first().getByLabel('نمایش در نسخهٔ بعد').uncheck();
  await page.getByRole('button',{name:'ذخیرهٔ فهرست همکاران',exact:true}).click();
  await expect(page.getByText('فهرست ذخیره شد؛ برای نمایش عمومی، بازاریابی باید نسخهٔ کاتالوگ را بررسی و منتشر کند.')).toBeVisible();
  expect(writes).toHaveLength(1);expect(writes[0].body.document.partners[0].is_enabled).toBe(false);
  expect(writes[0].body.document.partners[1].description).toBe('متن بررسی‌شدهٔ آزمون');
  const audit=await new AxeBuilder({page}).include('section[aria-labelledby="creditManagementTitle"]').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(audit.violations.map(item=>({id:item.id,targets:item.nodes.map(node=>node.target)}))).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.screenshot({path:`../.artifacts/credit-partners/admin-${width}.png`,fullPage:true});
});

test('authorized publisher previews independent credit partners without activating', async ({page}) => {
  const version='v1-'+'a'.repeat(64),writes:string[]=[];
  const snapshot={id:'a0000000-0000-4000-8000-000000000003',version,state:'prepared',checksum_sha256:'b'.repeat(64),product_count:1,created_at:'2026-12-02T00:00:00Z',published_at:null,is_current:false};
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname.replace('/api/v1','');
    if(request.method()!=='GET') writes.push(path);
    if(path==='/auth/me') return route.fulfill({json:{user_id:'a0000000-0000-4000-8000-000000000001',username:'owner-test',display_name:'مدیر آزمون',is_owner:true,permissions:[],csrf_token:'e'.repeat(64)}});
    if(path.endsWith('/current')||path.endsWith('/previous')) return route.fulfill({json:null});
    if(path.endsWith('/prepare')) {expect(request.headers()['x-csrf-token']).toBe('e'.repeat(64));expect(request.postDataJSON().confirmed).toBe(true);return route.fulfill({json:snapshot});}
    if(path.endsWith('/preview')) return route.fulfill({json:{snapshot,source_current:true,data:{schema_version:4,products:[{id:'a0000000-0000-4000-8000-000000000004',sku:'TEST',name:'کالای آزمون',category_path:['خانه'],price_rial:null,availability_status:'موجود',images:[],video:null}],brands:[],categories:[],campaigns:[],credit_partners:[{id:'c0000000-0000-4000-8000-000000000001',name:'همکار اعتبار آزمون',description:'شرایط بررسی‌شده؛ صرفاً آزمون',image:null}]}}});
    return route.fulfill({json:{items:[],total:0,offset:0,limit:25}});
  });
  await page.goto('/#/publication');
  await page.getByRole('button',{name:'بررسی تغییرات برای نمایش',exact:true}).click();
  const preview=page.locator('[aria-label="مرور تغییرات قبل از انتشار"]');
  await expect(preview).toContainText('۱ همکار خرید اعتباری');
  await expect(preview).toContainText('همکار اعتبار آزمون');
  await expect(preview).toContainText('شرایط بررسی‌شده؛ صرفاً آزمون');
  await expect(preview.getByRole('button',{name:'انتشار در کاتالوگ',exact:true})).toBeEnabled();
  expect(writes).toEqual(['/admin/snapshots/prepare']);
});
