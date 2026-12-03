<?php
declare(strict_types=1);
namespace XPoint;

/** Frozen preview/apply/archival rollback. SQL and audit share one serialized transaction. */
final class ImportService
{
    private \Closure $clock;
    public function __construct(private readonly \PDO $db,private readonly AuthService $auth,private readonly CatalogService $catalog,private readonly PrivateWriter $store,?callable $clock=null) { $this->clock=$clock===null ? static fn():\DateTimeImmutable=>new \DateTimeImmutable('now',new \DateTimeZone('UTC')) : \Closure::fromCallable($clock); }
    private function query(string $sql,array $params=[]):\PDOStatement { $q=$this->db->prepare($sql); $q->execute($params); return $q; }
    private function now():string { return ($this->clock)()->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'); }
    private function today():string { return ($this->clock)()->setTimezone(new \DateTimeZone('Asia/Tehran'))->format('Y-m-d'); }
    private function anyImport(string $token,bool $history=false):array { $actor=$this->auth->authenticate($token); if(!array_filter($actor['permissions'],static fn(string $p):bool=>str_starts_with($p,'imports.')) && !($history && in_array('audit.view',$actor['permissions'],true))) throw new ApiError(403,'اجازه ورود فایل ندارید.'); return $actor; }
    public static function permission(string $mode):string { return match($mode) { 'add'=>'imports.add','prices','combined'=>'imports.prices','inventory'=>'imports.inventory','categories'=>'imports.categories',default=>throw new ApiError(422,'حالت فایل معتبر نیست.') }; }
    private function authorize(string $token,array $options):array
    {
        $actor=$this->auth->requirePermission($token,self::permission($options['mode']));
        if($options['mode']==='combined' && ($options['inventory_policy'] ?? null)!==null) $this->auth->requirePermission($token,'imports.inventory');
        if(($options['inventory_policy'] ?? null)==='complete_snapshot' && !$actor['is_owner']) throw new ApiError(403,'جایگزینی کامل موجودی فقط در اختیار مدیرکل است.');
        if(($options['branch_id'] ?? null)!==null) throw new ApiError(503,'ورود موجودی شعبه تا تکمیل انتقال ماژول شعب فعال نیست؛ موجودی مستقل ستاد قابل ورود است.');
        return $actor;
    }
    private function taxonomy():array { $tree=new CategoryTree($this->query('SELECT * FROM xp_categories ORDER BY id LIMIT 5001')->fetchAll(\PDO::FETCH_ASSOC)); $paths=[]; foreach($tree->rows as $id=>$row) if($tree->enabled($id)) $paths[$id]=$tree->names($id); return [$paths,CatalogInput::fingerprint($tree->rows)]; }
    private function load(array $skus):array
    {
        $states=[];
        foreach(array_chunk(array_values(array_unique($skus)),300) as $chunk) {
            if(!$chunk) continue; $products=$this->query('SELECT * FROM xp_products WHERE sku IN ('.implode(',',array_fill(0,count($chunk),'?')).')',$chunk)->fetchAll(\PDO::FETCH_ASSOC); $ids=array_column($products,'id'); if(!$ids) continue;
            $marks=implode(',',array_fill(0,count($ids),'?')); $prices=[]; foreach($this->query('SELECT id,product_id,amount_rial,source,source_amount,source_currency,business_date,valid_from,valid_to,import_batch_id FROM xp_product_prices WHERE valid_to IS NULL AND product_id IN ('.$marks.')',$ids)->fetchAll(\PDO::FETCH_ASSOC) as $price) { $id=$price['product_id']; unset($price['product_id']); $price['amount_rial']=(string)$price['amount_rial']; $price['source_amount']=$price['source_amount']===null ? null : (string)$price['source_amount']; $prices[$id]=$price; }
            $inventory=[]; foreach($this->query('SELECT * FROM xp_hq_inventory WHERE product_id IN ('.$marks.')',$ids)->fetchAll(\PDO::FETCH_ASSOC) as $stock) { $id=$stock['product_id']; unset($stock['product_id']); $stock['quantity']=$stock['quantity']===null ? null : (int)$stock['quantity']; $stock['manual_override']=(bool)$stock['manual_override']; $inventory[$id]=$stock; }
            foreach($products as $product) { $product['is_draft']=(bool)$product['is_draft']; $product['revision_no']=(int)$product['revision_no']; foreach(['specifications','source_data'] as $field) $product[$field]=json_decode($product[$field],false,32,JSON_THROW_ON_ERROR); $states[$product['sku']]=['product'=>$product,'price'=>$prices[$product['id']] ?? null,'inventory'=>$inventory[$product['id']] ?? null]; }
        }
        return $states;
    }
    private function state(string $sku):?array { return $this->load([$sku])[$sku] ?? null; }
    private function projections(array $states,array $paths):array { $out=[]; foreach($states as $sku=>$state) { $p=$state['product']; $out[$sku]=['archived'=>$p['archived_at']!==null,'price_rial'=>$state['price']['amount_rial'] ?? null,'price_business_date'=>$state['price']['business_date'] ?? null,'quantity'=>$state['inventory']['quantity'] ?? null,'availability'=>$p['availability_status'],'visibility_override'=>$p['visibility_override'],'category_path'=>$paths[$p['category_id'] ?? ''] ?? []]; } return $out; }
    private function audit(array $actor,string $action,string $type,string $id,mixed $before,mixed $after):void { $this->query('INSERT INTO xp_catalog_audit (id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at) VALUES (?,?,?,?,?,?,?,?)',[AuthProtocol::uuid(),$actor['user_id'],$action,$type,$id,$before===null ? null : CatalogInput::json($before),$after===null ? null : CatalogInput::json($after),$this->now()]); }
    private function batch(string $id):array { $row=$this->query('SELECT * FROM xp_import_batches WHERE id=?',[CatalogInput::uuid($id)])->fetch(\PDO::FETCH_ASSOC); if(!$row) throw new ApiError(404,'فایل واردشده پیدا نشد.'); foreach(['scope_json','mapping_json','summary_json'] as $field) $row[$field]=json_decode($row[$field],true,32,JSON_THROW_ON_ERROR); return $row; }
    private function view(array $row):array { unset($row['source_key']); return $row; }
    private function readable(string $token,string $id,bool $write=false):array
    {
        $actor=$this->anyImport($token,true); $batch=$this->batch($id); if($batch['created_by_id']!==$actor['user_id'] && !in_array('audit.view',$actor['permissions'],true)) throw new ApiError(403,'اجازه مشاهده فایل شخص دیگر را ندارید.');
        if($write) { $this->authorize($token,['mode'=>$batch['mode']]+$batch['scope_json']); if($batch['created_by_id']!==$actor['user_id'] && !$actor['is_owner']) throw new ApiError(403,'فقط مدیرکل می‌تواند فایل شخص دیگری را اعمال یا برگشت دهد.'); }
        return [$batch,$actor];
    }
    private function rows(string $id):array { $rows=$this->query('SELECT * FROM xp_import_rows WHERE batch_id=? ORDER BY `row_number`',[$id])->fetchAll(\PDO::FETCH_ASSOC); foreach($rows as &$row) { $row['row_number']=(int)$row['row_number']; foreach(['raw_data','normalized_data','errors','before_data','after_data'] as $field) $row[$field]=$row[$field]===null ? null : json_decode($row[$field],false,32,JSON_THROW_ON_ERROR); $row['normalized_data']=(array)$row['normalized_data']; $row['normalized_data']['changes']=(array)$row['normalized_data']['changes']; } unset($row); return $rows; }
    public function inspect(string $token,string $bytes,string $filename,?string $sheet=null):array { $this->anyImport($token); return (new SpreadsheetReader())->inspect($bytes,$filename,$sheet); }
    public function stage(string $token,string $bytes,string $filename,array $options,?array $templateReference=null):array
    {
        $options=ImportPlan::options($options); $this->authorize($token,$options); $table=(new SpreadsheetReader())->read($bytes,$filename,$options['sheet_name'] ?? null); $options=ImportPlan::options($options,$table['headers']);
        $extension=strtolower(pathinfo($filename,PATHINFO_EXTENSION)); $checksum=hash('sha256',$bytes); $source='imports/'.$checksum.'.'.$extension; $this->store->immutable($source,$bytes);
        $id=$this->catalog->write($token,self::permission($options['mode']),function(array $actor) use($token,$options,$table,$filename,$checksum,$source,$templateReference):string {
            $this->authorize($token,$options); $skus=$options['snapshot_scope_skus']; foreach($table['rows'] as $row) try { $skus[]=ImportNumber::sku($row['values'][$options['mapping']['sku']] ?? null); } catch(ApiError) {}
            if($templateReference!==null) { CatalogInput::keys($templateReference,['id','revision']); $template=$this->query('SELECT * FROM xp_import_templates WHERE id=?',[CatalogInput::uuid($templateReference['id'] ?? null)])->fetch(\PDO::FETCH_ASSOC); if(!$template || (bool)$template['is_archived'] || (!$actor['is_owner'] && $template['created_by_id']!==$actor['user_id'] && !(bool)$template['is_shared'])) throw new ApiError(409,'قالب دیگر فعال یا قابل‌استفاده نیست.'); CatalogInput::revision($templateReference['revision'] ?? null,TemplateService::revision($template)); $configuration=json_decode($template['configuration'],true,16,JSON_THROW_ON_ERROR); $used=[]; foreach(['mode','mapping','currency','inventory_policy','sheet_name'] as $key) $used[$key]=$options[$key] ?? null; if(CatalogInput::fingerprint($used)!==CatalogInput::fingerprint($configuration)) throw new ApiError(409,'تنظیمات قالب تغییر کرده است.'); }
            [$paths,$taxonomy]=$this->taxonomy(); $states=$this->load($skus); $plan=ImportPlan::build($table,$options,$this->projections($states,$paths),$paths,$actor['is_owner'],$this->today());
            $scope=['branch_id'=>null,'price_date'=>$options['price_date'] ?? null,'inventory_policy'=>$options['inventory_policy'],'snapshot_scope_skus'=>$options['snapshot_scope_skus'],'snapshot_confirmed'=>$options['snapshot_confirmed'],'taxonomy_digest'=>$taxonomy]; $summary=['add'=>0,'update'=>0,'unchanged'=>0,'skipped'=>0,'error'=>0]; $frozen=[];
            if($templateReference!==null) $scope['template_reference']=$templateReference;
            foreach($plan as $row) { $summary[$row['action']]++; $frozen[]=['sku'=>$row['sku'],'action'=>$row['action'],'normalized_data'=>['source_row'=>$row['source_row'],'changes'=>(object)$row['changes'],'warnings'=>$row['warnings'],'category_suggestions'=>$row['category_suggestions']],'before_data'=>$states[$row['sku'] ?? ''] ?? null,'errors'=>$row['errors'],'raw_data'=>$row['raw_data']]; }
            $summary['preview_digest']=CatalogInput::fingerprint(['scope'=>$scope,'rows'=>$frozen]); $id=AuthProtocol::uuid(); $safe=mb_substr(basename(str_replace('\\','/',$filename)),0,255); $now=$this->now();
            $this->query('INSERT INTO xp_import_batches (id,mode,status,original_filename,source_key,file_checksum,currency_unit,mapping_json,scope_json,summary_json,created_by_id,created_at) VALUES (?,?,\'previewed\',?,?,?,?,?,?,?,?,?)',[$id,$options['mode'],$safe,$source,$checksum,$options['currency'],CatalogInput::json($options['mapping']),CatalogInput::json($scope),CatalogInput::json($summary),$actor['user_id'],$now]);
            foreach($frozen as $index=>$row) $this->query('INSERT INTO xp_import_rows (batch_id,`row_number`,sku,action,raw_data,normalized_data,errors,before_data) VALUES (?,?,?,?,?,?,?,?)',[$id,$index+1,$row['sku'],$row['action'],CatalogInput::json($row['raw_data']),CatalogInput::json($row['normalized_data']),CatalogInput::json($row['errors']),$row['before_data']===null ? null : CatalogInput::json($row['before_data'])]);
            $this->audit($actor,'imports.previewed','import_batch',$id,null,$summary); return $id;
        },false);
        return $this->detail($token,$id);
    }
    public function history(string $token,int $offset=0,int $limit=25):array
    {
        $actor=$this->anyImport($token,true); CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100); $params=[]; $where=''; if(!in_array('audit.view',$actor['permissions'],true)) { $where=' WHERE created_by_id=?'; $params[]=$actor['user_id']; }
        $total=(int)$this->query('SELECT COUNT(*) FROM xp_import_batches'.$where,$params)->fetchColumn(); $ids=$this->query('SELECT id FROM xp_import_batches'.$where.' ORDER BY created_at DESC,id DESC LIMIT '.$limit.' OFFSET '.$offset,$params)->fetchAll(\PDO::FETCH_COLUMN); $items=array_map(fn(string $id):array=>$this->view($this->batch($id)),$ids); return compact('items','total','offset','limit');
    }
    public function detail(string $token,string $id,int $offset=0,int $limit=100):array
    {
        [$batch]=$this->readable($token,$id); CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100);
        $total=(int)$this->query('SELECT COUNT(*) FROM xp_import_rows WHERE batch_id=?',[$id])->fetchColumn(); $rows=$this->query('SELECT `row_number`,sku,action,normalized_data,errors,before_data,after_data,applied_at FROM xp_import_rows WHERE batch_id=? ORDER BY `row_number` LIMIT '.$limit.' OFFSET '.$offset,[$id])->fetchAll(\PDO::FETCH_ASSOC);
        foreach($rows as &$row) { $row['row_number']=(int)$row['row_number']; foreach(['normalized_data','errors','before_data','after_data'] as $key) $row[$key]=$row[$key]===null ? null : json_decode($row[$key],false,32,JSON_THROW_ON_ERROR); } unset($row);
        return ['batch'=>$this->view($batch),'items'=>$rows,'total'=>$total,'offset'=>$offset,'limit'=>$limit,'can_apply'=>$batch['status']==='previewed' && ($batch['summary_json']['error'] ?? 1)===0];
    }
    private function unchanged(mixed $before,mixed $after):void { if(CatalogInput::fingerprint($before)!==CatalogInput::fingerprint($after)) throw new ApiError(409,'اطلاعات پس از پیش‌نمایش یا اعمال تغییر کرده است؛ پیش‌نمایش تازه بگیرید.'); }
    public function apply(string $token,string $id,array $payload):array
    {
        CatalogInput::keys($payload,['preview_digest','confirmed','snapshot_confirmed']); CatalogInput::confirmed($payload); [$batch]=$this->readable($token,$id,true);
        return $this->catalog->write($token,self::permission($batch['mode']),function(array $actor) use($token,$id,$payload):array {
            [$batch]=$this->readable($token,$id,true); if($batch['status']==='applied') return $this->view($batch); if($batch['status']!=='previewed') throw new ApiError(409,'این فایل قابل اعمال نیست.'); CatalogInput::revision($payload['preview_digest'] ?? null,$batch['summary_json']['preview_digest']);
            if(($batch['summary_json']['error'] ?? 1)!==0) throw new ApiError(409,'تا اصلاح تمام خطاها هیچ ردیفی اعمال نمی‌شود.');
            if(($batch['scope_json']['inventory_policy'] ?? null)==='complete_snapshot' && ($payload['snapshot_confirmed'] ?? null)!==true) throw new ApiError(403,'محدوده جایگزینی کامل موجودی باید دوباره تأیید شود.');
            [$paths,$taxonomy]=$this->taxonomy(); if(in_array($batch['mode'],['add','categories'],true) && $taxonomy!==$batch['scope_json']['taxonomy_digest']) throw new ApiError(409,'ساختار دسته‌ها تغییر کرده؛ پیش‌نمایش تازه بگیرید.');
            $allRows=$this->rows($id); $frozen=[]; foreach($allRows as $r) { $normalized=$r['normalized_data']; $normalized['changes']=(object)$normalized['changes']; $frozen[]=['sku'=>$r['sku'],'action'=>$r['action'],'normalized_data'=>$normalized,'before_data'=>$r['before_data'],'errors'=>$r['errors'],'raw_data'=>$r['raw_data']]; }
            if(!hash_equals($batch['summary_json']['preview_digest'],CatalogInput::fingerprint(['scope'=>$batch['scope_json'],'rows'=>$frozen]))) throw new ApiError(409,'اطلاعات ذخیره‌شده با پیش‌نمایش تأییدشده تطبیق ندارد.');
            $rows=array_values(array_filter($allRows,static fn(array $r):bool=>in_array($r['action'],['add','update'],true))); $current=$this->load(array_column($rows,'sku'));
            foreach($rows as $row) $this->unchanged($row['before_data'],$current[$row['sku']] ?? null); $now=$this->now();
            $pathIds=[]; foreach($paths as $categoryId=>$path) $pathIds[CatalogInput::json($path)]=$categoryId;
            foreach($rows as $row) {
                $changes=$row['normalized_data']['changes']; $sku=$row['sku']; $state=$current[$sku] ?? null;
                if($row['action']==='add') {
                    $brand=null; if(($changes['brand'] ?? '')!=='') { $brandKey=CatalogInput::brandKey($changes['brand']); $brand=$this->query('SELECT id FROM xp_brands WHERE name_key=?',[$brandKey])->fetchColumn(); if($brand===false) { $brand=AuthProtocol::uuid(); $this->query('INSERT INTO xp_brands (id,name,name_key,is_enabled,updated_at) VALUES (?,?,?,1,?)',[$brand,$changes['brand'],$brandKey,$now]); } }
                    $productId=AuthProtocol::uuid(); $category=isset($changes['category_path']) ? ($pathIds[CatalogInput::json($changes['category_path'])] ?? throw new ApiError(409,'مسیر دسته تغییر کرده است.')) : null;
                    $this->query('INSERT INTO xp_products (id,sku,name,brand_id,category_id,description,specifications,availability_status,visibility_override,is_draft,updated_at,last_import_batch_id,source_data) VALUES (?,?,?,?,?,?,\'{}\',\'عدم نمایش\',\'hidden\',1,?,?,?)',[$productId,$sku,$changes['name'],$brand,$category,$changes['description'] ?? null,$now,$id,CatalogInput::json($row['raw_data'])]);
                    $this->query('INSERT INTO xp_hq_inventory (product_id,quantity,availability_status,manual_override,import_batch_id) VALUES (?,NULL,\'عدم نمایش\',0,?)',[$productId,$id]);
                } else $productId=$state['product']['id'];
                if(isset($changes['category_path'])) { $category=$pathIds[CatalogInput::json($changes['category_path'])] ?? throw new ApiError(409,'مسیر دسته تغییر کرده است.'); $this->query('UPDATE xp_products SET category_id=? WHERE id=?',[$category,$productId]); }
                if(isset($changes['price_rial'])) {
                    CatalogInput::date($batch['scope_json']['price_date'],$this->today(),$state['price']['business_date'] ?? null); $this->query('UPDATE xp_product_prices SET valid_to=? WHERE product_id=? AND valid_to IS NULL',[$now,$productId]); $amount=(string)$changes['price_rial'];
                    $this->query('INSERT INTO xp_product_prices (id,product_id,amount_rial,source,source_amount,source_currency,business_date,valid_from,import_batch_id) VALUES (?,?,?,\'daily_import\',?,?,?,?,?)',[AuthProtocol::uuid(),$productId,$amount,$batch['currency_unit']==='toman' ? bcdiv($amount,'10',0) : $amount,$batch['currency_unit'],$batch['scope_json']['price_date'],$now,$id]);
                }
                if(array_key_exists('quantity',$changes) || array_key_exists('availability',$changes)) {
                    $stock=$state['inventory'] ?? null; $quantity=$changes['quantity'] ?? ($stock['quantity'] ?? null); $status=$changes['availability'] ?? ($stock['availability_status'] ?? 'عدم نمایش');
                    $exists=$this->query('SELECT product_id FROM xp_hq_inventory WHERE product_id=?',[$productId])->fetchColumn();
                    if($exists!==false) $this->query('UPDATE xp_hq_inventory SET quantity=?,availability_status=?,import_batch_id=? WHERE product_id=?',[$quantity,$status,$id,$productId]); else $this->query('INSERT INTO xp_hq_inventory (product_id,quantity,availability_status,manual_override,import_batch_id) VALUES (?,?,?,0,?)',[$productId,$quantity,$status,$id]);
                    if(isset($changes['availability'])) $this->query('UPDATE xp_products SET availability_status=? WHERE id=?',[$status,$productId]);
                }
                $this->query('UPDATE xp_products SET updated_at=?,revision_no=revision_no+1,last_import_batch_id=? WHERE id=?',[$now,$id,$productId]); $after=$this->state($sku); $this->query('UPDATE xp_import_rows SET after_data=?,applied_at=? WHERE batch_id=? AND `row_number`=?',[CatalogInput::json($after),$now,$id,$row['row_number']]); $this->audit($actor,'imports.product_applied','product',$productId,$row['before_data'],$after);
            }
            $this->query('UPDATE xp_import_batches SET status=\'applied\',applied_at=? WHERE id=?',[$now,$id]); $this->audit($actor,'imports.applied','import_batch',$id,null,$batch['summary_json']); return $this->view($this->batch($id));
        });
    }
    public function rollback(string $token,string $id,array $payload):array
    {
        CatalogInput::keys($payload,['confirmed']); CatalogInput::confirmed($payload); [$batch]=$this->readable($token,$id,true);
        return $this->catalog->write($token,self::permission($batch['mode']),function(array $actor) use($token,$id):array {
            [$batch]=$this->readable($token,$id,true); if($batch['status']==='rolled_back') return $this->view($batch); if($batch['status']!=='applied') throw new ApiError(409,'فقط فایل اعمال‌شده قابل برگشت است.');
            $rows=array_values(array_filter($this->rows($id),static fn(array $r):bool=>$r['applied_at']!==null)); $current=$this->load(array_column($rows,'sku')); foreach($rows as $row) $this->unchanged($row['after_data'],$current[$row['sku']] ?? null); $now=$this->now();
            foreach($rows as $row) {
                $sku=$row['sku']; $state=$current[$sku]; $productId=$state['product']['id']; $before=$row['before_data']===null ? null : (array)$row['before_data']; if($before!==null) { $before['product']=(array)$before['product']; if($before['price']!==null) $before['price']=(array)$before['price']; if($before['inventory']!==null) $before['inventory']=(array)$before['inventory']; } $changes=$row['normalized_data']['changes'];
                if($before===null) { $this->query('UPDATE xp_products SET archived_at=?,is_draft=1,availability_status=\'عدم نمایش\',visibility_override=\'hidden\',updated_at=?,revision_no=revision_no+1 WHERE id=?',[$now,$now,$productId]); $this->query('UPDATE xp_hq_inventory SET availability_status=\'عدم نمایش\' WHERE product_id=?',[$productId]); }
                else {
                    $p=$before['product']; $this->query('UPDATE xp_products SET name=?,brand_id=?,category_id=?,description=?,specifications=?,availability_status=?,visibility_override=?,is_draft=?,archived_at=?,updated_at=?,revision_no=revision_no+1,last_import_batch_id=?,source_data=? WHERE id=?',[$p['name'],$p['brand_id'],$p['category_id'],$p['description'],CatalogInput::json($p['specifications']),$p['availability_status'],$p['visibility_override'],(int)$p['is_draft'],$p['archived_at'],$now,$p['last_import_batch_id'],CatalogInput::json($p['source_data']),$productId]);
                    if(isset($changes['price_rial'])) { $this->query('UPDATE xp_product_prices SET valid_to=? WHERE product_id=? AND valid_to IS NULL',[$now,$productId]); if($before['price']!==null) { $old=$before['price']; $this->query('INSERT INTO xp_product_prices (id,product_id,amount_rial,source,source_amount,source_currency,business_date,valid_from,import_batch_id) VALUES (?,?,?,?,?,?,?,?,?)',[AuthProtocol::uuid(),$productId,$old['amount_rial'],'rollback:'.$id,$old['source_amount'],$old['source_currency'],$old['business_date'],$now,$id]); } }
                    if($before['inventory']===null) $this->query('DELETE FROM xp_hq_inventory WHERE product_id=?',[$productId]); else { $old=$before['inventory']; $this->query('UPDATE xp_hq_inventory SET quantity=?,availability_status=?,manual_override=?,import_batch_id=? WHERE product_id=?',[$old['quantity'],$old['availability_status'],(int)$old['manual_override'],$old['import_batch_id'],$productId]); }
                }
                $this->audit($actor,'imports.product_rolled_back','product',$productId,$row['after_data'],$this->state($sku));
            }
            $this->query('UPDATE xp_import_batches SET status=\'rolled_back\',rolled_back_at=? WHERE id=?',[$now,$id]); $this->audit($actor,'imports.rolled_back','import_batch',$id,null,null); return $this->view($this->batch($id));
        });
    }
    public function source(string $token,string $id):string { [$batch]=$this->readable($token,$id); $bytes=$this->store->read($batch['source_key'],SpreadsheetReader::MAX_UPLOAD); if(!hash_equals(hash('sha256',$bytes),$batch['file_checksum'])) throw new ApiError(503,'فایل اصلی با checksum تطبیق ندارد.'); return $bytes; }
    public function sourceAttachment(string $token,string $id):array { [$batch]=$this->readable($token,$id); $extension=strtolower(pathinfo($batch['source_key'],PATHINFO_EXTENSION)); if(!in_array($extension,['csv','xlsx'],true)) throw new ApiError(503,'نوع فایل اصلی معتبر نیست.'); return ['bytes'=>$this->source($token,$id),'filename'=>'import-'.CatalogInput::uuid($id).'.'.$extension,'content_type'=>$extension==='csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']; }
    public function report(string $token,string $id):string
    {
        $this->readable($token,$id); $stream=fopen('php://temp/maxmemory:1048576','w+b'); if($stream===false) throw new ApiError(503,'ساخت گزارش ممکن نیست.');
        try { fwrite($stream,"\xef\xbb\xbf"); fputcsv($stream,['ردیف','کد کالا','نتیجه','خطاها','هشدارها'],',','"',''); foreach($this->rows($id) as $row) { $errors=array_map(static fn(object $v):string=>$v->message,$row['errors']); $warnings=array_map(static fn(object $v):string=>$v->message,$row['normalized_data']['warnings']); fputcsv($stream,array_map([SpreadsheetReader::class,'csvCell'],[$row['normalized_data']['source_row'] ?? '',$row['sku'],$row['action'],implode(' | ',$errors),implode(' | ',$warnings)]),',','"',''); } rewind($stream); return stream_get_contents($stream); } finally { fclose($stream); }
    }
}
