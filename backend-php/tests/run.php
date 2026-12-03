<?php
declare(strict_types=1);
// Native PHP tests. SQLite is deliberately an auth-test double, NOT MySQL integration evidence.
if (PHP_SAPI !== 'cli') exit(1);
require dirname(__DIR__) . '/bootstrap.php';
use XPoint\ApiError;
use XPoint\AuthProtocol;
use XPoint\AuthApi;
use XPoint\AuthService;
use XPoint\Database;
use XPoint\HostProfile;
use XPoint\Response;

$passed = 0;
function check(bool $condition, string $label): void { if (!$condition) throw new RuntimeException($label); }
function equal(mixed $actual, mixed $expected): void { check($actual === $expected, 'Values differ'); }
function fails(callable $operation, int $status): void { try { $operation(); } catch (ApiError $error) { equal($error->status, $status); return; } throw new RuntimeException('Expected failure did not occur'); }
function test(string $label, callable $operation): void { global $passed; $operation(); $passed++; echo "PASS: $label\n"; }

function database(): PDO {
    $db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $db->exec('PRAGMA foreign_keys=ON');
    $db->exec('CREATE TABLE xp_users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, is_active INTEGER NOT NULL, is_owner INTEGER NOT NULL, permissions TEXT NOT NULL)');
    $db->exec('CREATE TABLE xp_user_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES xp_users(id), token_digest TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER)');
    $db->exec('CREATE TABLE xp_login_buckets (key_hash TEXT NOT NULL, window_started_at INTEGER NOT NULL, attempts INTEGER NOT NULL, PRIMARY KEY(key_hash,window_started_at))');
    $db->exec('CREATE TABLE xp_auth_audit (id TEXT PRIMARY KEY, actor_user_id TEXT NOT NULL REFERENCES xp_users(id), action TEXT NOT NULL, created_at INTEGER NOT NULL)');
    return $db;
}

$secret = bin2hex(random_bytes(32)); $token = AuthProtocol::issueToken(); $digest = AuthProtocol::digest($token);
test('opaque token and CSRF follow the existing protocol', static function () use ($token, $digest, $secret): void {
    equal(strlen($token), 43); equal($digest, hash('sha256', $token)); equal(AuthProtocol::csrf($digest, $secret), hash_hmac('sha256', 'csrf:' . $digest, $secret));
    equal(AuthProtocol::bucket('username', 'demo', $secret), hash_hmac('sha256', 'login:username:demo', $secret));
    AuthProtocol::requireCsrf(AuthProtocol::csrf($digest, $secret), AuthProtocol::csrf($digest, $secret));
});
test('token and CSRF attacks fail closed', static function () use ($digest, $secret): void {
    foreach (['', '../token', str_repeat('a', 44), str_repeat('a', 42), str_repeat('!', 43)] as $value) fails(static fn() => AuthProtocol::digest($value), 401);
    fails(static fn() => AuthProtocol::requireCsrf(str_repeat('0', 64), AuthProtocol::csrf($digest, $secret)), 403);
});
test('origin is an exact HTTPS allowlist, not a host prefix', static function (): void {
    AuthProtocol::requireOrigin('https://catalog.example.test', ['https://catalog.example.test']);
    foreach ([null, 'null', 'https://catalog.example.test.evil.invalid', 'http://catalog.example.test', 'https://catalog.example.test:9999'] as $origin) fails(static fn() => AuthProtocol::requireOrigin($origin, ['https://catalog.example.test']), 403);
    foreach (['https://user@catalog.example.test', 'https://catalog.example.test/', 'http://example.test'] as $origin) fails(static fn() => AuthProtocol::requireOrigin($origin, [$origin]), 503);
});
test('localhost HTTP is opt-in and never enables a wildcard', static function (): void {
    AuthProtocol::requireOrigin('http://127.0.0.1:9911', ['http://127.0.0.1:9911'], true);
    fails(static fn() => AuthProtocol::requireOrigin('http://127.0.0.1:9911', ['http://127.0.0.1:9911']), 503);
});
test('owner, operator, disabled and unknown grants keep existing boundaries', static function (): void {
    equal(AuthProtocol::permissions(['is_active' => 1, 'is_owner' => 1]), AuthProtocol::PERMISSIONS);
    equal(AuthProtocol::permissions(['is_active' => 0, 'is_owner' => 1]), []);
    equal(AuthProtocol::permissions(['is_active' => 1, 'permissions' => '["products.manage","unknown","products.manage"]']), ['products.manage']);
    equal(AuthProtocol::permissions(['is_active' => 1, 'permissions' => '{"catalog.publish":true}']), []);
});

