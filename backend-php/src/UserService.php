<?php
declare(strict_types=1);
namespace XPoint;

/** Owner-only accounts. Supplying every operator capability never confers owner authority. */
final class UserService
{
    public function __construct(private readonly \PDO $db,private readonly AuthService $auth,private readonly CatalogService $catalog) {}
    private function query(string $sql,array $params=[]):\PDOStatement { $q=$this->db->prepare($sql); $q->execute($params); return $q; }
    private static function now():string { return (new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.u\Z'); }
    private function owner(string $token):array { $actor=$this->auth->authenticate($token); if(!$actor['is_owner']) throw new ApiError(403,'این بخش فقط در اختیار مدیرکل است.'); return $actor; }
    private function target(string $id):array { $row=$this->query('SELECT * FROM xp_users WHERE id=?',[CatalogInput::uuid($id)])->fetch(\PDO::FETCH_ASSOC); if(!$row) throw new ApiError(404,'حساب پیدا نشد.'); return $row; }
    private function view(array $row):array
    {
        $displayGrants=$row; $displayGrants['is_active']=1;
        $state=['id'=>$row['id'],'username'=>$row['username'],'display_name'=>$row['display_name'],'is_active'=>(bool)$row['is_active'],'is_owner'=>(bool)$row['is_owner'],'permissions'=>AuthProtocol::permissions($displayGrants),'updated_at'=>$row['updated_at'],'revision_no'=>(int)$row['revision_no']];
        $view=$state; unset($view['revision_no']); return $view+['last_login_at'=>$row['last_login_at'],'revision'=>CatalogInput::fingerprint($state)];
    }
    private static function grants(mixed $values):array { if(!is_array($values) || !array_is_list($values) || count($values)>count(AuthProtocol::PERMISSIONS)) CatalogInput::invalid(); foreach($values as $value) if(!is_string($value) || !in_array($value,AuthProtocol::PERMISSIONS,true)) CatalogInput::invalid('مجوز ناشناخته است.'); $values=array_values(array_unique($values)); sort($values); return $values; }
    private function audit(array $actor,string $action,string $id,mixed $before,mixed $after):void { $this->query('INSERT INTO xp_catalog_audit (id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at) VALUES (?,?,?,\'user\',?,?,?,?)',[AuthProtocol::uuid(),$actor['user_id'],$action,$id,$before===null ? null : CatalogInput::json($before),CatalogInput::json($after),self::now()]); }
    public function list(string $token,int $offset=0,int $limit=25):array { $this->owner($token); CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100); $total=(int)$this->query('SELECT COUNT(*) FROM xp_users')->fetchColumn(); $rows=$this->query('SELECT * FROM xp_users ORDER BY username,id LIMIT '.$limit.' OFFSET '.$offset)->fetchAll(\PDO::FETCH_ASSOC); $items=array_map(fn(array $r):array=>$this->view($r),$rows); return compact('items','total','offset','limit'); }
    public function profiles(string $token):array
    {
        $this->owner($token); $supply=['imports.add','imports.prices','imports.inventory','imports.categories','products.manage','media.manage']; $marketing=['catalog.publish','reports.view','audit.view','campaigns.manage','inquiries.manage','branches.manage','media.manage']; sort($supply); sort($marketing);
        return [['id'=>'supply','label'=>'تأمین کالا','description'=>'به‌روزرسانی کالا، قیمت، موجودی و تصاویر؛ بدون تأیید یا انتشار کاتالوگ.','permissions'=>$supply],['id'=>'marketing','label'=>'مدیر بازاریابی','description'=>'بررسی و انتشار، جشنواره، گزارش و پیگیری مشتری؛ بدون تغییر قیمت و موجودی.','permissions'=>$marketing]];
    }
    public function create(string $token,array $payload):array
    {
        $this->owner($token); CatalogInput::keys($payload,['username','display_name','password','permissions']); $username=$payload['username'] ?? null; if(!is_string($username) || !preg_match('/\A[a-zA-Z0-9][a-zA-Z0-9_.-]{2,119}\z/D',$username)) CatalogInput::invalid('نام کاربری معتبر نیست.'); $username=strtolower($username); $display=CatalogInput::text($payload['display_name'] ?? null,200); $permissions=self::grants($payload['permissions'] ?? ['imports.prices','imports.inventory']); if(!is_string($payload['password'] ?? null)) CatalogInput::invalid(); $encoded=AuthProtocol::hashPassword($payload['password']);
        return $this->catalog->write($token,'audit.view',function(array $actor) use($token,$username,$display,$permissions,$encoded):array { $this->owner($token); $id=AuthProtocol::uuid(); $this->query('INSERT INTO xp_users (id,username,display_name,password_hash,is_active,is_owner,permissions,updated_at,revision_no) VALUES (?,?,?,?,1,0,?,?,1)',[$id,$username,$display,$encoded,CatalogInput::json($permissions),self::now()]); $after=$this->view($this->target($id)); $this->audit($actor,'users.created',$id,null,$after); return $after; },false);
    }
    public function patch(string $token,string $id,array $payload):array
    {
        $this->owner($token); CatalogInput::keys($payload,['expected_revision','display_name','is_active','permissions']); $changes=$payload; unset($changes['expected_revision']); if(!$changes) CatalogInput::invalid(); if(array_key_exists('display_name',$changes)) $changes['display_name']=CatalogInput::text($changes['display_name'],200); if(array_key_exists('is_active',$changes)) CatalogInput::boolean($changes['is_active']); if(array_key_exists('permissions',$changes)) $changes['permissions']=self::grants($changes['permissions']);
        return $this->catalog->write($token,'audit.view',function(array $actor) use($token,$id,$payload,$changes):array { $this->owner($token); $row=$this->target($id); $before=$this->view($row); CatalogInput::revision($payload['expected_revision'] ?? null,$before['revision']); if((bool)$row['is_owner'] && (array_key_exists('permissions',$changes) || ($changes['is_active'] ?? true)===false)) throw new ApiError(403,'مدیرکل را نمی‌توان غیرفعال یا دسترسی او را محدود کرد.');
            $display=$changes['display_name'] ?? $row['display_name']; $active=$changes['is_active'] ?? (bool)$row['is_active']; $permissions=$changes['permissions'] ?? json_decode($row['permissions'],true,16,JSON_THROW_ON_ERROR); $this->query('UPDATE xp_users SET display_name=?,is_active=?,permissions=?,updated_at=?,revision_no=revision_no+1 WHERE id=?',[$display,(int)$active,CatalogInput::json($permissions),self::now(),$id]);
            if(array_key_exists('permissions',$changes) || !$active) $this->query('UPDATE xp_user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL',[time(),$id]); $after=$this->view($this->target($id)); $this->audit($actor,'users.updated',$id,$before,$after); return $after;
        },false);
    }
    public function password(string $token,string $id,array $payload):array
    {
        $this->owner($token); CatalogInput::keys($payload,['expected_revision','confirmed','password']); if(($payload['confirmed'] ?? null)!==true) throw new ApiError(403,'تغییر رمز به تأیید روشن نیاز دارد.'); if(!is_string($payload['password'] ?? null)) CatalogInput::invalid(); $encoded=AuthProtocol::hashPassword($payload['password']);
        return $this->catalog->write($token,'audit.view',function(array $actor) use($token,$id,$payload,$encoded):array { $this->owner($token); $before=$this->view($this->target($id)); CatalogInput::revision($payload['expected_revision'] ?? null,$before['revision']); $this->query('UPDATE xp_users SET password_hash=?,updated_at=?,revision_no=revision_no+1 WHERE id=?',[$encoded,self::now(),$id]); $this->query('UPDATE xp_user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL',[time(),$id]); $after=$this->view($this->target($id)); $this->audit($actor,'users.password_reset',$id,$before,$after); return $after; },false);
    }
    public function auditPage(string $token,int $offset=0,int $limit=25,?string $actorId=null):array
    {
        $this->auth->requirePermission($token,'audit.view'); CatalogInput::integer($offset,0,2147483647); CatalogInput::integer($limit,1,100); if($actorId!==null) CatalogInput::uuid($actorId);
        $date=$this->db->getAttribute(\PDO::ATTR_DRIVER_NAME)==='mysql' ? "DATE_FORMAT(FROM_UNIXTIME(created_at),'%Y-%m-%dT%H:%i:%s.000000Z')" : "strftime('%Y-%m-%dT%H:%M:%fZ',created_at,'unixepoch')";
        $union="(SELECT id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at FROM xp_catalog_audit UNION ALL SELECT id,actor_user_id,action,'user' AS entity_type,actor_user_id AS entity_id,NULL AS before_data,NULL AS after_data,".$date.' AS created_at FROM xp_auth_audit) a'; $params=$actorId===null ? [] : [$actorId]; $where=$actorId===null ? '' : ' WHERE a.actor_user_id=?';
        $total=(int)$this->query('SELECT COUNT(*) FROM '.$union.$where,$params)->fetchColumn(); $items=$this->query('SELECT a.*,u.display_name AS actor_name FROM '.$union.' LEFT JOIN xp_users u ON u.id=a.actor_user_id'.$where.' ORDER BY a.created_at DESC,a.id DESC LIMIT '.$limit.' OFFSET '.$offset,$params)->fetchAll(\PDO::FETCH_ASSOC);
        foreach($items as &$row) foreach(['before_data','after_data'] as $field) $row[$field]=$row[$field]===null ? null : json_decode($row[$field],false,32,JSON_THROW_ON_ERROR); unset($row); return compact('items','total','offset','limit');
    }
}
