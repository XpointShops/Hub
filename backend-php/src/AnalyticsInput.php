<?php
declare(strict_types=1);
namespace XPoint;

/** Fixed first-party event schema. Arbitrary properties, raw URLs, IP and user agent are refused. */
final class AnalyticsInput
{
    public const ACTIONS=['journey_start'=>'ادامه مسیر محصول','purchase_physical'=>'انتخاب مراجعه حضوری','purchase_phone'=>'انتخاب تماس تلفنی','branch_locator_click'=>'بازکردن شعب و آدرس‌ها','customer_service_click'=>'کلیک تماس امور مشتریان'];
    public const STATUSES=['new'=>'جدید','following'=>'در حال پیگیری','contacted'=>'تماس گرفته شد','closed'=>'بسته‌شده','erased'=>'شماره پاک شده','expired'=>'مهلت نگهداری گذشته'];
    public const EVENTS=['page_view','section_view','category_select','product_view','search','festival_click','section_time','journey_start','purchase_physical','purchase_phone','branch_locator_click','customer_service_click','theme_change'];
    private static function string(mixed $v,int $length):string { if(!is_string($v) || !mb_check_encoding($v,'UTF-8') || mb_strlen($v)>$length) CatalogInput::invalid(); return $v; }
    public static function term(?string $v,int $maximum=200):?string { if($v===null) return null; $v=CatalogInput::digits(CatalogInput::text($v,10000,true)); $v=preg_replace('/(?!\x{200c})\p{C}/u','',$v); $v=preg_replace('~\S*@\S*|https?://\S+|www\.\S+|\+?(?:[0-9][\s-]*){10,}~iu','[حذف‌شده]',$v); return mb_substr(trim($v),0,$maximum) ?: null; }
    private static function host(string $v):string { $v=strtolower(trim($v)); if(str_starts_with($v,'www.')) $v=substr($v,4); if(in_array($v,['','direct','مستقیم'],true)) return 'direct'; if(filter_var($v,FILTER_VALIDATE_IP)!==false) return 'unknown'; $ascii=idn_to_ascii($v,IDNA_DEFAULT,INTL_IDNA_VARIANT_UTS46); if($ascii===false || !preg_match('/\A[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\z/D',$ascii) || !str_contains($ascii,'.')) return 'unknown'; return $ascii; }
    public static function batch(array $v):array
    {
        CatalogInput::keys($v,['visit_id','snapshot_version','context','events']); $visit=CatalogInput::uuid($v['visit_id'] ?? null); $version=$v['snapshot_version'] ?? null; if(!is_string($version) || !preg_match(SnapshotReader::VERSION,$version)) CatalogInput::invalid();
        $context=$v['context'] ?? []; if(is_object($context)) $context=get_object_vars($context); if(!is_array($context)) CatalogInput::invalid(); CatalogInput::keys($context,['device','source_host','utm_source','utm_medium','utm_campaign','branch_code']); $device=$context['device'] ?? 'unknown'; if(!in_array($device,['mobile','tablet','desktop','unknown'],true)) CatalogInput::invalid(); $context['device']=$device; $context['source_host']=self::host(self::string($context['source_host'] ?? 'direct',253));
        foreach(['utm_source','utm_medium','utm_campaign'] as $field) if(isset($context[$field])) { $s=self::term(self::string($context[$field],120),120); $context[$field]=$s!==null && preg_match('/\A[\w-]{1,80}\z/uD',$s) ? $s : null; }
        if(isset($context['branch_code']) && (!is_string($context['branch_code']) || !preg_match('/\A[A-Za-z0-9_-]{1,40}\z/D',$context['branch_code']))) CatalogInput::invalid();
        $events=$v['events'] ?? null; if(!is_array($events) || !array_is_list($events) || count($events)<1 || count($events)>20) CatalogInput::invalid(); $seen=[];
        foreach($events as &$event) { if(is_object($event)) $event=get_object_vars($event); if(!is_array($event)) CatalogInput::invalid(); CatalogInput::keys($event,['id','name','product_id','category_id','campaign_id','query','section','duration_ms','theme_preference']); $id=CatalogInput::uuid($event['id'] ?? null); if(isset($seen[$id])) CatalogInput::invalid('شناسه رویداد تکراری است.'); $seen[$id]=true; $name=$event['name'] ?? null; if(!in_array($name,self::EVENTS,true)) CatalogInput::invalid(); foreach(['product_id','category_id','campaign_id'] as $key) if(isset($event[$key])) $event[$key]=CatalogInput::uuid($event[$key]);
            if(in_array($name,['product_view','journey_start','purchase_physical','purchase_phone','customer_service_click'],true) && !isset($event['product_id']) || $name==='festival_click' && !isset($event['campaign_id'])) CatalogInput::invalid();
            $section=$event['section'] ?? 'other'; if(!in_array($section,['hero','categories','products','recent','guide','product_detail','search','festival','banner','other','purchase_journey'],true)) CatalogInput::invalid(); $event['section']=$section; $duration=CatalogInput::integer($event['duration_ms'] ?? 0,0,60000); if($name==='section_time' && $duration===0) CatalogInput::invalid(); $event['duration_ms']=$duration;
            if(isset($event['theme_preference']) && !in_array($event['theme_preference'],['system','light','dark'],true) || $name==='theme_change' && !isset($event['theme_preference'])) CatalogInput::invalid(); $event['query']=isset($event['query']) ? self::term(self::string($event['query'],200)) : null;
        } unset($event); return ['visit_id'=>$visit,'snapshot_version'=>$version,'context'=>$context,'events'=>$events];
    }
    public static function period(mixed $value):string { if(!in_array($value,['today','7d','30d','all'],true)) CatalogInput::invalid(); return $value; }
}
