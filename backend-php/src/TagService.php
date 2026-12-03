<?php
declare(strict_types=1);
namespace XPoint;

/** Custom labels, independent from prices, taxonomy, stock and public publication. */
final class TagService
{
    public function __construct(private readonly \PDO $db,private readonly AuthService $auth,private readonly CatalogService $catalog) {}
    private function query(string $sql,array $params=[]): \PDOStatement { $s=$this->db->prepare($sql); $s->execute($params); return $s; }
    private function read(string $token): void { $actor=$this->auth->authenticate($token); if(!array_intersect(['products.manage','media.manage','imports.add','imports.prices','imports.inventory','imports.categories'],$actor['permissions'])) throw new ApiError(403,'اجازه مشاهده برچسب‌ها را ندارید.'); }
    private function view(array $row): array { $row['revision_no']=(int)$row['revision_no']; return ['id'=>$row['id'],'name'=>$row['name'],'revision'=>CatalogInput::fingerprint($row)]; }
    private function audit(array $actor,string $action,string $type,string $id,mixed $before,mixed $after): void { $this->query('INSERT INTO xp_catalog_audit (id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at) VALUES (?,?,?,?,?,?,?,?)',[AuthProtocol::uuid(),$actor['user_id'],$action,$type,$id,$before===null ? null : CatalogInput::json($before),CatalogInput::json($after),self::now()]); }
    private static function now(): string { return (new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.u\Z'); }
    private function all(): array { $rows=$this->query('SELECT * FROM xp_tags ORDER BY id LIMIT 5001')->fetchAll(\PDO::FETCH_ASSOC); if(count($rows)>5000) throw new ApiError(409,'سقف برچسب‌ها نیاز به بررسی فنی دارد.'); return $rows; }
    public function list(string $token,int $offset=0,int $limit=25,string $q=''): array
    {
        $this->read($token); CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100); $q=CatalogInput::text($q,160,true); $items=[];
        foreach($this->all() as $row) if($q==='' || mb_stripos($row['name'],$q)!==false) $items[]=$this->view($row);
        usort($items,static fn(array $a,array $b):int=>[$a['name'],$a['id']]<=>[$b['name'],$b['id']]); $total=count($items); $items=array_slice($items,$offset,$limit); return compact('items','total','offset','limit');
    }
    public function create(string $token,array $payload): array
    {
        CatalogInput::keys($payload,['name']); $name=CatalogInput::text($payload['name'] ?? null,120);
        return $this->catalog->write($token,'products.manage',function(array $actor) use($name):array { if(count($this->all())>=5000) throw new ApiError(400,'سقف برچسب‌ها پر شده است.'); $id=AuthProtocol::uuid(); $this->query('INSERT INTO xp_tags (id,name,name_key) VALUES (?,?,?)',[$id,$name,CatalogInput::nameKey($name)]); $after=$this->view(['id'=>$id,'name'=>$name,'name_key'=>CatalogInput::nameKey($name),'revision_no'=>1]); $this->audit($actor,'tags.created','tag',$id,null,$after); return $after; });
    }
    public function rename(string $token,string $id,array $payload): array
    {
        CatalogInput::uuid($id); CatalogInput::keys($payload,['name','expected_revision','confirmed']); CatalogInput::confirmed($payload); $name=CatalogInput::text($payload['name'] ?? null,120);
        return $this->catalog->write($token,'products.manage',function(array $actor) use($id,$name,$payload):array { $row=$this->query('SELECT * FROM xp_tags WHERE id=?',[$id])->fetch(\PDO::FETCH_ASSOC); if(!$row) throw new ApiError(404,'برچسب پیدا نشد.'); $before=$this->view($row); CatalogInput::revision($payload['expected_revision'] ?? null,$before['revision']); $this->query('UPDATE xp_tags SET name=?,name_key=?,revision_no=revision_no+1 WHERE id=?',[$name,CatalogInput::nameKey($name),$id]); $after=$this->view($this->query('SELECT * FROM xp_tags WHERE id=?',[$id])->fetch(\PDO::FETCH_ASSOC)); $this->audit($actor,'tags.renamed','tag',$id,$before,$after); return $after; });
    }
    public function product(string $token,string $id): array
    {
        $product=$this->catalog->getProduct($token,CatalogInput::uuid($id));
        $rows=$this->query('SELECT t.* FROM xp_tags t JOIN xp_product_tags pt ON pt.tag_id=t.id WHERE pt.product_id=? ORDER BY t.name,t.id',[$id])->fetchAll(\PDO::FETCH_ASSOC); $items=array_map(fn(array $r):array=>$this->view($r),$rows);
        return ['product_id'=>$id,'items'=>$items,'revision'=>CatalogInput::fingerprint(['id'=>$id,'product_revision'=>$product['revision'],'tags'=>$items])];
    }
    private static function ids(mixed $ids,int $min,int $max): array
    {
        if(!is_array($ids) || !array_is_list($ids) || count($ids)<$min || count($ids)>$max) CatalogInput::invalid(); $seen=[];
        foreach($ids as $id) { CatalogInput::uuid($id); if(isset($seen[$id])) CatalogInput::invalid('شناسه تکراری انتخاب شده است.'); $seen[$id]=true; } return $ids;
    }
    public function selection(string $token,array $payload): array { CatalogInput::keys($payload,['ids']); $this->read($token); $ids=self::ids($payload['ids'] ?? null,1,100); return array_map(fn(string $id):array=>$this->product($token,$id),$ids); }
    public function changeProduct(string $token,string $id,array $payload): array
    {
        CatalogInput::keys($payload,['expected_revision','tag_ids','operation','confirmed']); $revision=$payload['expected_revision'] ?? null; unset($payload['expected_revision']);
        return $this->changeMany($token,$payload+['items'=>[['id'=>$id,'expected_revision'=>$revision]]])[0];
    }
    public function changeMany(string $token,array $payload): array
    {
        CatalogInput::keys($payload,['items','tag_ids','operation','confirmed']); CatalogInput::confirmed($payload); $chosen=self::ids($payload['tag_ids'] ?? null,0,32); $operation=$payload['operation'] ?? null;
        if(!in_array($operation,['add','remove','replace'],true) || !isset($payload['items']) || !is_array($payload['items']) || !array_is_list($payload['items'])) CatalogInput::invalid();
        $ids=[]; foreach($payload['items'] as $item) { if(!is_array($item)) CatalogInput::invalid(); CatalogInput::keys($item,['id','expected_revision']); $ids[]=$item['id'] ?? null; } self::ids($ids,1,100);
        return $this->catalog->write($token,'products.manage',function(array $actor) use($token,$payload,$chosen,$operation):array {
            $known=array_column($this->all(),'id'); if(array_diff($chosen,$known)) throw new ApiError(404,'برچسب انتخاب‌شده وجود ندارد.'); $plan=[];
            foreach($payload['items'] as $item) {
                $id=$item['id']; $p=$this->catalog->getProduct($token,$id); if($p['archived_at']!==null) throw new ApiError(409,'محصول آرشیوشده ابتدا باید بازیابی شود.');
                $before=$this->product($token,$id); CatalogInput::revision($item['expected_revision'] ?? null,$before['revision']); $current=array_column($before['items'],'id');
                $desired=match($operation) { 'add'=>array_values(array_unique([...$current,...$chosen])),'remove'=>array_values(array_diff($current,$chosen)),'replace'=>$chosen };
                if(count($desired)>32) throw new ApiError(400,'هر محصول حداکثر ۳۲ برچسب دارد.'); sort($current); sort($desired); $plan[]=[$id,$before,$current,$desired];
            }
            $results=[]; foreach($plan as [$id,$before,$current,$desired]) {
                if($current!==$desired) {
                    foreach(array_diff($current,$desired) as $tag) $this->query('DELETE FROM xp_product_tags WHERE product_id=? AND tag_id=?',[$id,$tag]);
                    foreach(array_diff($desired,$current) as $tag) $this->query('INSERT INTO xp_product_tags (product_id,tag_id) VALUES (?,?)',[$id,$tag]);
                    $this->query('UPDATE xp_products SET updated_at=?,revision_no=revision_no+1 WHERE id=?',[self::now(),$id]);
                    $after=$this->product($token,$id); $this->audit($actor,'product.tags','product',$id,$before,$after);
                } else $after=$before; $results[]=$after;
            }
            return $results;
        });
    }
}