$password = bin2hex(random_bytes(12)); $hash = AuthProtocol::hashPassword($password);
test('native Argon2id verifies without truncating long UTF-8 passwords', static function () use ($password, $hash): void {
    check(AuthProtocol::verifyPassword($password, $hash), 'Correct password rejected'); check(!AuthProtocol::verifyPassword($password . 'x', $hash), 'Wrong password accepted');
    $long = str_repeat('پ', 100); $longHash = AuthProtocol::hashPassword($long);
    check(AuthProtocol::verifyPassword($long, $longHash), 'Long password rejected'); check(!AuthProtocol::verifyPassword(substr($long, 0, -2) . 'ت', $longHash), 'Password truncated');
});
test('legacy scrypt is never accepted or silently rewritten', static function (): void { check(!AuthProtocol::verifyPassword('example', 'scrypt$131072$8$1$not-a-real-hash'), 'Unverified legacy hash accepted'); });
test('short and oversized passwords are rejected', static function (): void { fails(static fn() => AuthProtocol::hashPassword('short'), 422); fails(static fn() => AuthProtocol::hashPassword(str_repeat('x', 129)), 422); });

$db = database(); $userId = AuthProtocol::uuid();
$db->prepare('INSERT INTO xp_users VALUES (?,?,?,?,?,?,?)')->execute([$userId, 'fixture.operator', 'حساب ساختگی تست', $hash, 1, 0, '["products.manage"]']);
$clock = 2000000000; $service = new AuthService($db, $secret, static function () use (&$clock): int { return $clock; });
$login = $service->login('FIXTURE.OPERATOR', $password, '192.0.2.10');
test('SQLite auth fixture commits an opaque session and no password to the response', static function () use ($db, $service, $login, $password): void {
    equal($login['session']['permissions'], ['products.manage']); equal($login['session']['username'], 'fixture.operator');
    check(!str_contains(json_encode($login), $password), 'Password leaked'); equal($service->authenticate($login['token']), $login['session']);
    equal((int) $db->query('SELECT COUNT(*) FROM xp_auth_audit')->fetchColumn(), 1);
    equal($db->query('SELECT token_digest FROM xp_user_sessions')->fetchColumn(), AuthProtocol::digest($login['token']));
});
test('operator cannot publish and fresh permissions are read on every check', static function () use ($db, $service, $login): void {
    fails(static fn() => $service->requirePermission($login['token'], 'catalog.publish'), 403);
    $db->exec("UPDATE xp_users SET permissions='[]'");
    fails(static fn() => $service->requirePermission($login['token'], 'products.manage'), 403);
});
test('disabling an account invalidates an otherwise unexpired session', static function () use ($db, $service, $login): void {
    $db->exec('UPDATE xp_users SET is_active=0'); fails(static fn() => $service->authenticate($login['token']), 401); $db->exec('UPDATE xp_users SET is_active=1');
});
test('expired sessions are rejected', static function () use (&$clock, $service, $login): void { $clock += 28801; fails(static fn() => $service->authenticate($login['token']), 401); $clock -= 28801; });
test('logout needs CSRF and revokes only its session atomically', static function () use ($db, $service, $login): void {
    fails(static fn() => $service->logout($login['token'], str_repeat('0', 64)), 403);
    $service->logout($login['token'], $login['session']['csrf_token']); fails(static fn() => $service->authenticate($login['token']), 401);
    equal((int) $db->query('SELECT COUNT(*) FROM xp_auth_audit')->fetchColumn(), 2);
});
test('failed login rate limits persist even though authentication fails', static function () use ($service): void {
    for ($i = 0; $i < 10; $i++) fails(static fn() => $service->login('unknown.fixture', 'incorrect', '192.0.2.20'), 401);
    fails(static fn() => $service->login('unknown.fixture', 'incorrect', '192.0.2.20'), 429);
});
test('session insert and audit roll back together on a constraint error', static function () use ($password, $hash, $secret): void {
    $db = database(); $db->prepare('INSERT INTO xp_users VALUES (?,?,?,?,?,?,?)')->execute([AuthProtocol::uuid(), 'fixture.rollback', 'ساختگی', $hash, 1, 0, '[]']);
    $db->exec("CREATE TRIGGER fail_audit BEFORE INSERT ON xp_auth_audit BEGIN SELECT RAISE(ABORT,'injected test failure'); END");
    try { (new AuthService($db, $secret))->login('fixture.rollback', $password, '192.0.2.30'); throw new RuntimeException('Injected error did not occur'); } catch (PDOException) {}
    equal((int) $db->query('SELECT COUNT(*) FROM xp_user_sessions')->fetchColumn(), 0); check(!$db->inTransaction(), 'Transaction left open');
});
test('video range, suffix, HEAD and invalid multi-range follow the existing contract', static function (): void {
    $headers = ['ETag' => '"abc"'];
    $response = Response::video('0123456789', ['range' => 'bytes=2-4'], 'GET', $headers); equal($response->status, 206); equal($response->body, '234');
    equal(Response::video('0123456789', ['range' => 'bytes=-2'], 'GET', $headers)->body, '89');
    $head = Response::video('0123456789', ['range' => 'bytes=1-3'], 'HEAD', $headers); equal($head->body, ''); equal($head->headers['Content-Length'], '3');
    foreach (['bytes=2-1', 'bytes=99-', 'bytes=-0', 'bytes=1-2,4-5', 'bytes=-', 'bytes=99999999999999999999-'] as $range) equal(Response::video('0123456789', ['range' => $range], 'GET', $headers)->status, 416);
    equal(Response::video('0123456789', ['range' => 'bytes=1-3', 'if-range' => '"different"'], 'GET', $headers)->status, 200);
});
test('ETag supports weak validators and lists without accepting a different tag', static function (): void { check(Response::notModified('W/"tag", "other"', '"tag"'), 'ETag mismatch'); check(!Response::notModified('"other"', '"tag"'), 'Wrong ETag accepted'); });
test('MySQL connector rejects DSN injection before connecting', static function (): void { fails(static fn() => Database::connect(['host' => 'localhost;dbname=other', 'database' => 'safe', 'username' => 'fixture', 'password' => 'not-real']), 503); });
test('host report never claims tested MySQL or release readiness', static function (): void { $profile = HostProfile::inspect(); equal($profile['database_tested'], false); equal($profile['public_release_ready'], false); check(!isset($profile['username'], $profile['password'], $profile['hostname']), 'Sensitive host info included'); });

