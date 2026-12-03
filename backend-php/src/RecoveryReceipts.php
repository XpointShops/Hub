<?php
declare(strict_types=1);
namespace XPoint;

/** CLI writes immutable, non-PII receipts; owner dashboard reads only the latest two reports. */
final class RecoveryReceipts
{
    public function __construct(private readonly string $root,private readonly string $publicRoot) { new PrivateFiles($root,$publicRoot); }
    public function record(string $operation,string $manifestHash):void { if(!in_array($operation,['backup','restore-rehearsal'],true) || !preg_match('/\A[a-f0-9]{64}\z/D',$manifestHash)) throw new ApiError(503,'رسید بازیابی معتبر نیست.'); $now=new \DateTimeImmutable('now',new \DateTimeZone('UTC')); $receipt=['format'=>'xpoint-recovery-receipt/1','operation'=>$operation,'completed_at'=>$now->format('Y-m-d\TH:i:s.u\Z'),'manifest_sha256'=>$manifestHash]; (new PrivateWriter($this->root,$this->publicRoot))->immutable('receipts/'.$operation.'-'.$now->format('YmdHisu').'-'.bin2hex(random_bytes(6)).'.json',CatalogInput::json($receipt)); }
    public function status():array
    {
        $directory=$this->root.DIRECTORY_SEPARATOR.'receipts'; if(!file_exists($directory) && !is_link($directory)) return ['state'=>'not_reported','backup'=>null,'restore'=>null]; $reader=new PrivateFiles($directory,$this->publicRoot); $names=scandir($directory); if($names===false || count($names)>514) throw new ApiError(503,'تعداد یا انبار رسیدها نیازمند بررسی است.'); $latest=[];
        foreach($names as $name) { if($name==='.' || $name==='..') continue; if(!preg_match('/\A(backup|restore-rehearsal)-[0-9]{20}-[a-f0-9]{12}\.json\z/D',$name,$m)) throw new ApiError(503,'فایل ناشناخته در رسیدهای بازیابی.'); if(!isset($latest[$m[1]]) || strcmp($latest[$m[1]],$name)<0) $latest[$m[1]]=$name; }
        $result=['state'=>$latest ? 'reported' : 'not_reported','backup'=>null,'restore'=>null]; foreach($latest as $operation=>$name) { $r=json_decode($reader->read($name,2048),true,8,JSON_THROW_ON_ERROR); $keys=array_keys($r); sort($keys); if($keys!==['completed_at','format','manifest_sha256','operation'] || $r['format']!=='xpoint-recovery-receipt/1' || $r['operation']!==$operation || !is_string($r['manifest_sha256']) || !preg_match('/\A[a-f0-9]{64}\z/D',$r['manifest_sha256']) || !is_string($r['completed_at']) || !preg_match('/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z\z/D',$r['completed_at'])) throw new ApiError(503,'رسید بازیابی نامعتبر است.'); $date=new \DateTimeImmutable($r['completed_at']); if($date->format('Y-m-d\TH:i:s.u\Z')!==$r['completed_at']) throw new ApiError(503,'زمان رسید معتبر نیست.'); $result[$operation==='backup' ? 'backup' : 'restore']=$r; } return $result;
    }
}
