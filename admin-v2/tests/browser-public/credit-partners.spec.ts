import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const seeds = JSON.parse(readFileSync(new URL('../../../shared/credit-partners/partners.json', import.meta.url), 'utf8')) as Array<{name:string}>;

async function fixture(page: import('@playwright/test').Page) {
  const product={id:'a0000000-0000-4000-8000-000000000001',sku:'0001',name:'کالای آزمون',brand_id:null,brand_name:null,category_id:null,category_path:[],availability_status:'موجود',price_rial:null,price_business_date:null,description:null,specifications:{},tags:[],images:[],video:null};
  const partners=seeds.map((item,index)=>({id:`c0000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,name:item.name,description:index===0?'توضیح تأییدشده برای آزمون':null,image:null}));
  const data={schema_version:4,products:[product],brands:[],categories:[],campaigns:[],credit_partners:partners};
  await page.route('**/api/v1/**', route=>{
    const path=new URL(route.request().url()).pathname;
    const body=JSON.stringify(data),hash=createHash('sha256').update(body).digest('hex'),version='v1-'+hash;
    if(path.endsWith('/current'))return route.fulfill({json:{format_version:1,version,data_sha256:hash,product_count:1,activated_at:'2026-12-02T00:00:00Z',revision:'a'.repeat(64),data_url:`/api/v1/catalog/versions/${version}/data.json`}});
    if(path.endsWith('/data.json'))return route.fulfill({contentType:'application/json',body});
    return route.fulfill({status:204});
  });
  return data;
}
for(const width of [320,375,768,1440]) for(const theme of ['light','dark'] as const) test(`published credit partners ${width}px ${theme}`,async({page})=>{
  await fixture(page);await page.setViewportSize({width,height:1000});await page.emulateMedia({colorScheme:theme});
  await page.goto('/');
  await expect(page.locator('#creditPartners .credit-tile')).toHaveCount(11);
  await expect(page.locator('#festivalStrip')).toBeHidden();
  const opener=width<=900?page.locator('.credit-mobile-entry'):page.locator('.credit-header-link');
  await expect(opener).toBeVisible(); await opener.click();
  const dialog=page.getByRole('dialog',{name:'همکاران خرید اعتباری'});await expect(dialog).toBeVisible();
  await expect(dialog.locator('.credit-tile')).toHaveCount(11);
  await dialog.getByRole('button',{name:'راهنمای خرید با بلو بانک',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'بلو بانک',exact:true})).toBeVisible();
  await expect(page.locator('.credit-description')).toHaveText('توضیح تأییدشده برای آزمون');
  await expect(page.getByRole('link',{name:'شعب و محل خرید',exact:true}).last()).toHaveAttribute('href','/branches/');
  await expect(page.getByRole('link',{name:'امور مشتریان · داخلی ۲'})).toHaveAttribute('href','tel:0214170300;ext=2');
  const audit=await new AxeBuilder({page}).include('.credit-partner-dialog').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(audit.violations.map(item=>({id:item.id,targets:item.nodes.map(node=>node.target)}))).toEqual([]);
  await page.keyboard.press('Escape');await expect(page.locator('#creditPartnerDialog')).not.toBeVisible();await expect(opener).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.screenshot({path:`../.artifacts/credit-partners/public-${width}-${theme}.png`,fullPage:true});
});
test('no seed leakage in an old publication and no stale partners after refresh',async({page})=>{
  const data=await fixture(page);data.credit_partners=[];await page.goto('/');
  await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
  await expect(page.locator('#creditPartners')).toBeHidden();await expect(page.locator('.credit-mobile-entry')).toBeHidden();
  data.credit_partners=seeds.slice(0,1).map(item=>({id:'c0000000-0000-4000-8000-000000000001',name:item.name,description:null,image:null}));
  await page.locator('#retrySnapshot').click();await expect(page.locator('#creditPartners .credit-tile')).toHaveCount(1);
  data.credit_partners=[];await page.locator('#retrySnapshot').click();await expect(page.locator('#creditPartners')).toBeHidden();
});
test('opening a credit partner preserves category, subcategory and product search',async({page})=>{
  const data=await fixture(page);
  const root='b0000000-0000-4000-8000-000000000001',child='b0000000-0000-4000-8000-000000000002';
  Object.assign(data,{categories:[
    {id:root,parent_id:null,name:'لوازم خانگی',slug:'home',level:1,sort_order:0,path:['لوازم خانگی'],product_count:1,thumbnail:null},
    {id:child,parent_id:root,name:'یخچال',slug:'fridge',level:2,sort_order:0,path:['لوازم خانگی','یخچال'],product_count:1,thumbnail:null},
  ]});
  Object.assign(data.products[0],{category_id:child,category_path:['لوازم خانگی','یخچال']});
  await page.goto('/');
  await page.locator(`.category-card[data-category="${root}"]`).click();
  await page.locator(`.subcategory-card[data-category="${child}"]`).click();
  await expect(page.locator('#activeFilters')).toContainText('یخچال');
  const breadcrumbs=await page.locator('.category-breadcrumbs').textContent();
  await page.locator('.credit-header-link').click();
  await page.getByRole('dialog').getByRole('button',{name:'راهنمای خرید با بلو بانک',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.category-breadcrumbs')).toHaveText(breadcrumbs!);
  await expect(page.locator('#activeFilters')).toContainText('یخچال');
  await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
  // Existing search is global and intentionally clears category selection.
  // Wait for that established state before checking that the new dialog preserves it.
  await page.locator('#searchInput').fill('0001');
  await expect(page.locator('#activeFilters')).toContainText('0001');
  const filters=await page.locator('#activeFilters').textContent();
  await page.locator('.credit-header-link').click();await page.keyboard.press('Escape');
  await expect(page.locator('#searchInput')).toHaveValue('0001');
  await expect(page.locator('#activeFilters')).toHaveText(filters!);
  await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
});
