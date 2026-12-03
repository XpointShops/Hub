<?php
declare(strict_types=1);
namespace XPoint;

final class PublisherApi
{
    public function __construct(private readonly PublisherService $publisher,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[]):Response
    {
        try {
            if(!preg_match('~\A/api/v1/admin/snapshots(?:/(current|previous|prepare|rollback|reconcile|v1-[a-f0-9]{64}))?(?:/(activate|preview|media/[a-f0-9-]{36}/(?:(?:main|thumb|poster)\.webp|main\.mp4)))?\z~D',$path,$m)) throw new ApiError(404,'مسیر پیدا نشد.'); $target=$m[1] ?? ''; $action=$m[2] ?? ''; $version=str_starts_with($target,'v1-'); if(($action!=='' && !$version) || ($version && $action==='')) throw new ApiError(404,'مسیر پیدا نشد.'); $video=str_ends_with($action,'/main.mp4'); $allowed=in_array($target,['prepare','rollback','reconcile'],true) || $action==='activate' ? ['POST'] : ($video ? ['GET','HEAD'] : ['GET']); if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token); $value=[];
            if($method==='POST') { AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']); if(strlen($body)>4096) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,8,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object); }
            if($target==='current' || $target==='previous') { $result=$target==='current' ? $this->publisher->current($token) : $this->publisher->previous($token); if($result===null) return new Response(200,['Content-Type'=>'application/json','Cache-Control'=>'no-store'],'null'); }
            elseif($target==='prepare') $result=$this->publisher->prepare($token,$value);
            elseif($target==='rollback') $result=$this->publisher->rollback($token,$value);
            elseif($target==='reconcile') $result=$this->publisher->reconcile($token,$value);
            elseif($action==='activate') $result=$this->publisher->activate($token,$target,$value);
            elseif($action==='preview') $result=$this->publisher->preview($token,$target);
            elseif(str_starts_with($action,'media/')) { $file=$this->publisher->content($token,$target,$action); $h=['Cache-Control'=>'no-store','Content-Type'=>$video ? 'video/mp4' : 'image/webp','ETag'=>'"'.$file['sha256'].'"','X-Content-Type-Options'=>'nosniff','Content-Security-Policy'=>"default-src 'none'; sandbox"]; return $video ? Response::video($file['bytes'],$headers,$method,$h) : new Response(200,$h,$file['bytes']); }
            else $result=$this->publisher->list($token,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '25',1,100)); return Response::json($result,$target==='prepare' ? 201 : 200);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'انتشار موقتاً در دسترس نیست؛ وضعیت عملیات را بررسی کنید.'],503); }
    }
    private static function number(mixed $value,int $min,int $max):int { if(!is_string($value) || !preg_match('/\A\d{1,10}\z/D',$value)) CatalogInput::invalid(); return CatalogInput::integer((int)$value,$min,$max); }
}
