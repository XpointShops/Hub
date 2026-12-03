<?php
declare(strict_types=1);
// Test harness only: ephemeral portable server bound to 127.0.0.1, never the hosting account.
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
use XPoint\Database;
use XPoint\ApiError;
use XPoint\AuthProtocol;
use XPoint\AuthService;
use XPoint\CatalogService;
use XPoint\TagService;
use XPoint\RuntimePrivileges;
$path=getenv('XPOINT_LOCAL_MYSQL_TEST_CONFIG');
if(!$path) throw new RuntimeException('No local test config');
$config=json_decode(file_get_contents($path),true,8,JSON_THROW_ON_ERROR);
if(($config['host'] ?? null)!=='127.0.0.1' || ($config['local_ephemeral_only'] ?? false)!==true || !is_int($config['port'] ?? null) || $config['port']<1024 || !preg_match('/\Alocal_xptest_[a-f0-9]{8}\z/D',$config['database'] ?? '')) throw new RuntimeException('Local ephemeral guard failed');
$database=$config['database']; $config['database']='mysql'; $db=Database::connect($config);
if(($argv[1] ?? '')==='shutdown') { $db->exec('SHUTDOWN'); echo "Owned ephemeral MariaDB stopped.\n"; }
elseif(($argv[1] ?? '')==='prepare') { $db->exec('CREATE DATABASE `'.$database.'` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'); echo "Empty local test schema created; no hosting access.\n"; }
elseif(($argv[1] ?? '')==='ready') echo "Owned ephemeral MariaDB ready.\n";
elseif(($argv[1] ?? '')==='limited-runtime') {
    // Synthetic local DB account only, on the newly owned portable test server.
    // No hosting account, GRANT option, DDL, DELETE, global or cross-schema access.
    $stage='resolve-owned-test-peer';
    try {
        // A loopback-published Docker DB sees its private bridge gateway, not 127.0.0.1.
        // Grant this disposable user only to that exact observed private IPv4, never '%'.
        $peer=(string)$db->query('SELECT HOST FROM information_schema.PROCESSLIST WHERE ID=CONNECTION_ID()')->fetchColumn();
        $accountHost=preg_replace('/:[0-9]+$/D','',$peer);
        if($accountHost==='localhost') $accountHost='127.0.0.1';
        if(!filter_var($accountHost,FILTER_VALIDATE_IP,FILTER_FLAG_IPV4) || !preg_match('/\A(?:127\.0\.0\.1|10\.[0-9.]+|192\.168\.[0-9.]+|172\.(?:1[6-9]|2[0-9]|3[01])\.[0-9.]+)\z/D',$accountHost)) throw new RuntimeException('Non-private test peer refused');
        $stage='create-scoped-test-user';
        $name='localrt_'.bin2hex(random_bytes(6)); $password=bin2hex(random_bytes(24));
        $db->exec("CREATE USER '".$name."'@'".$accountHost."' IDENTIFIED BY '".$password."'");
        foreach(RuntimePrivileges::WRITE_TABLES as $table) $db->exec("GRANT SELECT, INSERT, UPDATE ON `".$database."`.".$table." TO '".$name."'@'".$accountHost."'");
        foreach(RuntimePrivileges::DELETE_TABLES as $table) $db->exec("GRANT DELETE ON `".$database."`.".$table." TO '".$name."'@'".$accountHost."'");
        $db->exec('CREATE TABLE `'.$database.'`.xp_schema_migrations (id INT)');
        foreach(RuntimePrivileges::READ_TABLES as $table) $db->exec("GRANT SELECT ON `".$database."`.".$table." TO '".$name."'@'".$accountHost."'");
        $stage='connect-scoped-test-user';
        $limited=Database::connect(array_replace($config,['database'=>$database,'username'=>$name,'password'=>$password]));
        $stage='deny-excess-test-privileges';
        $checks=0;
        foreach(['CREATE TABLE xp_forbidden (id INT)','ALTER TABLE xp_products ADD forbidden INT','DROP TABLE xp_products','DELETE FROM xp_products','SELECT User FROM mysql.user','CREATE DATABASE forbidden_schema','UPDATE xp_schema_migrations SET id=2','DELETE FROM xp_users','DELETE FROM xp_product_prices','DELETE FROM xp_contact_requests'] as $sql) {
            try { $limited->exec($sql); throw new RuntimeException('Excess runtime privilege accepted'); }
            catch(PDOException $error) { if(!in_array((int)($error->errorInfo[1] ?? 0),[1044,1142,1227],true)) throw $error; $checks++; }
        }
        $stage='exercise-permitted-transactions';
        $payload=json_decode(file_get_contents(getenv('XPOINT_LOCAL_MYSQL_RACE_PAYLOAD')),true,8,JSON_THROW_ON_ERROR);
        $catalog=new CatalogService($limited,new AuthService($limited,$payload['secret']));
        $before=$catalog->getProduct($payload['token'],$payload['product_id']);
        $after=$catalog->patchProduct($payload['token'],$payload['product_id'],['description'=>'limited-runtime-write','expected_revision'=>$before['revision']]);
        if($after['description']!=='limited-runtime-write' || $after['revision']===$before['revision']) throw new RuntimeException('Limited runtime could not commit/audit an ordinary update');
        $tags=new TagService($limited,new AuthService($limited,$payload['secret']),$catalog);
        $tag=$tags->create($payload['token'],['name'=>'برچسب تست دسترسی محدود']); $p=$tags->product($payload['token'],$payload['product_id']);
        $p=$tags->changeProduct($payload['token'],$payload['product_id'],['expected_revision'=>$p['revision'],'tag_ids'=>[$tag['id']],'operation'=>'add','confirmed'=>true]);
        $p=$tags->changeProduct($payload['token'],$payload['product_id'],['expected_revision'=>$p['revision'],'tag_ids'=>[$tag['id']],'operation'=>'remove','confirmed'=>true]);
        if(in_array($tag['id'],array_column($p['items'],'id'),true)) throw new RuntimeException('Scoped relation removal failed');
        $limited->beginTransaction();
        try {
            // Exercise every declared application table under a real runtime DB account.
            // Zero-row writes validate privileges and SQL execution without changing data.
            foreach(RuntimePrivileges::WRITE_TABLES as $table) { $limited->query('SELECT * FROM '.$table.' LIMIT 1'); $column=$limited->query('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=\''.$table.'\' ORDER BY ORDINAL_POSITION LIMIT 1')->fetchColumn(); if(!is_string($column) || !preg_match('/\A[a-z_]+\z/D',$column)) throw new RuntimeException('Runtime table not visible'); $limited->exec('UPDATE '.$table.' SET '.$column.'='.$column.' WHERE 1=0'); }
            foreach(RuntimePrivileges::DELETE_TABLES as $table) $limited->exec('DELETE FROM '.$table.' WHERE 1=0');
        } finally { $limited->rollBack(); }
        echo 'MYSQL LEAST PRIVILEGE: '.$checks.' excess operations denied; '.count(RuntimePrivileges::WRITE_TABLES).' table read/update privileges and '.count(RuntimePrivileges::DELETE_TABLES)." scoped relation/counter deletes passed; ordinary catalog/tag transaction audited.\n";
    } catch(Throwable $error) { fwrite(STDERR,'Local least-privilege test failed: '.get_class($error).' ('.$stage.")\n"); exit(1); }
}
else exit(1);
