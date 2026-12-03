<?php
declare(strict_types=1);
namespace XPoint;

final class TagApi
{
    public function __construct(private readonly TagService $service,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[]): Response
    {
        try {
            $tag=preg_match('~\A/api/v1/admin/tags(?:/([0-9a-f-]{36}))?\z~D',$path,$tagMatch);
            $product=preg_match('~\A/api/v1/admin/products/([0-9a-f-]{36})/tags\z~D',$path,$productMatch);
            $bulk=$path==='/api/v1/admin/products/tags/bulk'; $selection=$path==='/api/v1/admin/products/tags/selection';
            if(!$tag && !$product && !$bulk && !$selection) throw new ApiError(404,'مسیر پیدا نشد.');
            $allowed=$tag ? (isset($tagMatch[1]) ? ['PATCH'] : ['GET','POST']) : ($product ? ['GET','PATCH'] : ($bulk ? ['PATCH'] : ['POST']));
            if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token); $value=[];
            if($method!=='GET') {
                AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']);
                if(strlen($body)>32768) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.');
                if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.');
                try { $object=json_decode($body,false,8,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object);
                if(isset($value['items']) && is_array($value['items'])) $value['items']=array_map(static fn(mixed $i):mixed=>is_object($i) ? get_object_vars($i) : $i,$value['items']);
            }
            if($tag && $method==='GET') {
                $offset=$query['offset'] ?? '0'; $limit=$query['limit'] ?? '25'; $q=$query['q'] ?? '';
                foreach([$offset,$limit] as $n) if(!is_string($n) || !preg_match('/\A\d{1,10}\z/D',$n)) CatalogInput::invalid(); if(!is_string($q)) CatalogInput::invalid();
                $result=$this->service->list($token,(int)$offset,(int)$limit,$q);
            } elseif($tag) $result=$method==='POST' ? $this->service->create($token,$value) : $this->service->rename($token,$tagMatch[1],$value);
            elseif($product) $result=$method==='GET' ? $this->service->product($token,$productMatch[1]) : $this->service->changeProduct($token,$productMatch[1],$value);
            else $result=$bulk ? $this->service->changeMany($token,$value) : $this->service->selection($token,$value);
            return Response::json($result,$tag && $method==='POST' ? 201 : 200);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'برچسب‌ها موقتاً در دسترس نیستند.'],503); }
    }
}
