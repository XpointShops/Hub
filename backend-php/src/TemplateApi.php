<?php
declare(strict_types=1);
namespace XPoint;

final class TemplateApi
{
    public function __construct(private readonly TemplateService $templates,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[],array $files=[],array $form=[]):Response
    {
        try {
            $preview=preg_match('~\A/api/v1/admin/imports/preview-from-template/([0-9a-f-]{36})\z~D',$path,$p);
            $route=preg_match('~\A/api/v1/admin/import-templates(?:/([0-9a-f-]{36}))?(?:/(archive))?\z~D',$path,$m);
            if(!$preview && !$route) throw new ApiError(404,'مسیر پیدا نشد.'); $id=$preview ? $p[1] : ($m[1] ?? null); $archive=($m[2] ?? '')==='archive';
            $allowed=$preview || $archive ? ['POST'] : ($id===null ? ['GET','POST'] : ['GET','PATCH']); if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token); $value=[];
            if($method!=='GET') {
                AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']);
                $input=$preview ? ($form['options'] ?? null) : $body; if(!is_string($input) || strlen($input)>65536) CatalogInput::invalid(); if(!$preview && strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($input,false,12,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object);
            }
            if($preview) { $file=$files['file'] ?? null; if(!is_array($file) || !is_string($file['bytes'] ?? null) || !is_string($file['name'] ?? null)) CatalogInput::invalid('فایل دریافت نشد.'); $result=$this->templates->preview($token,$id,$file['bytes'],$file['name'],$value); }
            elseif($archive) $result=$this->templates->archive($token,$id,$value);
            elseif($method!=='GET') $result=$this->templates->save($token,$value,$id);
            elseif($id!==null) $result=$this->templates->get($token,$id);
            else { $offset=self::number($query['offset'] ?? '0',0,2147483647); $limit=self::number($query['limit'] ?? '25',1,100); $q=$query['q'] ?? ''; $archived=$query['archived'] ?? 'active'; if(!is_string($q) || !is_string($archived)) CatalogInput::invalid(); $result=$this->templates->list($token,$offset,$limit,$q,$archived); }
            return Response::json($result,$preview || ($method==='POST' && $id===null) ? 201 : 200);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'قالب فایل موقتاً در دسترس نیست.'],503); }
    }
    private static function number(mixed $value,int $min,int $max):int { if(!is_string($value) || !preg_match('/\A\d{1,10}\z/D',$value)) CatalogInput::invalid(); return CatalogInput::integer((int)$value,$min,$max); }
}
