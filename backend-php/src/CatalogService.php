<?php
declare(strict_types=1);
namespace XPoint;

/** Private administration. Every mutation is permission-rechecked, atomic and audited. */
final class CatalogService
{
    private const READ = ['products.manage','media.manage','imports.add','imports.prices','imports.inventory','imports.categories'];
    private \Closure $clock;
    public function __construct(private readonly \PDO $db, private readonly AuthService $auth, ?callable $clock = null)
    {
        $this->clock = $clock === null ? static fn(): \DateTimeImmutable => new \DateTimeImmutable('now', new \DateTimeZone('UTC')) : \Closure::fromCallable($clock);
    }
    private function query(string $sql, array $params = []): \PDOStatement { $s = $this->db->prepare($sql); $s->execute($params); return $s; }
    private function row(string $sql, array $params = []): ?array { $row = $this->query($sql, $params)->fetch(\PDO::FETCH_ASSOC); return $row === false ? null : $row; }
    private function now(): string { return ($this->clock)()->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'); }
    private function lock(): string { return $this->db->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : ''; }
    private function read(string $token, ?string $reference = null): array
    {
        $actor = $this->auth->authenticate($token);
        if (!array_intersect(self::READ, $actor['permissions']) && ($reference === null || !in_array($reference, $actor['permissions'], true))) throw new ApiError(403, 'اجازه مشاهده این بخش را ندارید.');
        return $actor;
    }
    /** Internal service boundary shared by tags/imports/publisher, never an HTTP callback. */
    public function write(string $token, string $permission, callable $operation, bool $sourceChanged=true): mixed
    {
        $this->auth->requirePermission($token, $permission);
        try {
            return Database::transaction($this->db, function () use ($token, $permission, $operation, $sourceChanged): mixed {
                if ($this->row('SELECT id FROM xp_catalog_mutex WHERE id=1' . $this->lock()) === null) throw new ApiError(503, 'قفل نوشتن کاتالوگ آماده نیست.');
                // Serialize publisher/import/manual writes with the same transactional singleton.
                // Lock the current session and actor before the final permission check.
                $session = $this->row('SELECT user_id FROM xp_user_sessions WHERE token_digest=?' . $this->lock(), [AuthProtocol::digest($token)]);
                if ($session !== null) $this->row('SELECT id FROM xp_users WHERE id=?' . $this->lock(), [$session['user_id']]);
                $actor = $this->auth->requirePermission($token, $permission);
                $result = $operation($actor);
                if($sourceChanged) $this->query('UPDATE xp_catalog_mutex SET generation=generation+1 WHERE id=1');
                return $result;
            });
        } catch (\PDOException $error) {
            $driver=$this->db->getAttribute(\PDO::ATTR_DRIVER_NAME);
            $duplicate=$driver==='mysql' ? (int)($error->errorInfo[1] ?? 0)===1062 : str_contains($error->errorInfo[2] ?? '', 'UNIQUE constraint failed:');
            if ($duplicate) throw new ApiError(409, 'کد، نام یا شناسه تکراری است.');
            throw $error;
        }
    }
    private function audit(array $actor, string $action, string $type, string $id, mixed $before, mixed $after): void
    {
        $this->query('INSERT INTO xp_catalog_audit (id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at) VALUES (?,?,?,?,?,?,?,?)', [AuthProtocol::uuid(),$actor['user_id'],$action,$type,$id,$before === null ? null : CatalogInput::json($before),$after === null ? null : CatalogInput::json($after),$this->now()]);
    }
    private function tree(): CategoryTree { return new CategoryTree($this->query('SELECT * FROM xp_categories ORDER BY id LIMIT 5001')->fetchAll(\PDO::FETCH_ASSOC)); }
    private function page(array $items, int $total, int $offset, int $limit): array { return compact('items','total','offset','limit'); }
    private function bounds(int $offset, int $limit): void { CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100); }
    private function references(array $fields, CategoryTree $tree): void
    {
        if (($fields['brand_id'] ?? null) !== null) { $brand = $this->row('SELECT is_enabled FROM xp_brands WHERE id=?', [$fields['brand_id']]); if (!$brand || !(bool) $brand['is_enabled']) throw new ApiError(400, 'برند پیدا نشد یا غیرفعال است.'); }
        if (($fields['category_id'] ?? null) !== null && !$tree->enabled($fields['category_id'])) throw new ApiError(400, 'دسته یا یکی از والدهایش غیرفعال یا نامعتبر است.');
    }
    private function productRow(string $id): array { return $this->row('SELECT * FROM xp_products WHERE id=?', [CatalogInput::uuid($id)]) ?? throw new ApiError(404, 'محصول پیدا نشد.'); }
    private function active(array $row): void { if ($row['archived_at'] !== null) throw new ApiError(409, 'کالای آرشیوشده ابتدا باید بازیابی شود.'); }
    private function state(string $id): array
    {
        $product = $this->productRow($id); $product['is_draft'] = (bool) $product['is_draft']; $product['revision_no'] = (int) $product['revision_no'];
        $product['specifications'] = json_decode($product['specifications'], false, 16, JSON_THROW_ON_ERROR); $product['source_data'] = json_decode($product['source_data'], false, 32, JSON_THROW_ON_ERROR);
        $price = $this->row('SELECT id,amount_rial,source,source_amount,source_currency,business_date,valid_from,valid_to FROM xp_product_prices WHERE product_id=? AND valid_to IS NULL', [$id]);
        if ($price) { $price['amount_rial'] = (string) $price['amount_rial']; $price['source_amount'] = $price['source_amount'] === null ? null : (string) $price['source_amount']; }
        $inventory = $this->row('SELECT quantity,availability_status,manual_override FROM xp_hq_inventory WHERE product_id=?', [$id]);
        if ($inventory) { $inventory['quantity'] = $inventory['quantity'] === null ? null : (int) $inventory['quantity']; $inventory['manual_override'] = (bool) $inventory['manual_override']; }
        return compact('product','price','inventory');
    }
    private function productView(string $id, ?CategoryTree $tree = null): array
    {
        $state = $this->state($id); $p = $state['product']; $tree ??= $this->tree(); $brand = $p['brand_id'] === null ? null : $this->row('SELECT name,is_enabled FROM xp_brands WHERE id=?', [$p['brand_id']]);
        $visible = !$p['is_draft'] && $p['archived_at'] === null && $p['visibility_override'] !== 'hidden' && $p['availability_status'] !== 'عدم نمایش' && ($brand === null || (bool) $brand['is_enabled']) && ($p['category_id'] === null || $tree->enabled($p['category_id']));
        $out = array_intersect_key($p, array_flip(['id','sku','name','brand_id','category_id','description','specifications','availability_status','visibility_override','is_draft','archived_at','updated_at']));
        return $out + ['brand_name'=>$brand['name'] ?? null,'category_path'=>$tree->names($p['category_id']),'public_visible'=>$visible,'current_price_rial'=>$state['price']['amount_rial'] ?? null,'price_business_date'=>$state['price']['business_date'] ?? null,'hq_quantity'=>$state['inventory']['quantity'] ?? null,'revision'=>CatalogInput::fingerprint($state)];
    }
    private function updateProduct(string $id, array $fields): void
    {
        CatalogInput::keys($fields, [...CatalogInput::PRODUCT_FIELDS,'archived_at','availability_status']);
        $parts = []; $values = [];
        foreach ($fields as $key => $value) { $parts[] = $key . '=?'; $values[] = $key === 'specifications' ? CatalogInput::json($value) : (is_bool($value) ? (int) $value : $value); }
        $parts[] = 'updated_at=?'; $values[] = $this->now(); $parts[] = 'revision_no=revision_no+1'; $values[] = $id;
        $this->query('UPDATE xp_products SET ' . implode(',', $parts) . ' WHERE id=?', $values);
    }
    public function getProduct(string $token, string $id): array { $this->read($token); return $this->productView($id); }
    public function listProducts(string $token, array $filters = []): array
    {
        $this->read($token); CatalogInput::keys($filters, ['offset','limit','q','category_id','brand_id','availability','archived','visibility','missing_price','missing_images','updated_since','latest_import']);
        $offset = $filters['offset'] ?? 0; $limit = $filters['limit'] ?? 25; $this->bounds($offset,$limit); $tree = $this->tree();
        $where = []; $params = []; $archived = $filters['archived'] ?? 'active'; $visibility = $filters['visibility'] ?? 'all';
        if (!in_array($archived,['active','archived','all'],true) || !in_array($visibility,['all','visible','hidden'],true)) CatalogInput::invalid();
        if ($archived !== 'all') $where[] = 'p.archived_at IS ' . ($archived === 'active' ? '' : 'NOT ') . 'NULL';
        $enabled = array_keys(array_filter($tree->rows, static fn(array $r): bool => $tree->enabled($r['id'])));
        if ($visibility !== 'all') {
            $visible = "p.is_draft=0 AND p.archived_at IS NULL AND p.visibility_override<>'hidden' AND p.availability_status<>'عدم نمایش' AND (p.brand_id IS NULL OR b.is_enabled=1) AND (p.category_id IS NULL";
            if ($enabled) { $visible .= ' OR p.category_id IN (' . implode(',',array_fill(0,count($enabled),'?')) . ')'; array_push($params,...$enabled); }
            $visible .= ')'; $where[] = ($visibility === 'hidden' ? 'NOT ' : '') . '(' . $visible . ')';
        }
        if (isset($filters['category_id'])) { $ids = $tree->descendants(CatalogInput::uuid($filters['category_id'])); $where[] = 'p.category_id IN (' . implode(',',array_fill(0,count($ids),'?')) . ')'; array_push($params,...$ids); }
        if (isset($filters['brand_id'])) { $where[] = 'p.brand_id=?'; $params[] = CatalogInput::uuid($filters['brand_id']); }
        if (isset($filters['availability'])) { if (!in_array($filters['availability'],CatalogInput::AVAILABILITY,true)) CatalogInput::invalid(); $where[]='p.availability_status=?'; $params[]=$filters['availability']; }
        if (isset($filters['q']) && $filters['q'] !== '') {
            $q = CatalogInput::text($filters['q'],160); $term = '%' . strtr(mb_strtolower(CatalogInput::digits($q)), ['!'=>'!!','%'=>'!%','_'=>'!_']) . '%';
            $search = "LOWER(p.name) LIKE ? ESCAPE '!' OR LOWER(p.sku) LIKE ? ESCAPE '!' OR LOWER(b.name) LIKE ? ESCAPE '!'"; array_push($params,$term,$term,$term);
            $matches = []; foreach ($tree->paths as $key=>$chain) if (mb_stripos(implode(' ',array_column($chain,'name')),$q) !== false) $matches[]=$key;
            if ($matches) { $search .= ' OR p.category_id IN (' . implode(',',array_fill(0,count($matches),'?')) . ')'; array_push($params,...$matches); } $where[]='(' . $search . ')';
        }
        foreach (['missing_price','missing_images','latest_import'] as $flag) if (isset($filters[$flag])) CatalogInput::boolean($filters[$flag]);
        if ($filters['missing_price'] ?? false) $where[]='pr.id IS NULL';
        if ($filters['missing_images'] ?? false) $where[]="NOT EXISTS (SELECT 1 FROM xp_product_media pm JOIN xp_media_assets ma ON ma.id=pm.media_id WHERE pm.product_id=p.id AND ma.kind='image' AND ma.content_type='image/webp')";
        if ($filters['latest_import'] ?? false) $where[]="p.last_import_batch_id=(SELECT ib.id FROM xp_import_batches ib WHERE ib.status='applied' ORDER BY ib.applied_at DESC,ib.id DESC LIMIT 1)";
        if (isset($filters['updated_since'])) { if (!is_string($filters['updated_since']) || !preg_match('/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+\-]\d{2}:\d{2})\z/D',$filters['updated_since'])) CatalogInput::invalid(); try { $date = new \DateTimeImmutable($filters['updated_since']); } catch (\Exception) { CatalogInput::invalid(); } $where[]='p.updated_at>=?'; $params[]=$date->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'); }
        $sql = ' FROM xp_products p LEFT JOIN xp_brands b ON b.id=p.brand_id LEFT JOIN xp_product_prices pr ON pr.product_id=p.id AND pr.valid_to IS NULL' . ($where ? ' WHERE ' . implode(' AND ',$where) : '');
        $total = (int) $this->query('SELECT COUNT(*)' . $sql,$params)->fetchColumn();
        $ids = $this->query('SELECT p.id' . $sql . ' ORDER BY p.updated_at DESC,p.id DESC LIMIT ' . $limit . ' OFFSET ' . $offset,$params)->fetchAll(\PDO::FETCH_COLUMN);
        return $this->page(array_map(fn(string $id): array=>$this->productView($id,$tree),$ids),$total,$offset,$limit);
    }
    public function createProduct(string $token, array $payload): array
    {
        CatalogInput::keys($payload,['sku',...CatalogInput::PRODUCT_FIELDS]); $sku=CatalogInput::sku($payload['sku'] ?? null);
        if (($payload['is_draft'] ?? true) !== true || ($payload['visibility_override'] ?? 'hidden') !== 'hidden') CatalogInput::invalid('محصول تازه فقط به شکل پیش‌نویس و عدم نمایش ایجاد می‌شود.');
        $fields = $payload; unset($fields['sku']); $fields=CatalogInput::productChanges($fields);
        if (!isset($fields['name'])) CatalogInput::invalid('نام محصول الزامی است.');
        return $this->write($token,'products.manage',function(array $actor) use ($sku,$fields): array {
            $tree=$this->tree(); $this->references($fields,$tree); $id=AuthProtocol::uuid();
            $this->query('INSERT INTO xp_products (id,sku,name,brand_id,category_id,description,specifications,availability_status,visibility_override,is_draft,updated_at,source_data) VALUES (?,?,?,?,?,?,?,\'عدم نمایش\',\'hidden\',1,?,?)',[$id,$sku,$fields['name'],$fields['brand_id'] ?? null,$fields['category_id'] ?? null,$fields['description'] ?? null,CatalogInput::json($fields['specifications'] ?? (object)[]),$this->now(),'{}']);
            // Parent INSERT is executed before inventory: no scalar-FK ordering ambiguity.
            $this->query('INSERT INTO xp_hq_inventory (product_id,quantity,availability_status,manual_override) VALUES (?,NULL,?,0)',[$id,'عدم نمایش']);
            $this->audit($actor,'products.created','product',$id,null,$this->state($id)); return $this->productView($id,$tree);
        });
    }
    public function patchProducts(string $token, array $payload): array
    {
        CatalogInput::keys($payload,['items','changes','confirmed']); CatalogInput::confirmed($payload);
        if (!isset($payload['items'],$payload['changes']) || !is_array($payload['items']) || !array_is_list($payload['items']) || count($payload['items'])<1 || count($payload['items'])>100 || !is_array($payload['changes'])) CatalogInput::invalid();
        $fields=CatalogInput::productChanges($payload['changes']); $seen=[];
        foreach($payload['items'] as $item) { if (!is_array($item)) CatalogInput::invalid(); CatalogInput::keys($item,['id','expected_revision']); $id=CatalogInput::uuid($item['id'] ?? null); if(isset($seen[$id])) CatalogInput::invalid('کالای تکراری در انتخاب گروهی است.'); $seen[$id]=true; }
        return $this->write($token,'products.manage',function(array $actor) use($payload,$fields): array {
            $tree=$this->tree(); $this->references($fields,$tree); $before=[];
            foreach($payload['items'] as $item) { $id=$item['id']; $before[$id]=$this->state($id); $this->active($before[$id]['product']); CatalogInput::revision($item['expected_revision'] ?? null,CatalogInput::fingerprint($before[$id])); }
            $result=[]; foreach($payload['items'] as $item) { $id=$item['id']; $this->updateProduct($id,$fields); $this->audit($actor,'products.updated','product',$id,$before[$id],$this->state($id)); $result[]=$this->productView($id,$tree); } return $result;
        });
    }
    public function patchProduct(string $token,string $id,array $payload): array
    {
        CatalogInput::keys($payload,[...CatalogInput::PRODUCT_FIELDS,'expected_revision','confirmed']); $fields=array_intersect_key($payload,array_flip(CatalogInput::PRODUCT_FIELDS));
        $sensitive=(bool) array_intersect(array_keys($fields),['is_draft','visibility_override']);
        return $this->patchProducts($token,['items'=>[['id'=>$id,'expected_revision'=>$payload['expected_revision'] ?? null]],'changes'=>$fields,'confirmed'=>($payload['confirmed'] ?? false) === true || !$sensitive])[0];
    }
    public function archiveProduct(string $token,string $id,array $payload): array
    {
        CatalogInput::keys($payload,['archived','expected_revision','confirmed']); CatalogInput::confirmed($payload); $archived=CatalogInput::boolean($payload['archived'] ?? null);
        return $this->write($token,'products.manage',function(array $actor) use($id,$payload,$archived): array {
            $before=$this->state($id); CatalogInput::revision($payload['expected_revision'] ?? null,CatalogInput::fingerprint($before));
            if (!$archived && $before['product']['archived_at'] === null) throw new ApiError(400,'این کالا آرشیو نشده است.');
            $fields=$archived ? ['archived_at'=>$before['product']['archived_at'] ?? $this->now()] : ['archived_at'=>null,'is_draft'=>true,'visibility_override'=>'hidden'];
            $this->updateProduct($id,$fields); $this->audit($actor,$archived ? 'products.archived' : 'products.restored','product',$id,$before,$this->state($id)); return $this->productView($id);
        });
    }
    public function changePrice(string $token,string $id,array $payload): array
    {
        CatalogInput::keys($payload,['expected_revision','amount','currency','business_date','confirmed','large_change_confirmed']); CatalogInput::confirmed($payload); [$source,$amount]=CatalogInput::amount($payload['amount'] ?? null,$payload['currency'] ?? null);
        return $this->write($token,'imports.prices',function(array $actor) use($id,$payload,$source,$amount): array {
            $before=$this->state($id); $this->active($before['product']); CatalogInput::revision($payload['expected_revision'] ?? null,CatalogInput::fingerprint($before)); $old=$before['price'];
            $today=($this->clock)()->setTimezone(new \DateTimeZone('Asia/Tehran'))->format('Y-m-d'); $date=CatalogInput::date($payload['business_date'] ?? null,$today,$old['business_date'] ?? null);
            if ($old !== null) { if (!extension_loaded('bcmath')) throw new ApiError(503,'محاسبات دقیق قیمت در هاست فعال نیست.'); $difference=ltrim(bcsub($amount,$old['amount_rial'],0),'-'); $base=$old['amount_rial'] === '0' ? '1' : $old['amount_rial']; if(bccomp(bcmul($difference,'100',0),bcmul($base,'50',0),0)>0 && ($payload['large_change_confirmed'] ?? null)!==true) throw new ApiError(400,'تغییر قیمت بیش از ۵۰٪ به تأیید جداگانه نیاز دارد.'); }
            $now=$this->now(); if($old) $this->query('UPDATE xp_product_prices SET valid_to=? WHERE id=?',[$now,$old['id']]);
            $this->query('INSERT INTO xp_product_prices (id,product_id,amount_rial,source,source_amount,source_currency,business_date,valid_from,valid_to) VALUES (?,?,?,\'manual\',?,?,?,?,NULL)',[AuthProtocol::uuid(),$id,$amount,$source,$payload['currency'],$date,$now]);
            $this->updateProduct($id,[]); $this->audit($actor,'prices.updated','product',$id,$before,$this->state($id)); return $this->productView($id);
        });
    }
    public function changeInventory(string $token,string $id,array $payload): array
    {
        CatalogInput::keys($payload,['expected_revision','quantity','availability_status','confirmed']); CatalogInput::confirmed($payload);
        if (!array_key_exists('quantity',$payload) && !array_key_exists('availability_status',$payload)) CatalogInput::invalid();
        if (array_key_exists('quantity',$payload) && $payload['quantity']!==null) CatalogInput::integer($payload['quantity'],0,2147483647);
        if (array_key_exists('availability_status',$payload) && !in_array($payload['availability_status'],CatalogInput::AVAILABILITY,true)) CatalogInput::invalid();
        return $this->write($token,'imports.inventory',function(array $actor) use($id,$payload): array {
            $before=$this->state($id); $this->active($before['product']); CatalogInput::revision($payload['expected_revision'] ?? null,CatalogInput::fingerprint($before));
            $old=$before['inventory']; $quantity=array_key_exists('quantity',$payload) ? $payload['quantity'] : ($old['quantity'] ?? null); $status=$payload['availability_status'] ?? $before['product']['availability_status']; $override=isset($payload['availability_status']) || ($old['manual_override'] ?? false);
            if ($old) $this->query('UPDATE xp_hq_inventory SET quantity=?,availability_status=?,manual_override=? WHERE product_id=?',[$quantity,$status,(int)$override,$id]);
            else $this->query('INSERT INTO xp_hq_inventory (product_id,quantity,availability_status,manual_override) VALUES (?,?,?,?)',[$id,$quantity,$status,(int)$override]);
            $this->updateProduct($id,isset($payload['availability_status']) ? ['availability_status'=>$status] : []); $this->audit($actor,'inventory.updated','product',$id,$before,$this->state($id)); return $this->productView($id);
        });
    }
    public function history(string $token,string $id,string $kind,int $offset=0,int $limit=25): array
    {
        if(!in_array($kind,['prices','inventory-history'],true)) throw new \LogicException('Invalid history kind');
        $this->auth->requirePermission($token,$kind==='prices' ? 'imports.prices' : 'imports.inventory'); $this->bounds($offset,$limit); $this->productRow($id);
        if($kind==='prices') {
            $total=(int)$this->query('SELECT COUNT(*) FROM xp_product_prices WHERE product_id=?',[$id])->fetchColumn();
            $items=$this->query('SELECT id,amount_rial,source,source_amount,source_currency,business_date,valid_from,valid_to FROM xp_product_prices WHERE product_id=? ORDER BY valid_from DESC,id DESC LIMIT '.$limit.' OFFSET '.$offset,[$id])->fetchAll(\PDO::FETCH_ASSOC);
            foreach($items as &$row) { $row['amount_rial']=(string)$row['amount_rial']; $row['source_amount']=$row['source_amount']===null ? null : (string)$row['source_amount']; } unset($row);
        } else {
            $equal=$this->db->getAttribute(\PDO::ATTR_DRIVER_NAME)==='mysql' ? '<=>' : 'IS';
            $where=" WHERE a.entity_type='product' AND a.entity_id=? AND a.action IN ('inventory.updated','products.created','imports.product_applied','imports.product_rolled_back') AND NOT (JSON_EXTRACT(a.before_data,'$.inventory') ".$equal." JSON_EXTRACT(a.after_data,'$.inventory'))";
            $total=(int)$this->query('SELECT COUNT(*) FROM xp_catalog_audit a'.$where,[$id])->fetchColumn();
            $rows=$this->query('SELECT a.*,u.display_name AS actor_name FROM xp_catalog_audit a LEFT JOIN xp_users u ON u.id=a.actor_user_id'.$where.' ORDER BY a.created_at DESC,a.id DESC LIMIT '.$limit.' OFFSET '.$offset,[$id])->fetchAll(\PDO::FETCH_ASSOC); $items=[];
            foreach($rows as $row) { $before=json_decode($row['before_data'] ?? 'null',true,32,JSON_THROW_ON_ERROR)['inventory'] ?? null; $after=json_decode($row['after_data'] ?? 'null',true,32,JSON_THROW_ON_ERROR)['inventory'] ?? null; $items[]=['id'=>$row['id'],'action'=>$row['action'],'actor_name'=>$row['actor_name'],'created_at'=>$row['created_at'],'branch_id'=>null,'before_quantity'=>$before['quantity'] ?? null,'after_quantity'=>$after['quantity'] ?? null,'before_status'=>$before['availability_status'] ?? null,'after_status'=>$after['availability_status'] ?? null]; }
        }
        return $this->page($items,$total,$offset,$limit);
    }
    private function brandView(array $row): array { $row['is_enabled']=(bool)$row['is_enabled']; $row['revision_no']=(int)$row['revision_no']; return ['id'=>$row['id'],'name'=>$row['name'],'is_enabled'=>$row['is_enabled'],'updated_at'=>$row['updated_at'],'revision'=>CatalogInput::fingerprint($row)]; }
    public function listBrands(string $token,int $offset=0,int $limit=25,string $q=''): array
    {
        $this->read($token,'brands.manage'); $this->bounds($offset,$limit); $params=[]; $where='';
        if($q!=='') { $term=CatalogInput::text($q,160); $where=" WHERE LOWER(name) LIKE ? ESCAPE '!'"; $params[]='%'.strtr(mb_strtolower($term),['!'=>'!!','%'=>'!%','_'=>'!_']).'%'; }
        $total=(int)$this->query('SELECT COUNT(*) FROM xp_brands'.$where,$params)->fetchColumn(); $rows=$this->query('SELECT * FROM xp_brands'.$where.' ORDER BY name,id LIMIT '.$limit.' OFFSET '.$offset,$params)->fetchAll(\PDO::FETCH_ASSOC);
        return $this->page(array_map(fn(array $row): array=>$this->brandView($row),$rows),$total,$offset,$limit);
    }
    public function createBrand(string $token,array $payload): array
    {
        CatalogInput::keys($payload,['name']); $name=CatalogInput::text($payload['name'] ?? null,160);
        return $this->write($token,'brands.manage',function(array $actor) use($name): array { $id=AuthProtocol::uuid(); $this->query('INSERT INTO xp_brands (id,name,name_key,is_enabled,updated_at) VALUES (?,?,?,1,?)',[$id,$name,CatalogInput::brandKey($name),$this->now()]); $row=$this->row('SELECT * FROM xp_brands WHERE id=?',[$id]); $this->audit($actor,'brands.created','brand',$id,null,$row); return $this->brandView($row); });
    }
    public function patchBrand(string $token,string $id,array $payload): array
    {
        CatalogInput::uuid($id); CatalogInput::keys($payload,['name','is_enabled','expected_revision','confirmed']); if(!array_key_exists('name',$payload) && !array_key_exists('is_enabled',$payload)) CatalogInput::invalid();
        if(array_key_exists('is_enabled',$payload)) { CatalogInput::boolean($payload['is_enabled']); CatalogInput::confirmed($payload); } if(array_key_exists('name',$payload)) $payload['name']=CatalogInput::text($payload['name'],160);
        return $this->write($token,'brands.manage',function(array $actor) use($id,$payload): array { $before=$this->row('SELECT * FROM xp_brands WHERE id=?',[$id]) ?? throw new ApiError(404,'برند پیدا نشد.'); CatalogInput::revision($payload['expected_revision'] ?? null,$this->brandView($before)['revision']); $name=$payload['name'] ?? $before['name']; $this->query('UPDATE xp_brands SET name=?,name_key=?,is_enabled=?,updated_at=?,revision_no=revision_no+1 WHERE id=?',[$name,CatalogInput::brandKey($name),(int)($payload['is_enabled'] ?? $before['is_enabled']),$this->now(),$id]); $after=$this->row('SELECT * FROM xp_brands WHERE id=?',[$id]); $this->audit($actor,'brands.updated','brand',$id,$before,$after); return $this->brandView($after); });
    }
    public function listCategories(string $token,int $offset=0,int $limit=100): array
    {
        $this->read($token,'categories.manage'); $this->bounds($offset,$limit); $tree=$this->tree(); $rows=array_values($tree->rows); usort($rows,static fn(array $a,array $b): int=>[$a['level'],$a['sort_order'],$a['name'],$a['id']]<=>[$b['level'],$b['sort_order'],$b['name'],$b['id']]);
        return $this->page(array_map(static fn(array $row): array=>$tree->view($row['id']),array_slice($rows,$offset,$limit)),count($rows),$offset,$limit);
    }
    private function categoryFields(array $payload): array
    {
        $out=[]; foreach($payload as $key=>$value) $out[$key]=match($key) { 'name'=>CatalogInput::text($value,160),'parent_id'=>$value===null ? null : CatalogInput::uuid($value),'slug'=>is_string($value) && preg_match('/\A[a-z0-9]+(?:-[a-z0-9]+)*\z/D',$value) && strlen($value)<=200 ? $value : CatalogInput::invalid(),'sort_order'=>CatalogInput::integer($value,0,2147483647),'is_enabled'=>CatalogInput::boolean($value),default=>CatalogInput::invalid() }; return $out;
    }
    public function createCategory(string $token,array $payload): array
    {
        CatalogInput::keys($payload,['name','parent_id','slug','sort_order']); $fields=$this->categoryFields($payload); if(!isset($fields['name'],$fields['slug'])) CatalogInput::invalid();
        return $this->write($token,'categories.manage',function(array $actor) use($fields): array { $tree=$this->tree(); $parent=$fields['parent_id'] ?? null; if($parent!==null && !isset($tree->rows[$parent])) throw new ApiError(400,'والد دسته پیدا نشد.'); $row=['id'=>AuthProtocol::uuid(),'name'=>$fields['name'],'name_key'=>CatalogInput::nameKey($fields['name']),'parent_id'=>$parent,'slug'=>$fields['slug'],'level'=>$parent===null ? 1 : $tree->rows[$parent]['level']+1,'sort_order'=>$fields['sort_order'] ?? 0,'is_enabled'=>true,'thumbnail_media_id'=>null,'updated_at'=>$this->now(),'revision_no'=>1]; new CategoryTree([...array_values($tree->rows),$row]); $this->query('INSERT INTO xp_categories (id,parent_id,name,name_key,slug,level,sort_order,is_enabled,thumbnail_media_id,updated_at,revision_no) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[$row['id'],$parent,$row['name'],$row['name_key'],$row['slug'],$row['level'],$row['sort_order'],1,null,$row['updated_at'],1]); $this->audit($actor,'categories.created','category',$row['id'],null,$row); return $this->tree()->view($row['id']); });
    }
    public function patchCategory(string $token,string $id,array $payload): array
    {
        CatalogInput::uuid($id); CatalogInput::keys($payload,['name','parent_id','slug','sort_order','is_enabled','expected_revision','confirmed']); $fields=$payload; unset($fields['expected_revision'],$fields['confirmed']); if(!$fields) CatalogInput::invalid(); $fields=$this->categoryFields($fields); if(array_intersect(array_keys($fields),['parent_id','is_enabled'])) CatalogInput::confirmed($payload); if(isset($fields['name'])) $fields['name_key']=CatalogInput::nameKey($fields['name']);
        return $this->write($token,'categories.manage',function(array $actor) use($id,$payload,$fields): array { $tree=$this->tree(); CatalogInput::revision($payload['expected_revision'] ?? null,$tree->view($id)['revision']); $planned=$tree->move($id,$fields);
            foreach($planned->rows as $key=>$row) { $before=$tree->rows[$key]; if($before===$row) continue; $this->query('UPDATE xp_categories SET parent_id=?,name=?,name_key=?,slug=?,level=?,sort_order=?,is_enabled=?,updated_at=?,revision_no=revision_no+1 WHERE id=?',[$row['parent_id'],$row['name'],$row['name_key'],$row['slug'],$row['level'],$row['sort_order'],(int)$row['is_enabled'],$this->now(),$key]); $this->audit($actor,'categories.updated','category',$key,$before,$this->row('SELECT * FROM xp_categories WHERE id=?',[$key])); }
            return $this->tree()->view($id);
        });
    }
}
