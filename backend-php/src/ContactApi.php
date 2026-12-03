<?php
declare(strict_types=1);
namespace XPoint;

final class ContactApi
{
    public function __construct(private readonly ContactService $service,private readonly AuthService $auth,private readonly array $origins,private readonly string $phone='0214170300',private readonly string $extension='2') { if(!preg_match('/\A0[0-9]{9,10}\z/D',$phone) || !preg_match('/\A[0-9]{1,6}\z/D',$extension)) throw new ApiError(503,'شماره تماس تنظیم نشده است.'); }
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[],string $peer='unknown'):Response
    {
        try {
            $options=$path==='/api/v1/contact-options'; $create=$path==='/api/v1/contact-requests'; $customer=$path==='/api/v1/admin/customers'; $export=$path==='/api/v1/admin/customers/export.xlsx'; $inbox=$path==='/api/v1/admin/contact-requests'; $route=preg_match('~\A/api/v1/admin/(contact-requests|customers)/([a-f0-9-]{36})(/erase)?\z~D',$path,$m);
            if(!$options && !$create && !$customer && !$export && !$inbox && !$route) throw new ApiError(404,'مسیر پیدا نشد.'); if($route && $m[1]==='customers' && !isset($m[3])) throw new ApiError(404,'مسیر پیدا نشد.'); $allowed=$options || $customer || $inbox ? ['GET'] : ($route && !isset($m[3]) ? ['PATCH'] : ['POST']); if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            if($options) return Response::json(['phone'=>$this->phone,'extension'=>$this->extension,'callback_available'=>true]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$create ? null : $this->auth->authenticate($token); $value=[];
            if($method!=='GET') { AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); if($create) { if(!in_array($headers['sec-fetch-site'] ?? null,[null,'same-origin'],true)) throw new ApiError(403,'مبدأ درخواست مجاز نیست.'); } else AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']); if(strlen($body)>8192) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,8,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object); }
            if($create) return Response::json($this->service->create($value,$peer),202);
            if($export) return new Response(200,['Content-Type'=>'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Cache-Control'=>'private, no-store','X-Content-Type-Options'=>'nosniff','Content-Disposition'=>'attachment; filename="xpoint-customers.xlsx"'],$this->service->export($token,$value));
            if($customer) $result=$this->service->customers($token,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '25',1,100));
            elseif($inbox) { $status=$query['status'] ?? null; $q=$query['q'] ?? ''; if(!is_string($q) || ($status!==null && !is_string($status))) CatalogInput::invalid(); $result=$this->service->inbox($token,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '25',1,100),$status,$q); }
            elseif($m[1]==='customers') { $this->service->eraseCustomer($token,$m[2],$value); return new Response(204,['Cache-Control'=>'private, no-store']); }
            else $result=$this->service->change($token,$m[2],$value,isset($m[3]));
            return Response::json($result,200,['Cache-Control'=>'private, no-store']);
        } catch(ApiError $e) { return Response::json(['detail'=>$e->getMessage()],$e->status,$e->status===429 ? ['Retry-After'=>'900'] : []); }
        catch(\Throwable) { return Response::json(['detail'=>'نتیجه عملیات تماس تأیید نشد؛ کمی بعد دوباره بررسی کنید.'],503); }
    }
    private static function number(mixed $v,int $min,int $max):int { if(!is_string($v) || !preg_match('/\A\d{1,10}\z/D',$v)) CatalogInput::invalid(); return CatalogInput::integer((int)$v,$min,$max); }
}
