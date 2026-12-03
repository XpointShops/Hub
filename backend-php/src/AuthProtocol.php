<?php
declare(strict_types=1);
namespace XPoint;

final class AuthProtocol
{
    public const PERMISSIONS = ['audit.view', 'branches.manage', 'brands.manage', 'campaigns.manage', 'catalog.publish', 'categories.manage', 'imports.add', 'imports.categories', 'imports.inventory', 'imports.prices', 'inquiries.manage', 'media.manage', 'products.manage', 'reports.view'];

    public static function digest(string $token): string
    {
        if (!preg_match('~\A[A-Za-z0-9_-]{43}\z~D', $token)) throw new ApiError(401, 'ورود به پنل لازم است.');
        return hash('sha256', $token);
    }

    public static function csrf(string $digest, string $secret): string { return hash_hmac('sha256', 'csrf:' . $digest, $secret); }
    public static function bucket(string $scope, string $value, string $secret): string { return hash_hmac('sha256', "login:$scope:$value", $secret); }
    public static function issueToken(): string { return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '='); }
    public static function uuid(): string { $bytes = random_bytes(16); $bytes[6] = chr((ord($bytes[6]) & 15) | 64); $bytes[8] = chr((ord($bytes[8]) & 63) | 128); $hex = bin2hex($bytes); return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4) . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20); }

    public static function requireOrigin(?string $origin, array $allowed, bool $localTest = false): void
    {
        foreach ($allowed as $candidate) {
            if (!is_string($candidate)) throw new ApiError(503, 'مبدأ پنل تنظیم نشده است.');
            $parts = parse_url($candidate);
            if (!$parts || isset($parts['user']) || isset($parts['pass']) || isset($parts['path']) || isset($parts['query']) || isset($parts['fragment']) || !isset($parts['host']) || (($parts['scheme'] ?? '') !== 'https' && !($localTest && ($parts['scheme'] ?? '') === 'http' && in_array($parts['host'], ['127.0.0.1', 'localhost'], true)))) throw new ApiError(503, 'مبدأ پنل تنظیم نشده است.');
        }
        if ($origin === null || !in_array($origin, $allowed, true)) throw new ApiError(403, 'مبدأ درخواست مجاز نیست.');
    }

    public static function requireCsrf(string $provided, string $expected): void
    {
        if (!preg_match('~\A[a-f0-9]{64}\z~D', $provided) || !hash_equals($expected, $provided)) throw new ApiError(403, 'تأیید امنیتی درخواست معتبر نیست.');
    }

    public static function permissions(array $user): array
    {
        if ((int) ($user['is_active'] ?? 0) !== 1) return [];
        if ((int) ($user['is_owner'] ?? 0) === 1) return self::PERMISSIONS;
        try { $grants = json_decode($user['permissions'], true, 16, JSON_THROW_ON_ERROR); }
        catch (\JsonException|\TypeError) { return []; }
        if (!is_array($grants) || !array_is_list($grants)) return [];
        $values = array_values(array_unique(array_filter($grants, static fn($grant) => is_string($grant) && in_array($grant, self::PERMISSIONS, true))));
        sort($values); return $values;
    }

    public static function hashPassword(string $password): string
    {
        if (!function_exists('mb_strlen') || !in_array('argon2id', password_algos(), true)) throw new ApiError(503, 'امکان امن نگه‌داری رمز در این محیط تأیید نشده است.');
        if (!mb_check_encoding($password, 'UTF-8') || mb_strlen($password, 'UTF-8') < 12 || mb_strlen($password, 'UTF-8') > 128 || strlen($password) > 512 || str_contains($password, "\0")) throw new ApiError(422, 'رمز باید بین ۱۲ تا ۱۲۸ نویسه باشد.');
        return password_hash($password, PASSWORD_ARGON2ID, ['memory_cost' => 32768, 'time_cost' => 3, 'threads' => 1]);
    }

    public static function verifyPassword(string $password, string $hash): bool
    {
        // Python's custom scrypt format is deliberately NOT guessed or silently rewritten.
        if (strlen($password) > 512 || !str_starts_with($hash, '$argon2id$') || strlen($hash) > 255) return false;
        return password_verify($password, $hash);
    }
}
