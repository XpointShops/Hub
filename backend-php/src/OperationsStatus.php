<?php
declare(strict_types=1);
namespace XPoint;

final class OperationsStatus
{
    public function __construct(private readonly \PDO $db,private readonly AuthService $auth,private readonly array $config) {}
    public function get(string $token):array
    {
        $actor=$this->auth->authenticate($token); if(!$actor['is_owner']) throw new ApiError(403,'این بخش فقط در اختیار مدیرکل است.'); $schema=null;
        try { $database=$this->db->query('SELECT DATABASE()')->fetchColumn(); $runner=new MigrationRunner($this->db,$database); if($runner->status()['state']==='current') { $name=$this->db->query("SELECT name FROM xp_schema_migrations WHERE state='applied' ORDER BY name DESC LIMIT 1")->fetchColumn(); $schema=is_string($name) ? substr($name,0,4) : null; } } catch(\Throwable) { /* Lack of ledger access is unknown, never a guessed migration head. */ }
        $media=['state'=>'unavailable','active_version'=>null,'product_count'=>null,'activation_pending'=>null]; $publication=$media;
        try { new PrivateFiles($this->config['storage_root'],$this->config['public_root']); $media['state']='available'; } catch(\Throwable) {}
        try { $store=new PublicationStore($this->config['publication_root'],$this->config['public_root']); $pointer=$store->reader->current(); $publication=['state'=>'available','active_version'=>$pointer['version'] ?? null,'product_count'=>$pointer['product_count'] ?? null,'activation_pending'=>$store->journal()!==null]; } catch(\Throwable) {}
        $recovery=['state'=>'not_configured','backup'=>null,'restore'=>null]; if(isset($this->config['recovery_root'])) try { $recovery=(new RecoveryReceipts($this->config['recovery_root'],$this->config['public_root']))->status(); } catch(\Throwable) { $recovery=['state'=>'invalid','backup'=>null,'restore'=>null]; }
        $environment=$this->config['environment'] ?? 'staging'; if(!in_array($environment,['development','test','staging','production'],true)) throw new ApiError(503,'محیط برنامه معتبر نیست.'); return ['environment'=>$environment,'database'=>'available','schema_revision'=>$schema,'media'=>$media,'publication'=>$publication,'recovery'=>$recovery,'session_ttl_seconds'=>28800,'secure_cookies'=>true,'timezone'=>'Asia/Tehran','storage_currency'=>'rial','public_currency'=>'toman'];
    }
}
