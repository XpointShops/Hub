<?php
declare(strict_types=1);
namespace XPoint;

/** CLI-only migration engine. MySQL DDL is NOT transactional: ambiguous interruptions halt. */
final class MigrationRunner
{
    private \Closure|null $fault;
    public function __construct(private readonly \PDO $db,private readonly string $database,?callable $fault=null) { if($db->getAttribute(\PDO::ATTR_DRIVER_NAME)!=='mysql' || !preg_match('/\A[a-zA-Z0-9_]{1,64}\z/D',$database) || in_array(strtolower($database),['mysql','sys','information_schema','performance_schema'],true) || $db->query('SELECT DATABASE()')->fetchColumn()!==$database) throw new ApiError(503,'دیتابیس مقصد مهاجرت معتبر نیست.'); $this->fault=$fault===null ? null : \Closure::fromCallable($fault); }
    private function query(string $sql,array $params=[]):\PDOStatement { $q=$this->db->prepare($sql); $q->execute($params); return $q; }
    public static function statements(string $sql):array
    {
        if(strlen($sql)>1048576 || str_contains($sql,"\0")) throw new ApiError(503,'فایل مهاجرت معتبر نیست.'); $statements=[]; $buffer=''; $quote=null; $comment=null; $n=strlen($sql);
        for($i=0;$i<$n;$i++) { $c=$sql[$i]; $next=$sql[$i+1] ?? '';
            if($comment==='line') { if($c==="\n") { $comment=null; $buffer.="\n"; } continue; }
            if($comment==='block') { if($c==='*' && $next==='/') { $comment=null; $i++; $buffer.=' '; } continue; }
            if($quote!==null) { $buffer.=$c; if($c==='\\' && $quote!=='`' && $next!=='') { $buffer.=$next; $i++; } elseif($c===$quote) { if($next===$quote) { $buffer.=$next; $i++; } else $quote=null; } continue; }
            if($c==='-' && $next==='-' && ctype_space($sql[$i+2] ?? "\n") || $c==='#') { $comment='line'; if($c==='-') $i++; continue; }
            if($c==='/' && $next==='*') { if(($sql[$i+2] ?? '')==='!') throw new ApiError(503,'فرمان شرطی در مهاجرت مجاز نیست.'); $comment='block'; $i++; continue; }
            if(in_array($c,["'",'"','`'],true)) $quote=$c;
            if($c===';') { if(trim($buffer)!=='') $statements[]=trim($buffer); $buffer=''; } else $buffer.=$c;
        }
        if($quote!==null || $comment==='block') throw new ApiError(503,'مهاجرت ناقص است.'); if(trim($buffer)!=='') $statements[]=trim($buffer); return $statements;
    }
    private function steps():array { $root=dirname(__DIR__).'/migrations'; $bytes=file_get_contents($root.'/manifest.json'); if($bytes===false) throw new ApiError(503,'فهرست مهاجرت در دسترس نیست.'); $manifest=json_decode($bytes,true,8,JSON_THROW_ON_ERROR); if(!is_array($manifest) || !array_is_list($manifest) || count($manifest)<1 || count($manifest)>100) throw new ApiError(503,'فهرست مهاجرت معتبر نیست.'); $steps=[]; foreach($manifest as $i=>$entry) { if(!is_array($entry) || array_keys($entry)!==['name','sha256'] || !is_string($entry['name']) || !preg_match('/\A'.sprintf('%04d',$i+1).'_[a-z_]+\.sql\z/D',$entry['name']) || !preg_match('/\A[a-f0-9]{64}\z/D',$entry['sha256'] ?? '')) throw new ApiError(503,'ترتیب مهاجرت معتبر نیست.'); $path=$root.'/'.$entry['name']; if(is_link($path) || !is_file($path) || filesize($path)>1048576) throw new ApiError(503,'فایل مهاجرت معتبر نیست.'); $sql=file_get_contents($path); if($sql===false || !hash_equals($entry['sha256'],hash('sha256',$sql))) throw new ApiError(503,'checksum مهاجرت تغییر کرده است.'); $steps[$entry['name']]=['sha256'=>$entry['sha256'],'statements'=>self::statements($sql)]; } return $steps; }
    private function ledgerExists():bool { return (int)$this->query("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='xp_schema_migrations'")->fetchColumn()===1; }
    private function check(array $steps):array { $rows=$this->db->query('SELECT * FROM xp_schema_migrations ORDER BY name')->fetchAll(\PDO::FETCH_ASSOC); $seen=[]; foreach($rows as $i=>$r) { $step=$steps[$r['name']] ?? null; if($step===null || array_keys($steps)[$i]!==$r['name'] || !hash_equals($step['sha256'],$r['sha256']) || (int)$r['total_statements']!==count($step['statements']) || !in_array($r['state'],['applying','applied'],true) || (int)$r['next_statement']>count($step['statements']) || (int)$r['next_statement']<0) throw new ApiError(409,'سابقه و فایل مهاجرت هماهنگ نیستند؛ تغییری اعمال نشد.'); if($r['inflight_statement']!==null) throw new ApiError(409,'نتیجه یک DDL قبلی نامشخص است؛ ابتدا با بررسی schema رفع ابهام شود. اجرای خودکار تکرار نشد.'); if($r['state']==='applied' && (int)$r['next_statement']!==count($step['statements'])) throw new ApiError(409,'سابقه مهاجرت ناقص است.'); $seen[$r['name']]=$r; } return $seen; }
    public function status():array { $steps=$this->steps(); if(!$this->ledgerExists()) return ['state'=>'uninstalled','applied'=>0,'pending'=>count($steps)]; $seen=$this->check($steps); $complete=count(array_filter($seen,static fn(array $r):bool=>$r['state']==='applied')); return ['state'=>$complete===count($steps) ? 'current' : 'pending','applied'=>$complete,'pending'=>count($steps)-$complete]; }
    public function apply(bool $confirmed):array
    {
        if(!$confirmed) throw new ApiError(400,'تأیید اجرای مهاجرت لازم است.'); if($this->db->inTransaction()) throw new \LogicException('DDL cannot run inside a transaction'); $steps=$this->steps(); $lock='xpoint-schema-'.substr(hash('sha256',$this->database),0,40); if((int)$this->query('SELECT GET_LOCK(?,0)',[$lock])->fetchColumn()!==1) throw new ApiError(409,'مهاجرت دیگری در حال اجراست.');
        try {
            if(!$this->ledgerExists()) { $tables=$this->db->query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()')->fetchAll(\PDO::FETCH_COLUMN); foreach($tables as $table) if(str_starts_with($table,'xp_')) throw new ApiError(409,'دیتابیس حاوی جدول بدون سابقه نصب است؛ پذیرفتن خودکار آن مجاز نیست.'); $this->db->exec("CREATE TABLE xp_schema_migrations(name VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,state VARCHAR(16) CHARACTER SET ascii NOT NULL,next_statement INT NOT NULL,total_statements INT NOT NULL,inflight_statement INT NULL,updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL) ENGINE=InnoDB"); }
            $seen=$this->check($steps); $executed=0;
            foreach($steps as $name=>$step) { $row=$seen[$name] ?? null; if(($row['state'] ?? null)==='applied') continue; $now=static fn():string=>(new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.u\Z'); if($row===null) $this->query('INSERT INTO xp_schema_migrations(name,sha256,state,next_statement,total_statements,updated_at) VALUES(?,?,\'applying\',0,?,?)',[$name,$step['sha256'],count($step['statements']),$now()]); $start=(int)($row['next_statement'] ?? 0);
                foreach($step['statements'] as $index=>$sql) if($index>=$start) { $this->query('UPDATE xp_schema_migrations SET inflight_statement=?,updated_at=? WHERE name=?',[$index,$now(),$name]); $this->db->exec($sql); if($this->fault!==null) ($this->fault)('after_ddl',$name,$index); $this->query('UPDATE xp_schema_migrations SET next_statement=?,inflight_statement=NULL,updated_at=? WHERE name=?',[$index+1,$now(),$name]); $executed++; }
                $this->query('UPDATE xp_schema_migrations SET state=\'applied\',updated_at=? WHERE name=?',[$now(),$name]);
            } return $this->status()+['executed_statements'=>$executed];
        } finally { $this->query('SELECT RELEASE_LOCK(?)',[$lock]); }
    }
}
