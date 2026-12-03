/** Real native PHP responses consumed by the unchanged public JS client. Synthetic fixture only. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createSnapshotClient } from '../../shared/catalog-client/snapshots.mjs';

const [php, root, publicRoot] = process.argv.slice(2);
const bridge = fileURLToPath(new URL('./bridge.php', import.meta.url));
const calls = [];
const client = createSnapshotClient({origin:'https://catalog.example.test', apiBaseUrl:'/api/v1', cryptoImpl:webcrypto,
  fetchImpl:async (url, options) => {
    const path = new URL(url).pathname;
    calls.push(path);
    const output = spawnSync(php,['-n',bridge],{encoding:'utf8',maxBuffer:8*1024*1024,input:JSON.stringify({root,web_root:publicRoot,method:options.method,path,headers:Object.fromEntries(Object.entries(options.headers??{}).map(([key,value])=>[key.toLowerCase(),value]))})});
    if(output.status!==0) throw new Error('Native PHP bridge failed');
    const value=JSON.parse(output.stdout);
    return new Response(value.status===304?null:Buffer.from(value.body64,'base64'),{status:value.status,headers:value.headers});
  },
});
const first=await client.refresh();
assert.equal(first.changed,true);
assert.equal(first.value.data.products[0].sku,'0001');
assert.equal(first.value.data.products[0].price_rial,'9000000000000000011');
assert.deepEqual(first.value.data.products[0].category_path,['خانه','یخچال']);
assert.equal(first.value.data.schema_version,4);
assert.equal(first.value.data.credit_partners[0].name,'همکار تست');
const second=await client.refresh();
assert.equal(second.changed,false);
assert.equal(calls.filter(path=>path.endsWith('/data.json')).length,1);
console.log('Unchanged JS client accepted native PHP V4, taxonomy, BIGINT money and ETag/304.');
