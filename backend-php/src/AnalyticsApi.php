<?php
declare(strict_types=1);
namespace XPoint;

final class AnalyticsApi
{
    public function __construct(private readonly AnalyticsService $service,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[],string $peer='unknown'):Response
    {
        try { $public=$path==='/api/v1/analytics/events'; $csv=$path==='/api/v1/admin/analytics/report.csv'; if(!$public && !$csv && $path!=='/api/v1/admin/analytics') throw new ApiError(404,'مسیر پیدا نشد.'); $allowed=$public ? 'POST' : 'GET'; if($method!==$allowed) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>$allowed]);
            if($public) { AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); if(!in_array($headers['sec-fetch-site'] ?? null,[null,'same-origin'],true)) throw new ApiError(403,'مبدأ درخواست مجاز نیست.'); if(strlen($body)>32768) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,12,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); return Response::json($this->service->ingest(get_object_vars($object),$peer),202); }
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $report=$this->service->report($token,AnalyticsInput::period($query['period'] ?? '30d')); if($csv) return new Response(200,['Content-Type'=>'text/csv; charset=utf-8','Cache-Control'=>'private, no-store','X-Content-Type-Options'=>'nosniff','Content-Disposition'=>'attachment; filename="xpoint-usage.csv"'],AnalyticsService::csv($report)); return Response::json($report,200,['Cache-Control'=>'private, no-store']);
        } catch(ApiError $e) { return Response::json(['detail'=>$e->getMessage()],$e->status,$e->status===429 ? ['Retry-After'=>'60'] : []); } catch(\Throwable) { return Response::json(['detail'=>'آمار موقتاً در دسترس نیست.'],503); }
    }
}
