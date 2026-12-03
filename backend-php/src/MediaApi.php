<?php
declare(strict_types=1);
namespace XPoint;

final class MediaApi
{
    public function __construct(private readonly MediaService $media,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[],array $files=[]): Response
    {
        try {
            $library=$path==='/api/v1/admin/media'; $upload=$path==='/api/v1/admin/media/images';
            $asset=preg_match('~\A/api/v1/admin/media/([0-9a-f-]{36})(?:/(content|archive))?\z~D',$path,$a);
            $gallery=preg_match('~\A/api/v1/admin/products/([0-9a-f-]{36})/images\z~D',$path,$g);
            $thumbnail=preg_match('~\A/api/v1/admin/categories/([0-9a-f-]{36})/thumbnail\z~D',$path,$c);
            if(!$library && !$upload && !$asset && !$gallery && !$thumbnail) throw new ApiError(404,'مسیر پیدا نشد.');
            $allowed=$library ? ['GET'] : ($upload || $thumbnail || ($asset && ($a[2] ?? '')==='archive') ? ['POST'] : ($gallery ? ['GET','PATCH'] : ['GET']));
            if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token); $value=[];
            if($method!=='GET') {
                AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']);
                if(!$upload) { if(strlen($body)>65536) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,12,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object); if(isset($value['items']) && is_array($value['items'])) $value['items']=array_map(static fn(mixed $i):mixed=>is_object($i) ? get_object_vars($i) : $i,$value['items']); }
            }
            if($library) { $offset=self::number($query['offset'] ?? '0',0,2147483647); $limit=self::number($query['limit'] ?? '25',1,100); $q=$query['q'] ?? ''; $archived=match($query['archived'] ?? 'false') { 'false','0'=>false,'true','1'=>true,default=>CatalogInput::invalid() }; if(!is_string($q)) CatalogInput::invalid(); $result=$this->media->list($token,$offset,$limit,$q,$archived); }
            elseif($upload) { $f=$files['file'] ?? null; if(!is_array($f) || !is_string($f['bytes'] ?? null) || !is_string($f['type'] ?? null) || !is_string($f['name'] ?? null)) CatalogInput::invalid('فایل عکس دریافت نشد.'); $result=$this->media->upload($token,$f['bytes'],$f['type'],$f['name']); }
            elseif($gallery) $result=$method==='GET' ? $this->media->gallery($token,$g[1]) : $this->media->changeGallery($token,$g[1],$value);
            elseif($thumbnail) $result=$this->media->thumbnail($token,$c[1],$value);
            elseif(($a[2] ?? '')==='archive') $result=$this->media->archive($token,$a[1],$value);
            elseif(($a[2] ?? '')==='content') { $variant=$query['variant'] ?? 'main'; if(!is_string($variant)) CatalogInput::invalid(); return new Response(200,['Content-Type'=>'image/webp','Cache-Control'=>'no-store','Content-Security-Policy'=>"default-src 'none'; sandbox",'X-Content-Type-Options'=>'nosniff','Content-Disposition'=>'inline; filename="'.$a[1].'.webp"'],$this->media->content($token,$a[1],$variant)); }
            else $result=$this->media->get($token,$a[1]);
            return Response::json($result);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'رسانه موقتاً در دسترس نیست.'],503); }
    }
    private static function number(mixed $value,int $min,int $max):int { if(!is_string($value) || !preg_match('/\A\d{1,10}\z/D',$value)) CatalogInput::invalid(); return CatalogInput::integer((int)$value,$min,$max); }
}
