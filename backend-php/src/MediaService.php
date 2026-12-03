<?php
declare(strict_types=1);
namespace XPoint;

/** Processed private images, inline product uploads, galleries and category thumbnails. */
final class MediaService
{
    public function __construct(private readonly \PDO $db,private readonly AuthService $auth,private readonly CatalogService $catalog,private readonly PrivateWriter $store) {}
    private function query(string $sql,array $params=[]): \PDOStatement { $q=$this->db->prepare($sql); $q->execute($params); return $q; }
    private static function now(): string { return (new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.u\Z'); }
    private function read(string $token): void { $actor=$this->auth->authenticate($token); if(!array_intersect(['media.manage','categories.manage','campaigns.manage','products.manage','imports.add','imports.prices','imports.inventory','imports.categories'],$actor['permissions'])) throw new ApiError(403,'اجازه مشاهده رسانه را ندارید.'); }
    private function asset(string $id): array { $row=$this->query("SELECT * FROM xp_media_assets WHERE id=? AND kind='image' AND content_type='image/webp'",[CatalogInput::uuid($id)])->fetch(\PDO::FETCH_ASSOC); if(!$row) throw new ApiError(404,'عکس پیدا نشد.'); return $row; }
    private function view(array $row): array
    {
        $state=$row; $state['archived']=(bool)$state['archived']; $state['revision_no']=(int)$state['revision_no']; foreach(['width','height','size_bytes'] as $name) $state[$name]=(int)$state[$name];
        return array_intersect_key($state,array_flip(['id','kind','original_name','content_type','size_bytes','width','height','archived','created_at','updated_at']))+['revision'=>CatalogInput::fingerprint($state)];
    }
    private function audit(array $actor,string $action,string $type,string $id,mixed $before,mixed $after): void { $this->query('INSERT INTO xp_catalog_audit (id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at) VALUES (?,?,?,?,?,?,?,?)',[AuthProtocol::uuid(),$actor['user_id'],$action,$type,$id,$before===null ? null : CatalogInput::json($before),CatalogInput::json($after),self::now()]); }
    private function variant(array $asset,string $variant): string
    {
        if(!in_array($variant,['main','thumb'],true)) throw new ApiError(404,'نسخه عکس پیدا نشد.');
        try { $meta=json_decode($asset['metadata_json'],true,16,JSON_THROW_ON_ERROR); $entry=$meta['variants'][$variant];
            if(!is_array($entry) || !is_string($entry['key'] ?? null) || !is_int($entry['size_bytes'] ?? null) || !is_string($entry['sha256'] ?? null) || !preg_match('/\A[0-9a-f]{64}\z/D',$entry['sha256']) || $entry['key']!=='images/'.$asset['checksum_sha256'].'/'.$variant.'-'.$entry['sha256'].'.webp') throw new \RuntimeException('Invalid image receipt');
            $bytes=$this->store->read($entry['key'],$variant==='main' ? 8388608 : 524288); if(strlen($bytes)!==$entry['size_bytes'] || !hash_equals(hash('sha256',$bytes),$entry['sha256'])) throw new \RuntimeException('Image checksum mismatch'); return $bytes;
        } catch(ApiError $error) { if($error->status===404) throw new ApiError(503,'فایل خصوصی عکس در دسترس نیست.'); throw $error; }
        catch(\Throwable) { throw new ApiError(503,'رسید یا فایل خصوصی عکس معتبر نیست.'); }
    }
    public function list(string $token,int $offset=0,int $limit=25,string $q='',bool $archived=false): array
    {
        $this->read($token); CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100); $q=CatalogInput::text($q,160,true); $where=" WHERE kind='image' AND content_type='image/webp' AND archived=?"; $params=[(int)$archived];
        if($q!=='') { $where.=" AND LOWER(original_name) LIKE ? ESCAPE '!'"; $params[]='%'.strtr(mb_strtolower($q),['!'=>'!!','%'=>'!%','_'=>'!_']).'%'; }
        $total=(int)$this->query('SELECT COUNT(*) FROM xp_media_assets'.$where,$params)->fetchColumn(); $rows=$this->query('SELECT * FROM xp_media_assets'.$where.' ORDER BY created_at DESC,id LIMIT '.$limit.' OFFSET '.$offset,$params)->fetchAll(\PDO::FETCH_ASSOC); $items=array_map(fn(array $r):array=>$this->view($r),$rows); return compact('items','total','offset','limit');
    }
    public function get(string $token,string $id): array { $this->read($token); return $this->view($this->asset($id)); }
    public function content(string $token,string $id,string $variant='main'): string { $this->read($token); $asset=$this->asset($id); if((bool)$asset['archived']) throw new ApiError(404,'عکس آرشیو شده است.'); return $this->variant($asset,$variant); }
    /** Internal publisher boundary only; no HTTP route exposes unauthenticated media reads. */
    public function publicationContent(string $id,string $variant):string { $asset=$this->asset($id); if((bool)$asset['archived']) throw new ApiError(409,'عکس عمومی آرشیو شده است.'); return $this->variant($asset,$variant); }
    public function upload(string $token,string $bytes,string $declared,string $filename): array
    {
        $this->auth->requirePermission($token,'media.manage'); $prepared=ImageProcessor::prepare($bytes,$declared);
        $filename=basename(str_replace('\\','/',$filename)); $filename=preg_replace('/\p{C}/u','',$filename); $filename=mb_substr(trim($filename ?: 'image'),0,255);
        return $this->catalog->write($token,'media.manage',function(array $actor) use($prepared,$filename):array {
            $existing=$this->query('SELECT * FROM xp_media_assets WHERE checksum_sha256=?',[$prepared['source_sha256']])->fetch(\PDO::FETCH_ASSOC);
            if($existing) { if($existing['kind']!=='image' || (bool)$existing['archived']) throw new ApiError(409,'این فایل قبلاً ثبت شده و نیاز به بررسی یا بازیابی دارد.'); foreach(['main','thumb'] as $variant) $this->variant($existing,$variant); return $this->view($existing); }
            $variants=[]; foreach(['main','thumb'] as $variant) { $data=$prepared[$variant]; $key='images/'.$prepared['source_sha256'].'/'.$variant.'-'.$data['sha256'].'.webp'; $this->store->immutable($key,$data['bytes']); $variants[$variant]=['key'=>$key,'size_bytes'=>$data['size_bytes'],'sha256'=>$data['sha256']]; }
            $id=AuthProtocol::uuid(); $now=self::now(); $meta=CatalogInput::json(['processing_version'=>'image-v1-gd-'.PHP_VERSION,'source_format'=>$prepared['source_format'],'variants'=>$variants]);
            $this->query('INSERT INTO xp_media_assets (id,kind,original_name,content_type,size_bytes,width,height,checksum_sha256,metadata_json,archived,created_at,updated_at) VALUES (?,\'image\',?,\'image/webp\',?,?,?,?,?,0,?,?)',[$id,$filename,$prepared['main']['size_bytes'],$prepared['width'],$prepared['height'],$prepared['source_sha256'],$meta,$now,$now]);
            $after=$this->view($this->asset($id)); $this->audit($actor,'media.upload','media_asset',$id,null,$after); return $after;
        });
    }
    public function archive(string $token,string $id,array $payload): array
    {
        CatalogInput::keys($payload,['expected_revision','archived','confirmed']); CatalogInput::confirmed($payload); $archived=CatalogInput::boolean($payload['archived'] ?? null);
        return $this->catalog->write($token,'media.manage',function(array $actor) use($id,$payload,$archived):array {
            $asset=$this->asset($id); $before=$this->view($asset); CatalogInput::revision($payload['expected_revision'] ?? null,$before['revision']);
            if($archived) { foreach(['SELECT 1 FROM xp_product_media WHERE media_id=? LIMIT 1','SELECT 1 FROM xp_categories WHERE thumbnail_media_id=? LIMIT 1','SELECT 1 FROM xp_media_uses WHERE media_id=? LIMIT 1'] as $sql) if($this->query($sql,[$id])->fetchColumn()!==false) throw new ApiError(409,'عکس در محصول، دسته یا محتوای بازاریابی استفاده می‌شود.'); }
            else foreach(['main','thumb'] as $variant) $this->variant($asset,$variant);
            $this->query('UPDATE xp_media_assets SET archived=?,updated_at=?,revision_no=revision_no+1 WHERE id=?',[(int)$archived,self::now(),$id]); $after=$this->view($this->asset($id)); $this->audit($actor,$archived ? 'media.archive' : 'media.restore','media_asset',$id,$before,$after); return $after;
        });
    }
    private function product(string $id): array { $row=$this->query('SELECT id,updated_at,archived_at,revision_no FROM xp_products WHERE id=?',[CatalogInput::uuid($id)])->fetch(\PDO::FETCH_ASSOC); if(!$row) throw new ApiError(404,'محصول پیدا نشد.'); $row['revision_no']=(int)$row['revision_no']; return $row; }
    private function galleryView(string $id): array
    {
        $product=$this->product($id); $rows=$this->query('SELECT m.*,p.role,p.sort_order,p.alt_text FROM xp_product_media p JOIN xp_media_assets m ON m.id=p.media_id WHERE p.product_id=? ORDER BY p.sort_order,p.media_id LIMIT 257',[$id])->fetchAll(\PDO::FETCH_ASSOC);
        if(count($rows)>256) throw new ApiError(409,'گالری قبلی نیاز به بررسی یکپارچگی دارد.'); $items=[]; $other=0; $state=[];
        foreach($rows as $row) { $link=['media_id'=>$row['id'],'role'=>$row['role'],'sort_order'=>(int)$row['sort_order'],'alt_text'=>$row['alt_text']]; $asset=$row; unset($asset['role'],$asset['sort_order'],$asset['alt_text']); $view=$this->view($asset); $state[]=['link'=>$link,'asset_revision'=>$view['revision']]; if($row['kind']==='image' && in_array($row['role'],['primary','gallery'],true)) $items[]=$view+array_diff_key($link,['media_id'=>true]); else $other++; }
        return ['product_id'=>$id,'items'=>$items,'other_media_count'=>$other,'revision'=>CatalogInput::fingerprint(['product'=>$product,'links'=>$state])];
    }
    public function gallery(string $token,string $id): array { $this->read($token); return $this->galleryView($id); }
    public function changeGallery(string $token,string $id,array $payload): array
    {
        CatalogInput::keys($payload,['items','expected_revision','confirmed']); CatalogInput::confirmed($payload);
        if(!isset($payload['items']) || !is_array($payload['items']) || !array_is_list($payload['items']) || count($payload['items'])>32) CatalogInput::invalid(); $seen=[]; $primary=0;
        foreach($payload['items'] as &$item) { if(!is_array($item)) CatalogInput::invalid(); CatalogInput::keys($item,['media_id','role','alt_text']); $mediaId=CatalogInput::uuid($item['media_id'] ?? null); if(isset($seen[$mediaId])) CatalogInput::invalid('عکس تکراری انتخاب شده است.'); $seen[$mediaId]=true; $item['role']=$item['role'] ?? 'gallery'; if(!in_array($item['role'],['primary','gallery'],true)) CatalogInput::invalid(); if($item['role']==='primary') $primary++; $item['alt_text']=($item['alt_text'] ?? null)===null ? null : CatalogInput::text($item['alt_text'],500,true); } unset($item); if($primary>1) CatalogInput::invalid('حداکثر یک عکس اصلی مجاز است.');
        return $this->catalog->write($token,'media.manage',function(array $actor) use($token,$id,$payload):array {
            $product=$this->product($id); if($product['archived_at']!==null) throw new ApiError(409,'محصول آرشیوشده ابتدا باید بازیابی شود.'); $before=$this->galleryView($id); CatalogInput::revision($payload['expected_revision'] ?? null,$before['revision']);
            foreach($payload['items'] as $item) { $asset=$this->asset($item['media_id']); if((bool)$asset['archived']) throw new ApiError(409,'عکس آرشیوشده قابل انتخاب نیست.'); foreach(['main','thumb'] as $variant) $this->variant($asset,$variant); }
            $images=array_column($before['items'],'id'); foreach($images as $image) $this->query('DELETE FROM xp_product_media WHERE product_id=? AND media_id=?',[$id,$image]);
            $reserved=$this->query('SELECT media_id,sort_order FROM xp_product_media WHERE product_id=?',[$id])->fetchAll(\PDO::FETCH_ASSOC); $reservedIds=array_column($reserved,'media_id'); $orders=array_map('intval',array_column($reserved,'sort_order')); $order=0;
            foreach($payload['items'] as $item) { if(in_array($item['media_id'],$reservedIds,true)) throw new ApiError(409,'این عکس اتصال دیگری دارد.'); while(in_array($order,$orders,true)) $order++; $this->query('INSERT INTO xp_product_media (product_id,media_id,role,sort_order,alt_text) VALUES (?,?,?,?,?)',[$id,$item['media_id'],$item['role'],$order++,$item['alt_text']]); }
            $this->query('UPDATE xp_products SET updated_at=?,revision_no=revision_no+1 WHERE id=?',[self::now(),$id]); $after=$this->galleryView($id); $this->audit($actor,'product.images','product',$id,$before,$after); return $after;
        });
    }
    public function thumbnail(string $token,string $id,array $payload): array
    {
        CatalogInput::uuid($id); CatalogInput::keys($payload,['media_id','expected_revision','confirmed']); CatalogInput::confirmed($payload); if(!array_key_exists('media_id',$payload)) CatalogInput::invalid(); $media=$payload['media_id']===null ? null : CatalogInput::uuid($payload['media_id']);
        return $this->catalog->write($token,'categories.manage',function(array $actor) use($id,$payload,$media):array {
            $tree=new CategoryTree($this->query('SELECT * FROM xp_categories ORDER BY id LIMIT 5001')->fetchAll(\PDO::FETCH_ASSOC)); $before=$tree->view($id); CatalogInput::revision($payload['expected_revision'] ?? null,$before['revision']); if($media!==null) { $asset=$this->asset($media); if((bool)$asset['archived']) throw new ApiError(409,'عکس آرشیوشده قابل انتخاب نیست.'); foreach(['main','thumb'] as $variant) $this->variant($asset,$variant); }
            $this->query('UPDATE xp_categories SET thumbnail_media_id=?,updated_at=?,revision_no=revision_no+1 WHERE id=?',[$media,self::now(),$id]); $after=(new CategoryTree($this->query('SELECT * FROM xp_categories ORDER BY id LIMIT 5001')->fetchAll(\PDO::FETCH_ASSOC)))->view($id); $this->audit($actor,'category.thumbnail','category',$id,$before,$after); return $after;
        });
    }
}
