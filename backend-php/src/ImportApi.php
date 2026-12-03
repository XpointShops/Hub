<?php
declare(strict_types=1);
namespace XPoint;

final class ImportApi
{
    public function __construct(private readonly ImportService $imports,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[],array $files=[],array $form=[]):Response
    {
        try {
            if(!preg_match('~\A/api/v1/admin/imports(?:/(inspect|preview|[0-9a-f-]{36}))?(?:/(apply|rollback|source|report\.csv))?\z~D',$path,$m)) throw new ApiError(404,'مسیر پیدا نشد.');
            $target=$m[1] ?? ''; $action=$m[2] ?? ''; $upload=in_array($target,['inspect','preview'],true);
            if($action!=='' && ($target==='' || $upload)) throw new ApiError(404,'مسیر پیدا نشد.');
            $allowed=$upload || in_array($action,['apply','rollback'],true) ? ['POST'] : ['GET']; if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token); $value=[];
            if($method!=='GET') {
                AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']);
                if(!$upload) { if(strlen($body)>4096) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,8,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object); }
            }
            if($upload) {
                $file=$files['file'] ?? null; if(!is_array($file) || !is_string($file['bytes'] ?? null) || !is_string($file['name'] ?? null)) CatalogInput::invalid('فایل دریافت نشد.');
                if($target==='inspect') { $sheet=$form['sheet_name'] ?? null; if($sheet!==null && !is_string($sheet)) CatalogInput::invalid(); $result=$this->imports->inspect($token,$file['bytes'],$file['name'],$sheet); }
                else { $options=$form['options'] ?? null; if(!is_string($options) || strlen($options)>SpreadsheetReader::MAX_UPLOAD) CatalogInput::invalid(); try { $options=json_decode($options,true,12,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid('تنظیمات ورود فایل معتبر نیست.'); } if(!is_array($options) || array_is_list($options)) CatalogInput::invalid(); $result=$this->imports->stage($token,$file['bytes'],$file['name'],$options); }
            } elseif($target==='') $result=$this->imports->history($token,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '25',1,100));
            elseif($action==='apply') $result=$this->imports->apply($token,$target,$value);
            elseif($action==='rollback') $result=$this->imports->rollback($token,$target,$value);
            elseif($action==='source') { $file=$this->imports->sourceAttachment($token,$target); return new Response(200,['Content-Type'=>$file['content_type'],'Cache-Control'=>'no-store','X-Content-Type-Options'=>'nosniff','Content-Disposition'=>'attachment; filename="'.$file['filename'].'"'],$file['bytes']); }
            elseif($action==='report.csv') return new Response(200,['Content-Type'=>'text/csv; charset=utf-8','Cache-Control'=>'no-store','X-Content-Type-Options'=>'nosniff','Content-Disposition'=>'attachment; filename="import-'.$target.'-report.csv"'],$this->imports->report($token,$target));
            else $result=$this->imports->detail($token,$target,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '100',1,100));
            return Response::json($result,$target==='preview' ? 201 : 200);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'ورود فایل موقتاً در دسترس نیست.'],503); }
    }
    private static function number(mixed $value,int $min,int $max):int { if(!is_string($value) || !preg_match('/\A\d{1,10}\z/D',$value)) CatalogInput::invalid(); return CatalogInput::integer((int)$value,$min,$max); }
}
