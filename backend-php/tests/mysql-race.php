<?php
declare(strict_types=1);
// Synthetic local race worker. PHP runtime code never starts processes.
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
use XPoint\ApiError;
use XPoint\AuthService;
use XPoint\CatalogService;
use XPoint\Database;
$config=json_decode(file_get_contents(getenv('XPOINT_LOCAL_MYSQL_TEST_CONFIG')),true,8,JSON_THROW_ON_ERROR);
if(($config['host'] ?? null)!=='127.0.0.1' || ($config['local_ephemeral_only'] ?? false)!==true || !preg_match('/\Alocal_xptest_[a-f0-9]{8}\z/D',$config['database'] ?? '')) throw new RuntimeException('Not a local test');
$payload=json_decode(file_get_contents(getenv('XPOINT_LOCAL_MYSQL_RACE_PAYLOAD')),true,8,JSON_THROW_ON_ERROR);
$db=Database::connect($config); $catalog=new CatalogService($db,new AuthService($db,$payload['secret']));
if(($argv[1] ?? '')==='verify') {
    $generation=(int)$db->query('SELECT generation FROM xp_catalog_mutex')->fetchColumn(); $audit=(int)$db->query('SELECT COUNT(*) FROM xp_catalog_audit')->fetchColumn();
    if($generation!==$payload['generation']+1 || $audit!==$payload['audit_count']+1) throw new RuntimeException('Race produced partial/double commit');
    $row=$catalog->getProduct($payload['token'],$payload['product_id']); if(!in_array($row['description'],['race-a','race-b'],true)) throw new RuntimeException('Race winner content absent');
    echo "MYSQL RACE: 1 committed; 1 stale rejected; single audit and generation increment.\n"; exit;
}
if(!in_array($argv[1] ?? '',['race-a','race-b'],true)) exit(1);
try { $catalog->patchProduct($payload['token'],$payload['product_id'],['description'=>$argv[1],'expected_revision'=>$payload['revision']]); echo "200\n"; }
catch(ApiError $error) { echo $error->status."\n"; if($error->status!==409) exit(1); }
