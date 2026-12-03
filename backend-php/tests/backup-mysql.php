<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
use XPoint\ApiError;
use XPoint\AuthProtocol;
use XPoint\AuthService;
use XPoint\BackupEngine;
use XPoint\CatalogInput;
use XPoint\CatalogService;
use XPoint\ContactService;
use XPoint\Database;
use XPoint\ImportService;
use XPoint\MediaService;
use XPoint\MigrationRunner;
use XPoint\PrivateTree;
use XPoint\PrivateWriter;
use XPoint\PublicationStore;
use XPoint\PublicCatalog;
use XPoint\PublisherService;
use XPoint\SnapshotBuilder;
use XPoint\SpreadsheetExport;
$path=getenv('XPOINT_LOCAL_MYSQL_TEST_CONFIG'); if(!$path) throw new RuntimeException('Local config absent'); $cfg=json_decode(file_get_contents($path),true,8,JSON_THROW_ON_ERROR); if(($cfg['host'] ?? null)!=='127.0.0.1' || ($cfg['local_ephemeral_only'] ?? false)!==true || !preg_match('/\Alocal_xptest_[a-f0-9]{8}\z/D',$cfg['database'] ?? '')) throw new RuntimeException('Local backup guard');
$admin=Database::connect(array_replace($cfg,['database'=>'mysql'])); $passed=0;
function verifyBackup(bool $condition,string $label):void { global $passed; if(!$condition) throw new RuntimeException($label); $passed++; echo 'PASS: backup: '.$label.PHP_EOL; }
function backupBlocked(callable $run,int $status):bool { try { $run(); } catch(ApiError $e) { return $e->status===$status; } return false; }
function backupSchema(string $suffix):PDO { global $cfg,$admin; if(!preg_match('/\A[a-z]+\z/D',$suffix)) throw new RuntimeException('Bad local suffix'); $name=$cfg['database'].'_'.$suffix; $admin->exec('CREATE DATABASE `'.$name.'` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'); $db=Database::connect(array_replace($cfg,['database'=>$name])); (new MigrationRunner($db,$name))->apply(true); return $db; }
$root=sys_get_temp_dir().DIRECTORY_SEPARATOR.'xpoint-backup-'.bin2hex(random_bytes(12)); mkdir($root,0700); foreach(['public','source-media','source-publications','backups','recovery','restored-media','restored-publications','rejected-media','rejected-publications'] as $dir) mkdir($root.'/'.$dir,0700); $root=realpath($root); $public=realpath($root.'/public');
$source=backupSchema('backupsource'); $secret=bin2hex(random_bytes(32)); $password=bin2hex(random_bytes(16)); $id=AuthProtocol::uuid(); $source->prepare('INSERT INTO xp_users(id,username,display_name,password_hash,is_active,is_owner,permissions,updated_at) VALUES(?,?,?,?,1,1,?,?)')->execute([$id,'fixture.backup.owner','مالک ساختگی بکاپ',AuthProtocol::hashPassword($password),'[]','2026-12-03T08:00:00.000000Z']); $auth=new AuthService($source,$secret); $login=$auth->login('fixture.backup.owner',$password,'192.0.2.180'); $token=$login['token']; $catalog=new CatalogService($source,$auth); $store=new PrivateWriter(realpath($root.'/source-media'),$public); $media=new MediaService($source,$auth,$catalog,$store);
$brand=$catalog->createBrand($token,['name'=>'برند تست بکاپ']); $category=$catalog->createCategory($token,['name'=>'گروه اصلی بکاپ','slug'=>'backup-root']); $child=$catalog->createCategory($token,['name'=>'زیرگروه بکاپ','slug'=>'backup-child','parent_id'=>$category['id']]); $p=$catalog->createProduct($token,['sku'=>'0000123','name'=>'محصول تست بکاپ','brand_id'=>$brand['id'],'category_id'=>$child['id'],'specifications'=>(object)['nested'=>(object)[]]]);
$p=$catalog->changePrice($token,$p['id'],['expected_revision'=>$p['revision'],'amount'=>'9000000000000000000','currency'=>'rial','business_date'=>'2026-12-03','confirmed'=>true]); $p=$catalog->changeInventory($token,$p['id'],['expected_revision'=>$p['revision'],'quantity'=>7,'availability_status'=>'موجود','confirmed'=>true]); $p=$catalog->patchProduct($token,$p['id'],['expected_revision'=>$p['revision'],'visibility_override'=>'inherit','is_draft'=>false,'confirmed'=>true]);
$im=imagecreatetruecolor(24,16); imagefill($im,0,0,imagecolorallocate($im,100,60,30)); ob_start(); imagepng($im); $png=ob_get_clean(); imagedestroy($im); $asset=$media->upload($token,$png,'image/png','synthetic.png'); $media->changeGallery($token,$p['id'],['items'=>[['media_id'=>$asset['id'],'role'=>'primary']],'expected_revision'=>$media->gallery($token,$p['id'])['revision'],'confirmed'=>true]);
$publication=new PublicationStore(realpath($root.'/source-publications'),$public); $publisher=new PublisherService($source,$auth,$catalog,new SnapshotBuilder($source,$media),$publication); $prepared=$publisher->prepare($token,['confirmed'=>true]); $publisher->activate($token,$prepared['version'],['confirmed'=>true,'expected_current_revision'=>null]);
$contacts=new ContactService($source,$auth,$catalog,$publication->reader,new SpreadsheetExport(realpath($root.'/source-media'),$public),$secret); $contacts->create(['request_id'=>AuthProtocol::uuid(),'product_id'=>$p['id'],'snapshot_version'=>$prepared['version'],'phone'=>'09120000000','consent'=>true,'save_customer'=>true,'full_name'=>'مشتری کاملاً ساختگی بکاپ'],'192.0.2.181');
$imports=new ImportService($source,$auth,$catalog,$store); $preview=$imports->stage($token,"sku,name\nbackup-added,Private import draft\n",'fixture.csv',['mode'=>'add','mapping'=>['sku'=>'sku','name'=>'name']]); $imports->apply($token,$preview['batch']['id'],['preview_digest'=>$preview['batch']['summary_json']['preview_digest'],'confirmed'=>true]);
$privateVersion=$publisher->prepare($token,['confirmed'=>true]);
$engine=new BackupEngine($source,realpath($root.'/source-media'),realpath($root.'/source-publications'),realpath($root.'/backups'),$public);
verifyBackup(backupBlocked(static fn()=>$engine->create(false),400),'backup requires explicit confirmation');
$receipt=$engine->create(true); $archive=$root.'/backups/'.$receipt['archive'];
verifyBackup($receipt['verified']===true && $receipt['table_count']===30 && $receipt['file_count']>=8,'all thirty tables, source uploads and published files are included');
verifyBackup(array_keys($receipt)===['archive','sha256','size_bytes','table_count','file_count','schema_sha256','verified'] && !str_contains(CatalogInput::json($receipt),'0912'),'receipt contains no account/customer values or secrets');
verifyBackup((new PublicCatalog($publication->reader))->handle('GET','/api/v1/catalog/current')->status===200,'backup leaves current catalog and data usable');
$target=backupSchema('backuptarget'); $restore=new BackupEngine($target,realpath($root.'/restored-media'),realpath($root.'/restored-publications'),realpath($root.'/backups'),$public);
verifyBackup(backupBlocked(static fn()=>$restore->restore($archive,$receipt['sha256'],false),400),'restore requires a separately confirmed fresh offline destination');
verifyBackup(backupBlocked(static fn()=>$restore->restore($archive,str_repeat('0',64),true),409) && (int)$target->query('SELECT COUNT(*) FROM xp_users')->fetchColumn()===0,'wrong archive checksum cannot write target');
$result=$restore->restore($archive,$receipt['sha256'],true);
verifyBackup($result['tables_reconciled']===30 && $result['files_reconciled']===$receipt['file_count'] && $result['foreign_keys_disabled']===false,'fresh restore reconciles every table and file without disabling foreign keys');
$restoredCatalog=new CatalogService($target,new AuthService($target,$secret)); $restored=$restoredCatalog->getProduct($token,$p['id']);
verifyBackup($restored['sku']==='0000123' && $restored['current_price_rial']==='9000000000000000000' && $restored['hq_quantity']===7 && $restored['category_id']===$child['id'],'SKU, exact BIGINT, independent stock, category IDs and owner/session survive');
verifyBackup((int)$target->query('SELECT COUNT(*) FROM xp_import_batches')->fetchColumn()===1 && (int)$target->query('SELECT COUNT(*) FROM xp_customers')->fetchColumn()===1,'import provenance and private consent registry survive');
$restoredPublication=new PublicationStore(realpath($root.'/restored-publications'),$public); $reader=new PublicCatalog($restoredPublication->reader); verifyBackup($reader->handle('GET','/api/v1/catalog/current')->body===(new PublicCatalog($publication->reader))->handle('GET','/api/v1/catalog/current')->body,'published pointer and complete catalog are byte-compatible after restore');
verifyBackup(backupBlocked(static fn()=>$restore->restore($archive,$receipt['sha256'],true),409),'a second restore refuses existing data and files instead of overwriting');
$bad=$root.'/backups/tampered-fixture.zip'; copy($archive,$bad); chmod($bad,0600); $zip=new ZipArchive(); $zip->open($bad); $zip->addFromString('payload/media/../../escape','bad'); $zip->close();
$rejectDB=backupSchema('backuprejected'); $rejected=new BackupEngine($rejectDB,realpath($root.'/rejected-media'),realpath($root.'/rejected-publications'),realpath($root.'/backups'),$public);
verifyBackup(backupBlocked(static fn()=>$rejected->restore($bad,hash_file('sha256',$bad),true),422) && (int)$rejectDB->query('SELECT COUNT(*) FROM xp_users')->fetchColumn()===0,'unexpected or traversal ZIP entry is rejected before database mutation');
$bad2=$root.'/backups/corrupt-fixture.zip'; copy($archive,$bad2); chmod($bad2,0600); $zip=new ZipArchive(); $zip->open($bad2); $zip->addFromString('database/xp_users.ndjson',"{}\n"); $zip->close();
verifyBackup(backupBlocked(static fn()=>$rejected->restore($bad2,hash_file('sha256',$bad2),true),409),'changed row content with a new outer checksum still fails inner receipts');
verifyBackup((new PrivateTree(realpath($root.'/rejected-media'),$public))->files()===[] && (new PrivateTree(realpath($root.'/rejected-publications'),$public))->files()===[],'failed archive validation leaves target stores empty');
verifyBackup($reader->handle('GET','/api/v1/catalog/versions/'.$privateVersion['version'].'/data.json')->status===404,'restoring a prepared private version does not publish it');
$rejectDB->exec("CREATE TRIGGER xp_fail_restore BEFORE INSERT ON xp_contact_requests FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic restore failure'");
$failed=false; try { $rejected->restore($archive,$receipt['sha256'],true); } catch(PDOException) { $failed=true; }
verifyBackup($failed && (int)$rejectDB->query('SELECT COUNT(*) FROM xp_users')->fetchColumn()===0 && (int)$rejectDB->query('SELECT COUNT(*) FROM xp_products')->fetchColumn()===0 && !$rejectDB->inTransaction(),'mid-restore SQL failure rolls all table inserts back');
verifyBackup((new PrivateTree(realpath($root.'/rejected-publications'),$public))->files()===[],'SQL failure cannot expose a restored pointer');
$rejectDB->exec('DROP TRIGGER xp_fail_restore');
verifyBackup($rejected->restore($archive,$receipt['sha256'],true)['tables_reconciled']===30,'a clean retry after transaction failure restores without deleting target data');
// Optional real HTTP test fixture: only the owned loopback MariaDB and synthetic accounts.
if(getenv('XPOINT_LOCAL_PHP_HTTP_FIXTURE')) {
    $httpPath=getenv('XPOINT_LOCAL_PHP_HTTP_FIXTURE'); $httpBase=dirname($httpPath); $web=realpath($httpBase.'/host/public_html'); $private=realpath($httpBase.'/host/xpoint-private'); $origin=getenv('XPOINT_LOCAL_PHP_HTTP_ORIGIN');
    if(!$web || !$private || !is_string($origin) || !preg_match('~\Ahttps://127\.0\.0\.1:[0-9]{4,5}\z~D',$origin)) throw new RuntimeException('Invalid local HTTP fixture guard');
    $runtimeUser='localweb_'.bin2hex(random_bytes(6)); $runtimePassword=bin2hex(random_bytes(24)); $admin->exec("CREATE USER '".$runtimeUser."'@'127.0.0.1' IDENTIFIED BY '".$runtimePassword."'");
    $database=$source->query('SELECT DATABASE()')->fetchColumn(); foreach(XPoint\RuntimePrivileges::WRITE_TABLES as $table) $admin->exec("GRANT SELECT,INSERT,UPDATE ON `".$database."`.".$table." TO '".$runtimeUser."'@'127.0.0.1'"); foreach(XPoint\RuntimePrivileges::DELETE_TABLES as $table) $admin->exec("GRANT DELETE ON `".$database."`.".$table." TO '".$runtimeUser."'@'127.0.0.1'");
    foreach(XPoint\RuntimePrivileges::READ_TABLES as $table) $admin->exec("GRANT SELECT ON `".$database."`.".$table." TO '".$runtimeUser."'@'127.0.0.1'");
    $application=['format_version'=>1,'application'=>['public_root'=>$web,'storage_root'=>realpath($root.'/source-media'),'temporary_root'=>realpath($root.'/source-media'),'publication_root'=>realpath($root.'/source-publications'),'recovery_root'=>realpath($root.'/recovery'),'secret_key'=>$secret,'origins'=>[$origin],'database'=>array_replace($cfg,['database'=>$database,'username'=>$runtimeUser,'password'=>$runtimePassword])],'backup_root'=>realpath($root.'/backups')];
    $operations=['format_version'=>1,'application_config'=>$private.DIRECTORY_SEPARATOR.'application.json','database'=>array_replace($cfg,['database'=>$database])];
    foreach(['application.json'=>$application,'operations.json'=>$operations] as $name=>$data) { file_put_contents($private.DIRECTORY_SEPARATOR.$name,CatalogInput::json($data)); chmod($private.DIRECTORY_SEPARATOR.$name,0600); }
    file_put_contents($httpPath,CatalogInput::json(['origin'=>$origin,'username'=>'fixture.backup.owner','password'=>$password,'product_id'=>$p['id'],'category_id'=>$child['id'],'current_version'=>$prepared['version'],'private_version'=>$privateVersion['version'],'public_root'=>$web,'private_root'=>$private])); chmod($httpPath,0600);
}
echo 'MYSQL BACKUP RESTORE: '.$passed.' passed; synthetic fresh schemas/private files only; no hosting or live restore.'.PHP_EOL;