$apiDb = database(); $apiDb->prepare('INSERT INTO xp_users VALUES (?,?,?,?,?,?,?)')->execute([AuthProtocol::uuid(), 'fixture.http', 'مدیر تست', $hash, 1, 1, '[]']);
$api = new AuthApi(new AuthService($apiDb, $secret), ['https://catalog.example.test']);
$httpHeaders = ['origin' => 'https://catalog.example.test', 'content-type' => 'application/json'];
$httpBody = json_encode(['username' => 'fixture.http', 'password' => $password], JSON_THROW_ON_ERROR);
test('HTTP login rejects wrong or missing origins before issuing a session', static function () use ($api, $httpBody, $apiDb): void {
    equal($api->handle('POST', '/api/v1/auth/login', ['content-type' => 'application/json'], [], $httpBody, '192.0.2.40')->status, 403);
    equal($api->handle('POST', '/api/v1/auth/login', ['origin' => 'https://evil.invalid'], [], $httpBody, '192.0.2.40')->status, 403);
    equal((int) $apiDb->query('SELECT COUNT(*) FROM xp_user_sessions')->fetchColumn(), 0);
});
test('HTTP JSON accepts only the expected fields and a bounded body', static function () use ($api, $httpHeaders): void {
    foreach (['not-json', '[]', '{"username":"fixture.http","password":"x","is_owner":true}'] as $body) equal($api->handle('POST', '/api/v1/auth/login', $httpHeaders, [], $body, '192.0.2.40')->status, 422);
    equal($api->handle('POST', '/api/v1/auth/login', $httpHeaders, [], str_repeat('x',4097), '192.0.2.40')->status, 413);
    equal($api->handle('POST', '/api/v1/auth/login', ['origin' => 'https://catalog.example.test', 'content-type' => 'text/plain'], [], '{}', '192.0.2.40')->status, 415);
});
$httpLogin = $api->handle('POST', '/api/v1/auth/login', $httpHeaders, [], $httpBody, '192.0.2.40');
$httpSession = json_decode($httpLogin->body, true, 16, JSON_THROW_ON_ERROR);
preg_match('~xpoint_admin_session=([^;]+);~', $httpLogin->headers['Set-Cookie'], $httpToken);
$httpCookie = ['xpoint_admin_session' => $httpToken[1]];
test('HTTP response and cookie preserve the React client contract', static function () use ($httpLogin, $httpSession, $httpToken): void {
    equal($httpLogin->status, 200); equal(array_keys($httpSession), ['user_id','username','display_name','csrf_token','is_owner','permissions']);
    equal($httpSession['is_owner'], true); equal(strlen($httpToken[1]), 43);
    foreach (['Secure','HttpOnly','SameSite=Strict','Path=/api/v1'] as $flag) check(str_contains($httpLogin->headers['Set-Cookie'],$flag),'Missing secure cookie flag');
    equal($httpLogin->headers['Cache-Control'],'no-store'); check(!isset($httpLogin->headers['Access-Control-Allow-Origin']),'CORS wildcard added');
});
test('me requires an actual session, never a submitted role', static function () use ($api, $httpCookie, $httpSession): void {
    equal($api->handle('GET','/api/v1/auth/me',[],[],'','192.0.2.40')->status,401);
    equal(json_decode($api->handle('GET','/api/v1/auth/me',[],$httpCookie,'','192.0.2.40')->body,true),$httpSession);
});
test('HTTP logout needs origin and CSRF, revokes and clears the secure cookie', static function () use ($api, $httpHeaders, $httpCookie, $httpSession): void {
    equal($api->handle('POST','/api/v1/auth/logout',$httpHeaders,$httpCookie,'','192.0.2.40')->status,403);
    $response=$api->handle('POST','/api/v1/auth/logout',$httpHeaders+['x-csrf-token'=>$httpSession['csrf_token']],$httpCookie,'','192.0.2.40');
    equal($response->status,204); equal($response->body,''); check(str_contains($response->headers['Set-Cookie'],'Max-Age=0'),'Cookie not cleared');
    equal($api->handle('GET','/api/v1/auth/me',[],$httpCookie,'','192.0.2.40')->status,401);
});
test('HTTP auth unsupported methods and routes never succeed', static function () use ($api): void { equal($api->handle('GET','/api/v1/auth/login',[],[],'','192.0.2.40')->status,405); equal($api->handle('GET','/api/v1/admin/users',[],[],'','192.0.2.40')->status,404); });

echo "PHP FOUNDATION: $passed passed; SQLite auth test double only; real MySQL and deployment NOT verified.\n";
