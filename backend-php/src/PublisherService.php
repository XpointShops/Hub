<?php
declare(strict_types=1);
namespace XPoint;

/** Prepare -> approved committed intent -> fresh-source check -> atomic pointer -> acknowledgement. */
final class PublisherService
{
    private ?\Closure $fault;
    public function __construct(private readonly \PDO $db,private readonly AuthService $auth,private readonly CatalogService $catalog,private readonly SnapshotBuilder $builder,private readonly PublicationStore $store,?callable $fault=null) { $this->fault=$fault===null ? null : \Closure::fromCallable($fault); }
    private function query(string $sql,array $params=[]):\PDOStatement { $q=$this->db->prepare($sql); $q->execute($params); return $q; }
    private static function now():string { return (new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.u\Z'); }
    private function signal(string $phase):void { if($this->fault!==null) ($this->fault)($phase); }
    private function grant(string $token):array { return $this->auth->requirePermission($token,'catalog.publish'); }
    private function row(string $version):array { if(!preg_match(SnapshotReader::VERSION,$version)) throw new ApiError(404,'نسخه پیدا نشد.'); $row=$this->query('SELECT * FROM xp_snapshots WHERE version=?',[$version])->fetch(\PDO::FETCH_ASSOC); if(!$row) throw new ApiError(404,'نسخه آماده پیدا نشد.'); return $row; }
    private function view(array $row,?array $current):array { return ['id'=>$row['id'],'version'=>$row['version'],'state'=>$row['state'],'checksum_sha256'=>$row['checksum_sha256'],'product_count'=>(int)$row['product_count'],'created_at'=>$row['created_at'],'published_at'=>$row['published_at'],'is_current'=>$current!==null && $current['version']===$row['version']]; }
    private function audit(array $actor,string $action,array $row,array $data):void { $this->query('INSERT INTO xp_catalog_audit (id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at) VALUES (?,?,?,\'snapshot\',?,NULL,?,?)',[AuthProtocol::uuid(),$actor['user_id'],$action,$row['id'],CatalogInput::json($data),self::now()]); }
    private function verify(array $row):array { $manifest=$this->store->reader->verifyPrepared($row['version']); if($manifest['files']['data.json']['sha256']!==$row['checksum_sha256'] || $manifest['product_count']!==(int)$row['product_count'] || $manifest['source_revision']!==$row['source_revision']) throw new ApiError(409,'نسخه دیتابیس و فایل آماده هماهنگ نیستند.'); return $manifest; }
    public function current(string $token):?array { $this->grant($token); return $this->store->reader->current(); }
    public function previous(string $token):?array { $this->grant($token); return $this->store->reader->previous(); }
    public function list(string $token,int $offset=0,int $limit=25):array { $this->grant($token); CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100); $current=$this->store->reader->current(); $total=(int)$this->query('SELECT COUNT(*) FROM xp_snapshots')->fetchColumn(); $rows=$this->query('SELECT * FROM xp_snapshots ORDER BY created_at DESC,id DESC LIMIT '.$limit.' OFFSET '.$offset)->fetchAll(\PDO::FETCH_ASSOC); $items=array_map(fn(array $r):array=>$this->view($r,$current),$rows); return compact('items','total','offset','limit'); }
    public function prepare(string $token,array $payload):array
    {
        CatalogInput::keys($payload,['confirmed','allow_empty_catalog']); CatalogInput::confirmed($payload); if(isset($payload['allow_empty_catalog'])) CatalogInput::boolean($payload['allow_empty_catalog']); $this->grant($token);
        return $this->store->locked(fn():array=>$this->catalog->write($token,'catalog.publish',function(array $actor) use($token,$payload):array {
            if($this->store->journal()!==null) throw new ApiError(409,'انتشار قبلی ابتدا باید تطبیق داده شود.'); $source=$this->builder->source(); [$data,$files]=$this->builder->build($token,$source); if(!$data['products'] && ($payload['allow_empty_catalog'] ?? false)!==true) throw new ApiError(400,'کاتالوگ خالی به انتخاب و تأیید جدا نیاز دارد.'); $manifest=$this->store->create($files,$this->builder->revision($source),count($data['products'])); $existing=$this->query('SELECT * FROM xp_snapshots WHERE version=?',[$manifest['version']])->fetch(\PDO::FETCH_ASSOC);
            if(!$existing) { $this->query('INSERT INTO xp_snapshots (id,version,state,source_revision,checksum_sha256,product_count,created_at) VALUES (?,?,\'prepared\',?,?,?,?)',[AuthProtocol::uuid(),$manifest['version'],$manifest['source_revision'],$manifest['files']['data.json']['sha256'],$manifest['product_count'],self::now()]); $existing=$this->row($manifest['version']); $this->audit($actor,'snapshot.prepared',$existing,['version'=>$existing['version'],'product_count'=>(int)$existing['product_count']]); } $this->verify($existing); return $this->view($existing,$this->store->reader->current());
        },false));
    }
    public function preview(string $token,string $version):array { $this->grant($token); $row=$this->row($version); $manifest=$this->verify($row); $data=json_decode($this->store->reader->preparedFile($version,'data.json')['bytes'],false,64,JSON_THROW_ON_ERROR); return ['snapshot'=>$this->view($row,$this->store->reader->current()),'source_current'=>$this->builder->revision($this->builder->source())===$manifest['source_revision'],'data'=>$data]; }
    public function content(string $token,string $version,string $name):array { $this->grant($token); $this->row($version); return $this->store->reader->preparedFile($version,$name); }
    private function expected(array $payload,?array $before):void { if(!array_key_exists('expected_current_revision',$payload)) CatalogInput::invalid(); $expected=$payload['expected_current_revision']; if($expected!==null && (!is_string($expected) || !preg_match('/\A[a-f0-9]{64}\z/D',$expected))) CatalogInput::invalid(); if($expected!==($before['revision'] ?? null)) throw new ApiError(409,'نسخه منتشرشده تغییر کرده؛ وضعیت تازه را بخوانید.'); }
    public function activate(string $token,string $version,array $payload,bool $rollback=false):array
    {
        CatalogInput::keys($payload,['expected_current_revision','confirmed']); CatalogInput::confirmed($payload); $this->grant($token);
        return $this->store->locked(function() use($token,$version,$payload,$rollback):array {
            if($this->store->journal()!==null) throw new ApiError(409,'انتشار قبلی ابتدا باید تطبیق داده شود.'); $before=$this->store->reader->current(); $this->expected($payload,$before);
            if($rollback) { $previous=$this->store->reader->previous(); if($previous===null || $previous['version']!==$version || $before===null || $before['version']===$version) throw new ApiError(409,'آخرین نسخه سالم تغییر کرده یا وجود ندارد.'); $this->store->reader->publicFile($version,'data.json'); }
            $pointer=$this->catalog->write($token,'catalog.publish',function(array $actor) use($version,$before,$rollback):array {
                $row=$this->row($version); $manifest=$this->verify($row); if(!in_array($row['state'],['prepared','published','activation_failed'],true)) throw new ApiError(409,'وضعیت نسخه برای انتشار معتبر نیست.'); if(!$rollback && $this->builder->revision($this->builder->source())!==$manifest['source_revision']) throw new ApiError(409,'اطلاعات پس از آماده‌سازی تغییر کرده؛ نسخه تازه بسازید.');
                $pointer=['format_version'=>1,'version'=>$version,'data_sha256'=>$row['checksum_sha256'],'product_count'=>(int)$row['product_count'],'activated_at'=>self::now(),'revision'=>bin2hex(random_bytes(32))]; $this->store->begin($pointer,$before); $this->query('UPDATE xp_snapshots SET state=\'activation_pending\',requested_token=?,requested_by_id=? WHERE version=?',[$pointer['revision'],$actor['user_id'],$version]); $this->audit($actor,$rollback ? 'snapshot.rollback_requested' : 'snapshot.activation_requested',$row,$pointer); return $pointer;
            },false);
            $this->signal('after_intent');
            $result=$this->catalog->write($token,'catalog.publish',function(array $actor) use($pointer,$rollback):array {
                $row=$this->row($pointer['version']); $manifest=$this->verify($row); if($row['state']!=='activation_pending' || $row['requested_token']!==$pointer['revision']) throw new ApiError(409,'درخواست ثبت‌شده انتشار هماهنگ نیست.');
                // Recheck AFTER committed intent while holding the same source-writer mutex.
                // A price edit or permission revocation in the intent/pointer gap blocks exposure.
                if(!$rollback && $this->builder->revision($this->builder->source())!==$manifest['source_revision']) throw new ApiError(409,'اطلاعات پس از تأیید تغییر کرده است؛ انتشار انجام نشد.');
                $this->store->activate($pointer); $this->signal('after_pointer'); $this->query('UPDATE xp_snapshots SET state=\'published\',published_at=? WHERE version=?',[$pointer['activated_at'],$pointer['version']]); $this->audit($actor,$rollback ? 'snapshot.rolled_back' : 'snapshot.published',$row,$pointer); return $this->view($this->row($pointer['version']),$pointer);
            },false);
            $this->signal('after_ack'); $this->store->finish($pointer['revision']); return $result;
        });
    }
    public function rollback(string $token,array $payload):array { $this->grant($token); $previous=$this->store->reader->previous(); if($previous===null) throw new ApiError(409,'نسخه سالم قبلی برای برگشت وجود ندارد.'); return $this->activate($token,$previous['version'],$payload,true); }
    public function reconcile(string $token,array $payload):array
    {
        CatalogInput::keys($payload,['confirmed']); CatalogInput::confirmed($payload); $this->grant($token);
        return $this->store->locked(function() use($token):array {
            $journal=$this->store->journal(); $current=$this->store->reader->current(); if($journal===null) return ['result'=>'clean','current_revision'=>$current['revision'] ?? null];
            $result=$this->catalog->write($token,'catalog.publish',function(array $actor) use($journal,$current):string {
                $row=$this->query('SELECT * FROM xp_snapshots WHERE version=?',[$journal['version']])->fetch(\PDO::FETCH_ASSOC);
                if($current!==null && $current['version']===$journal['version'] && $current['revision']===$journal['token']) {
                    if(!$row || $row['requested_token']!==$journal['token'] || !in_array($row['state'],['activation_pending','published'],true)) throw new ApiError(409,'اشاره‌گر فاقد درخواست تأییدشدهٔ متناظر است؛ بررسی فنی لازم است.'); $this->verify($row); $this->store->mark($current['version']); $this->store->remember($journal['before_pointer'],$current); $this->query('UPDATE xp_snapshots SET state=\'published\',published_at=? WHERE version=?',[$current['activated_at'],$current['version']]); $this->audit($actor,'snapshot.reconciled',$row,['version'=>$row['version'],'result'=>'acknowledged']); return 'acknowledged';
                }
                if(($current['revision'] ?? null)!==$journal['before_revision']) throw new ApiError(409,'اشاره‌گر با گزارش عملیات هماهنگ نیست؛ هیچ اشاره‌گری تغییر نکرد.'); if($row && $row['state']==='activation_pending' && $row['requested_token']===$journal['token']) { $this->query('UPDATE xp_snapshots SET state=\'activation_failed\' WHERE version=?',[$row['version']]); $this->audit($actor,'snapshot.reconciled',$row,['version'=>$row['version'],'result'=>'not_activated']); } return 'not_activated';
            },false);
            $this->store->finish($journal['token']); return ['result'=>$result,'current_revision'=>$current['revision'] ?? null];
        });
    }
}
