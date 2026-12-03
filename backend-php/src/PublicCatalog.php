<?php
declare(strict_types=1);
namespace XPoint;

/** Existing /api/v1/catalog protocol. Other subsystems are not faked by this reader. */
final class PublicCatalog
{
    public function __construct(private readonly SnapshotReader $reader) {}

    public function handle(string $method, string $path, array $headers = []): Response
    {
        try {
            if ($path === '/api/v1/catalog/current') {
                if ($method !== 'GET') return Response::json(['detail' => 'روش درخواست مجاز نیست.'], 405, ['Allow' => 'GET']);
                $pointer = $this->reader->current();
                if ($pointer === null) throw new ApiError(404, 'هنوز نسخه‌ای منتشر نشده است.');
                $etag = '"' . $pointer['revision'] . '"';
                $responseHeaders = ['Cache-Control' => 'no-cache', 'ETag' => $etag];
                if (Response::notModified($headers['if-none-match'] ?? '', $etag)) return new Response(304, $responseHeaders);
                $pointer['data_url'] = '/api/v1/catalog/versions/' . $pointer['version'] . '/data.json';
                return Response::json($pointer, 200, $responseHeaders);
            }
            if (!preg_match('~\A/api/v1/catalog/versions/(v1-[a-f0-9]{64})/(data\.json|media/[a-f0-9-]{36}/(?:main\.mp4|(?:main|thumb|poster)\.webp))\z~D', $path, $parts)) throw new ApiError(404, 'مسیر پیدا نشد.');
            $video = str_ends_with($parts[2], '/main.mp4');
            if ($method !== 'GET' && !($video && $method === 'HEAD')) return Response::json(['detail' => 'روش درخواست مجاز نیست.'], 405, ['Allow' => $video ? 'GET, HEAD' : 'GET']);
            $file = $this->reader->publicFile($parts[1], $parts[2]); $etag = '"' . $file['sha256'] . '"';
            $responseHeaders = ['ETag' => $etag, 'Cache-Control' => 'public, max-age=31536000, immutable', 'X-Content-Type-Options' => 'nosniff', 'Content-Security-Policy' => "default-src 'none'; sandbox", 'Content-Type' => $video ? 'video/mp4' : ($parts[2] === 'data.json' ? 'application/json' : 'image/webp')];
            if (Response::notModified($headers['if-none-match'] ?? '', $etag)) return new Response(304, $responseHeaders);
            return $video ? Response::video($file['bytes'], $headers, $method, $responseHeaders) : new Response(200, $responseHeaders, $file['bytes']);
        } catch (ApiError $error) { return Response::json(['detail' => $error->getMessage()], $error->status); }
        catch (\Throwable) { return Response::json(['detail' => 'کاتالوگ موقتاً در دسترس نیست.'], 503); }
    }
}
