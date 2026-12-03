<?php
declare(strict_types=1);
namespace XPoint;

/** Persistence-backed auth foundation. No endpoint or account is automatically created. */
final class AuthService
{
    // Public timing fixture, not an account, bootstrap password or credential.
    private const DUMMY_HASH = '$argon2id$v=19$m=32768,t=3,p=1$bDYwZEhwckNUZkNJUnJVaA$cJnb5HDSwyqZZEze3tOdLHLjgUs/7DsbcUC9egqZeNs';
    private \Closure $clock;

    public function __construct(private readonly \PDO $db, private readonly string $secret, ?callable $clock = null)
    {
        if (strlen($secret) < 32) throw new ApiError(503, 'کلید خصوصی برنامه تنظیم نشده است.');
        $this->clock = $clock === null ? static fn(): int => time() : \Closure::fromCallable($clock);
        if (!in_array($db->getAttribute(\PDO::ATTR_DRIVER_NAME), ['mysql', 'sqlite'], true)) throw new \LogicException('Unsupported database driver');
    }

    private function query(string $sql, array $params = []): \PDOStatement { $statement = $this->db->prepare($sql); $statement->execute($params); return $statement; }
    private function rowLock(): string { return $this->db->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : ''; }
    private function now(): int { return ($this->clock)(); }
    private function failure(): never { throw new ApiError(401, 'نام کاربری یا رمز عبور درست نیست.'); }

    private function limit(string $username, string $ip): void
    {
        $now = $this->now(); $window = $now - $now % 900;
        $counts = Database::transaction($this->db, function () use ($username, $ip, $window): array {
            $counts = [];
            foreach (['ip' => $ip, 'username' => $username] as $scope => $value) {
                $key = AuthProtocol::bucket($scope, $value, $this->secret);
                $suffix = $this->db->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'mysql' ? 'ON DUPLICATE KEY UPDATE attempts = attempts + 1' : 'ON CONFLICT(key_hash, window_started_at) DO UPDATE SET attempts = attempts + 1';
                $this->query('INSERT INTO xp_login_buckets (key_hash, window_started_at, attempts) VALUES (?, ?, 1) ' . $suffix, [$key, $window]);
                $counts[$scope] = (int) $this->query('SELECT attempts FROM xp_login_buckets WHERE key_hash = ? AND window_started_at = ?', [$key, $window])->fetchColumn();
                if ($scope === 'ip' && $counts[$scope] > 60) break;
            }
            return $counts;
        });
        if ($counts['ip'] > 60 || ($counts['username'] ?? 0) > 10) throw new ApiError(429, 'تعداد تلاش‌های ورود زیاد است؛ کمی بعد دوباره امتحان کنید.');
    }

    public function login(string $username, string $password, string $ip): array
    {
        $username = strtolower($username);
        if (!preg_match('~\A[a-z0-9][a-z0-9_.-]{2,119}\z~D', $username) || strlen($password) < 1 || strlen($password) > 512 || strlen($ip) > 64) throw new ApiError(422, 'ورودی معتبر نیست.');
        $this->limit($username, $ip);
        $user = $this->query('SELECT * FROM xp_users WHERE username = ?', [$username])->fetch();
        $encoded = $user ? $user['password_hash'] : self::DUMMY_HASH;
        $portable = str_starts_with($encoded, '$argon2id$');
        $valid = AuthProtocol::verifyPassword($password, $portable ? $encoded : self::DUMMY_HASH) && $portable;
        if (!$user || !$valid || (int) $user['is_active'] !== 1) $this->failure();
        return Database::transaction($this->db, function () use ($user, $encoded): array {
            $fresh = $this->query('SELECT * FROM xp_users WHERE id = ?' . $this->rowLock(), [$user['id']])->fetch();
            if (!$fresh || (int) $fresh['is_active'] !== 1 || !hash_equals($encoded, $fresh['password_hash'])) $this->failure();
            $token = AuthProtocol::issueToken(); $digest = AuthProtocol::digest($token); $now = $this->now();
            if(array_key_exists('last_login_at',$fresh)) $this->query('UPDATE xp_users SET last_login_at=? WHERE id=?',[gmdate('Y-m-d\TH:i:s\Z',$now),$fresh['id']]);
            $this->query('INSERT INTO xp_user_sessions (id,user_id,token_digest,created_at,expires_at,revoked_at) VALUES (?,?,?,?,?,NULL)', [AuthProtocol::uuid(), $fresh['id'], $digest, $now, $now + 28800]);
            $this->query('INSERT INTO xp_auth_audit (id,actor_user_id,action,created_at) VALUES (?,?,?,?)', [AuthProtocol::uuid(), $fresh['id'], 'auth.login', $now]);
            return ['token' => $token, 'session' => $this->response($fresh, $digest)];
        });
    }

    private function response(array $user, string $digest): array
    {
        return ['user_id' => $user['id'], 'username' => $user['username'], 'display_name' => $user['display_name'], 'csrf_token' => AuthProtocol::csrf($digest, $this->secret), 'is_owner' => (int) $user['is_owner'] === 1, 'permissions' => AuthProtocol::permissions($user)];
    }

    public function authenticate(string $token): array
    {
        $digest = AuthProtocol::digest($token);
        $user = $this->query('SELECT u.* FROM xp_user_sessions s JOIN xp_users u ON u.id=s.user_id WHERE s.token_digest=? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.is_active=1', [$digest, $this->now()])->fetch();
        if (!$user) $this->failure();
        return $this->response($user, $digest);
    }

    public function requirePermission(string $token, string $permission): array
    {
        $session = $this->authenticate($token);
        if (!in_array($permission, $session['permissions'], true)) throw new ApiError(403, 'اجازه انجام این عملیات را ندارید.');
        return $session;
    }

    public function logout(string $token, string $csrf): void
    {
        $session = $this->authenticate($token); AuthProtocol::requireCsrf($csrf, $session['csrf_token']);
        Database::transaction($this->db, function () use ($token, $session): void {
            $now = $this->now();
            $this->query('UPDATE xp_user_sessions SET revoked_at=? WHERE token_digest=?', [$now, AuthProtocol::digest($token)]);
            $this->query('INSERT INTO xp_auth_audit (id,actor_user_id,action,created_at) VALUES (?,?,?,?)', [AuthProtocol::uuid(), $session['user_id'], 'auth.logout', $now]);
        });
    }
}
