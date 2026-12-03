<?php
declare(strict_types=1);
namespace XPoint;

final class MarketingApi
{
    public function __construct(private readonly CampaignService $campaigns,private readonly CreditService $credit,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[]):Response
    {
        try {
            $credit=$path==='/api/v1/admin/credit-partners'; $products=$path==='/api/v1/admin/campaign-products'; $campaign=preg_match('~\A/api/v1/admin/campaigns(?:/([0-9a-f-]{36}))?(?:/(products))?\z~D',$path,$m);
            if(!$credit && !$products && !$campaign) throw new ApiError(404,'مسیر پیدا نشد.'); $id=$m[1] ?? null; $selected=($m[2] ?? '')==='products'; $allowed=$credit ? ['GET','PUT'] : ($products || $selected ? ['GET'] : ($id===null ? ['GET','POST'] : ['GET','PATCH'])); if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token); $value=[];
            if($method!=='GET') { AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']); if(strlen($body)>262144) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,12,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object); }
            if($credit) $result=$method==='GET' ? $this->credit->get($token) : $this->credit->save($token,$value);
            elseif($products || $selected) $result=$this->campaigns->products($token,$selected ? 0 : self::number($query['offset'] ?? '0',0,2147483647),$selected ? 2000 : self::number($query['limit'] ?? '25',1,100),self::text($query['q'] ?? ''),$selected ? $id : null);
            elseif($method!=='GET') $result=$this->campaigns->save($token,$value,$id);
            elseif($id!==null) $result=$this->campaigns->get($token,$id);
            else { $enabled=match($query['enabled'] ?? '') { ''=>null,'true','1'=>true,'false','0'=>false,default=>CatalogInput::invalid() }; $result=$this->campaigns->list($token,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '25',1,100),self::text($query['q'] ?? ''),$enabled); }
            return Response::json($result);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'مدیریت بازاریابی موقتاً در دسترس نیست.'],503); }
    }
    private static function text(mixed $value):string { if(!is_string($value)) CatalogInput::invalid(); return $value; }
    private static function number(mixed $value,int $min,int $max):int { if(!is_string($value) || !preg_match('/\A\d{1,10}\z/D',$value)) CatalogInput::invalid(); return CatalogInput::integer((int)$value,$min,$max); }
}
