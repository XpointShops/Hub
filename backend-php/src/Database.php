<?php
declare(strict_types=1);
namespace XPoint;

final class Database
{
    public static function connect(array $config): \PDO
    {
        foreach (['host', 'database', 'username', 'password'] as $key) if (!isset($config[$key]) || !is_string($config[$key]) || $config[$key] === '' || str_contains($config[$key], "\0")) throw new ApiError(503, 'دیتابیس خصوصی پیکربندی نشده است.');
        if (!preg_match('~\A[a-zA-Z0-9.-]+\z~D', $config['host']) || !preg_match('~\A[a-zA-Z0-9_]+\z~D', $config['database']) || !in_array('mysql', \PDO::getAvailableDrivers(), true)) throw new ApiError(503, 'درایور یا مشخصات دیتابیس معتبر نیست.');
        $port = $config['port'] ?? 3306;
        if (!is_int($port) || $port < 1 || $port > 65535) throw new ApiError(503, 'پورت دیتابیس معتبر نیست.');
        try {
            $db = new \PDO('mysql:host=' . $config['host'] . ';port=' . $port . ';dbname=' . $config['database'] . ';charset=utf8mb4', $config['username'], $config['password'], [\PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION, \PDO::ATTR_EMULATE_PREPARES => false, \PDO::ATTR_STRINGIFY_FETCHES => true, \PDO::ATTR_DEFAULT_FETCH_MODE => \PDO::FETCH_ASSOC, \PDO::ATTR_TIMEOUT => 5]);
            $db->exec("SET time_zone = '+00:00'");
            $db->exec("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");
            return $db;
        } catch (\PDOException) { throw new ApiError(503, 'دیتابیس موقتاً در دسترس نیست.'); }
    }

    /** Native transactions; no commit or error can be represented as a successful partial write. */
    public static function transaction(\PDO $db, callable $operation): mixed
    {
        if ($db->inTransaction()) throw new \LogicException('Nested writes require an explicit transaction boundary');
        $db->beginTransaction();
        try { $result = $operation(); $db->commit(); return $result; }
        catch (\Throwable $error) { if ($db->inTransaction()) $db->rollBack(); throw $error; }
    }
}
