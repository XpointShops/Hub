<?php
declare(strict_types=1);
namespace XPoint;

/** Same session JSON/cookie/CSRF contract as the existing React client. */
final class AuthApi
{
    public function __construct(private readonly AuthService $service, private readonly array $origins) {}

    public function handle(string $method, string $path, array $headers, array $cookies, string $body, string $clientIp): Response
    {
        try {
            if (!in_array($path, ['/api/v1/auth/login', '/api/v1/auth/me', '/api/v1/auth/logout'], true)) throw new ApiError(404, 'مسیر پیدا نشد.');
            $expected = $path === '/api/v1/auth/me' ? 'GET' : 'POST';
            if ($method !== $expected) return Response::json(['detail' => 'روش درخواست مجاز نیست.'], 405, ['Allow' => $expected]);
            if ($method === 'POST') AuthProtocol::requireOrigin($headers['origin'] ?? null, $this->origins);
            if ($path === '/api/v1/auth/login') {
                if (strlen($body) > 4096) throw new ApiError(413, 'حجم درخواست بیش از حد مجاز است.');
                if (strtolower(trim(explode(';', $headers['content-type'] ?? '')[0])) !== 'application/json') throw new ApiError(415, 'نوع درخواست معتبر نیست.');
                try { $value = json_decode($body, true, 8, JSON_THROW_ON_ERROR); }
                catch (\JsonException) { throw new ApiError(422, 'ورودی معتبر نیست.'); }
                if (!is_array($value) || count($value) !== 2 || !isset($value['username'], $value['password']) || !is_string($value['username']) || !is_string($value['password'])) throw new ApiError(422, 'ورودی معتبر نیست.');
                $result = $this->service->login($value['username'], $value['password'], $clientIp);
                return Response::json($result['session'], 200, ['Set-Cookie' => 'xpoint_admin_session=' . $result['token'] . '; Max-Age=28800; Path=/api/v1; Secure; HttpOnly; SameSite=Strict']);
            }
            $token = $cookies['xpoint_admin_session'] ?? '';
            if (!is_string($token)) throw new ApiError(401, 'ورود به پنل لازم است.');
            if ($path === '/api/v1/auth/me') return Response::json($this->service->authenticate($token));
            $this->service->logout($token, $headers['x-csrf-token'] ?? '');
            return new Response(204, ['Cache-Control' => 'no-store', 'Set-Cookie' => 'xpoint_admin_session=; Max-Age=0; Path=/api/v1; Secure; HttpOnly; SameSite=Strict']);
        } catch (ApiError $error) { return Response::json(['detail' => $error->getMessage()], $error->status, $error->status === 429 ? ['Retry-After' => '900'] : []); }
        catch (\Throwable) { return Response::json(['detail' => 'ورود به پنل موقتاً در دسترس نیست.'], 503); }
    }
}
