<?php
declare(strict_types=1);
// EXPLICIT OPERATOR USE ONLY. Requires a fresh, dedicated, empty test database.
// This is not an installer and never reads the Python/production configuration.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/bootstrap.php';
use XPoint\ApiError;
use XPoint\AuthProtocol;
use XPoint\AuthService;
use XPoint\Database;
use XPoint\PrivateFiles;

$step = 'private-config';
try {
    if (getenv('XPOINT_ISOLATED_MYSQL_TEST') !== 'CONFIRM-NEW-EMPTY-TEST-DATABASE' || count($argv) !== 3) throw new RuntimeException('Explicit dedicated test confirmation and private config/public-root paths are required');
    $configPath = realpath($argv[1]);
    if ($configPath === false || is_link($argv[1])) throw new RuntimeException('Private test config is unavailable');
    $private = new PrivateFiles(dirname($configPath), $argv[2]);
    $config = json_decode($private->read(basename($configPath), 16384), true, 16, JSON_THROW_ON_ERROR);
    if (!preg_match('~\A[a-zA-Z0-9]+_xptest_[a-f0-9]{8}\z~D', $config['database'] ?? '')) throw new RuntimeException('Only the reserved new test-database naming pattern is allowed');
    if (!extension_loaded('mbstring') || !in_array('argon2id', password_algos(), true)) throw new RuntimeException('Required auth capabilities are unavailable');
    $step = 'database-connect';
    $db = Database::connect($config);
    $step = 'empty-test-database-guard';
    if ($db->query('SELECT DATABASE()')->fetchColumn() !== $config['database']) throw new RuntimeException('Connected database identity differs');
    if ((int) $db->query('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()')->fetchColumn() !== 0) throw new RuntimeException('Test database must be empty; no existing table will be overwritten');
    $version = $db->query('SELECT VERSION()')->fetchColumn();
    preg_match_all('~[0-9]+\.[0-9]+\.[0-9]+~', $version, $versions);
    $maria = stripos($version, 'MariaDB') !== false;
    $actualVersion = $maria ? end($versions[0]) : ($versions[0][0] ?? '0.0.0');
    if (!$actualVersion || version_compare($actualVersion, $maria ? '10.6.0' : '8.0.16', '<')) throw new RuntimeException('Database version lacks the required constraint contract');
    $engines = $db->query('SHOW ENGINES')->fetchAll();
    if (!array_filter($engines, static fn(array $row): bool => $row['Engine'] === 'InnoDB' && in_array($row['Support'], ['DEFAULT','YES'], true))) throw new RuntimeException('Transactional InnoDB is required');
    $step = 'fresh-auth-schema';
    $sql = file_get_contents(dirname(__DIR__) . '/migrations/0001_auth_foundation.sql');
    if ($sql === false) throw new RuntimeException('Test schema source is unavailable');
    foreach (explode(';', $sql) as $statement) if (trim($statement) !== '') $db->exec($statement);
    $step = 'auth-permissions-transaction-tests';
    $password = bin2hex(random_bytes(16)); $hash = AuthProtocol::hashPassword($password); $secret = bin2hex(random_bytes(32)); $user = AuthProtocol::uuid();
    $db->prepare('INSERT INTO xp_users (id,username,display_name,password_hash,is_active,is_owner,permissions) VALUES (?,?,?,?,1,0,?)')->execute([$user,'fixture.mysql','فقط تست موقت',$hash,'["products.manage"]']);
    $service = new AuthService($db, $secret); $login = $service->login('fixture.mysql',$password,'192.0.2.50');
    if ($service->authenticate($login['token'])['permissions'] !== ['products.manage']) throw new RuntimeException('Committed session contract differs');
    $checks = 1;
    try { $service->requirePermission($login['token'],'catalog.publish'); throw new RuntimeException('Operator escalation accepted'); } catch (ApiError $error) { if ($error->status !== 403) throw $error; $checks++; }
    $db->exec("UPDATE xp_users SET permissions='[]'");
    try { $service->requirePermission($login['token'],'products.manage'); throw new RuntimeException('Revocation was not effective'); } catch (ApiError $error) { if ($error->status !== 403) throw $error; $checks++; }
    $service->logout($login['token'],$login['session']['csrf_token']);
    try { $service->authenticate($login['token']); throw new RuntimeException('Revoked session accepted'); } catch (ApiError $error) { if ($error->status !== 401) throw $error; $checks++; }
    $before = (int) $db->query('SELECT COUNT(*) FROM xp_user_sessions')->fetchColumn();
    try { Database::transaction($db, static function () use ($db): void { $db->prepare('INSERT INTO xp_user_sessions (id,user_id,token_digest,created_at,expires_at) VALUES (?,?,?,?,?)')->execute([AuthProtocol::uuid(),AuthProtocol::uuid(),str_repeat('f',64),1,2]); }); throw new RuntimeException('Foreign key was not enforced'); } catch (PDOException) { if ($db->inTransaction()) throw new RuntimeException('Transaction not rolled back'); $checks++; }
    if ((int) $db->query('SELECT COUNT(*) FROM xp_user_sessions')->fetchColumn() !== $before) throw new RuntimeException('Failed write persisted');
    for ($attempt=0;$attempt<10;$attempt++) { try { $service->login('missing.fixture','not-a-password','192.0.2.51'); throw new RuntimeException('Unknown account accepted'); } catch (ApiError $error) { if ($error->status !== 401) throw $error; } }
    try { $service->login('missing.fixture','not-a-password','192.0.2.51'); throw new RuntimeException('Rate limit was not enforced'); } catch (ApiError $error) { if ($error->status !== 429) throw $error; $checks++; }
    $db->exec('UPDATE xp_users SET is_active=0');
    echo json_encode(['state'=>'isolated-mysql-auth-foundation-passed','checks'=>$checks,'database_version'=>$version,'tables_created'=>4,'real_accounts_created'=>false,'public_exposure_changed'=>false,'full_php_port_ready'=>false],JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR) . PHP_EOL;
} catch (Throwable $error) {
    // No DSN, password, SQL parameters, stack trace or credentials enter operator logs.
    fwrite(STDERR, 'PRIVATE MYSQL FOUNDATION EXIT: 1 (step=' . $step . '; type=' . get_class($error) . ")\n"); exit(1);
}
