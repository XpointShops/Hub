<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
use XPoint\ApiError;
use XPoint\Database;
use XPoint\MigrationRunner;
$path=getenv('XPOINT_LOCAL_MYSQL_TEST_CONFIG'); if(!$path) throw new RuntimeException('Local config absent'); $cfg=json_decode(file_get_contents($path),true,8,JSON_THROW_ON_ERROR); if(($cfg['host'] ?? null)!=='127.0.0.1' || ($cfg['local_ephemeral_only'] ?? false)!==true || !preg_match('/\Alocal_xptest_[a-f0-9]{8}\z/D',$cfg['database'] ?? '')) throw new RuntimeException('Local migration guard');
$admin=Database::connect(array_replace($cfg,['database'=>'mysql'])); $passed=0;
function verify(bool $condition,string $label):void { global $passed; if(!$condition) throw new RuntimeException($label); $passed++; echo 'PASS: migrations: '.$label.PHP_EOL; }
function blocked(callable $run,int $status):bool { try { $run(); } catch(ApiError $e) { return $e->status===$status; } return false; }
function freshSchema(string $suffix):array { global $cfg,$admin; if(!preg_match('/\A[a-z]+\z/D',$suffix)) throw new RuntimeException('Bad local suffix'); $name=$cfg['database'].'_'.$suffix; $admin->exec('CREATE DATABASE `'.$name.'` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'); $db=Database::connect(array_replace($cfg,['database'=>$name])); return [$db,new MigrationRunner($db,$name),$name]; }
verify(MigrationRunner::statements("-- comment;\nSELECT 'a;b',\"c;d\"; /* ; */ SELECT 'it''s;safe'; # end\n")===["SELECT 'a;b',\"c;d\"","SELECT 'it''s;safe'"],'SQL splitting preserves quoted semicolons and removes comments');
verify(blocked(static fn()=>MigrationRunner::statements("SELECT 'unterminated"),503),'incomplete SQL is rejected before mutation');
[$db,$runner,$name]=freshSchema('schema');
verify($runner->status()===['state'=>'uninstalled','applied'=>0,'pending'=>11],'status inspects fresh schema without installing');
verify(blocked(static fn()=>$runner->apply(false),400) && (int)$db->query('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()')->fetchColumn()===0,'missing confirmation writes no ledger or table');
$result=$runner->apply(true); verify($result['state']==='current' && $result['applied']===11 && $result['executed_statements']>30,'all eleven locked migrations apply with real foreign keys');
verify($runner->apply(true)['executed_statements']===0,'second invocation is idempotent and executes no DDL');
verify((int)$db->query('SELECT COUNT(*) FROM xp_users')->fetchColumn()===0 && (int)$db->query('SELECT COUNT(*) FROM xp_products')->fetchColumn()===0,'installer does not seed a real or synthetic owner/product');
$original=$db->query("SELECT sha256 FROM xp_schema_migrations WHERE name='0001_auth_foundation.sql'")->fetchColumn(); $db->exec("UPDATE xp_schema_migrations SET sha256=REPEAT('0',64) WHERE name='0001_auth_foundation.sql'"); verify(blocked(static fn()=>$runner->apply(true),409),'changed checksum blocks all further migration writes'); $db->prepare("UPDATE xp_schema_migrations SET sha256=? WHERE name='0001_auth_foundation.sql'")->execute([$original]);
$other=Database::connect(array_replace($cfg,['database'=>$name])); $lock='xpoint-schema-'.substr(hash('sha256',$name),0,40); $q=$other->prepare('SELECT GET_LOCK(?,0)'); $q->execute([$lock]); try { verify(blocked(static fn()=>$runner->apply(true),409),'concurrent migration is refused by database-scoped lock'); } finally { $q=$other->prepare('SELECT RELEASE_LOCK(?)'); $q->execute([$lock]); }
[$partial,,$partialName]=freshSchema('partial'); $crash=new MigrationRunner($partial,$partialName,static function():void { throw new RuntimeException('Synthetic outage after committed DDL before receipt'); }); try { $crash->apply(true); throw new LogicException('Fault not injected'); } catch(RuntimeException $e) { if(!str_contains($e->getMessage(),'Synthetic outage')) throw $e; }
verify((int)$partial->query("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='xp_users'")->fetchColumn()===1 && blocked(static fn()=>(new MigrationRunner($partial,$partialName))->apply(true),409),'ambiguous DDL crash is detected and never replayed or auto-adopted');
[$existing,$reject]=freshSchema('existing'); $existing->exec('CREATE TABLE xp_existing(id INT)'); verify(blocked(static fn()=>$reject->apply(true),409),'preexisting untracked application tables cannot be silently adopted');
verify(blocked(static fn()=>new MigrationRunner($db,$partialName),503),'wrong selected database fails before migration');
echo 'MYSQL MIGRATIONS: '.$passed.' passed; fresh synthetic schemas only; no hosting DDL.'.PHP_EOL;
