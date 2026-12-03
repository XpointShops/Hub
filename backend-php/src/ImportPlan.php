<?php
declare(strict_types=1);
namespace XPoint;

/** Pure preview plan. No filesystem, SQL, publication or implicit category creation. */
final class ImportPlan
{
    public const FIELDS=[
        'add'=>['sku','name','brand','description','group','category','subcategory'],
        'prices'=>['sku','price'],'inventory'=>['sku','quantity','availability'],
        'combined'=>['sku','price','quantity','availability'],'categories'=>['sku','group','category','subcategory'],
    ];
    public static function options(array $options,?array $headers=null): array
    {
        CatalogInput::keys($options,['mode','mapping','currency','inventory_policy','snapshot_scope_skus','snapshot_confirmed','price_date','branch_id','sheet_name']);
        $mode=$options['mode'] ?? null; if(!is_string($mode) || !isset(self::FIELDS[$mode])) CatalogInput::invalid('حالت ورود فایل معتبر نیست.');
        $mapping=$options['mapping'] ?? null; if(!is_array($mapping) || !$mapping || count($mapping)>8 || array_diff(array_keys($mapping),self::FIELDS[$mode])) CatalogInput::invalid('نگاشت ستون‌ها معتبر نیست.');
        foreach($mapping as &$header) { if(!is_string($header)) CatalogInput::invalid(); $header=SpreadsheetReader::header($header); if($header==='' || mb_strlen($header)>160 || ($headers!==null && !in_array($header,$headers,true))) CatalogInput::invalid('ستون نگاشت‌شده پیدا نشد.'); } unset($header);
        if(count(array_unique($mapping))!==count($mapping)) CatalogInput::invalid('یک ستون به چند فیلد نگاشت شده است.');
        $required=['sku']; if($mode==='add') $required[]='name'; if(in_array($mode,['prices','combined'],true)) $required[]='price'; if($mode==='categories') $required[]='group'; if(array_diff($required,array_keys($mapping))) CatalogInput::invalid('نگاشت ستون‌های اجباری کامل نیست.');
        $currency=$options['currency'] ?? null; if(in_array($mode,['prices','combined'],true) && !in_array($currency,['rial','toman'],true)) CatalogInput::invalid('واحد قیمت باید صریحاً انتخاب شود.'); if($currency!==null && !in_array($currency,['rial','toman'],true)) CatalogInput::invalid();
        $policy=$options['inventory_policy'] ?? null; if($policy!==null && !in_array($policy,['match_only','mark_available','complete_snapshot'],true)) CatalogInput::invalid();
        if($mode==='inventory' && $policy===null) CatalogInput::invalid('روش تغییر موجودی را انتخاب کنید.'); if(!in_array($mode,['inventory','combined'],true) && $policy!==null) CatalogInput::invalid();
        if(in_array($policy,['match_only','complete_snapshot'],true) && !array_intersect(['quantity','availability'],array_keys($mapping))) CatalogInput::invalid('ستون تعداد یا وضعیت موجودی لازم است.');
        $scope=$options['snapshot_scope_skus'] ?? []; if(!is_array($scope) || !array_is_list($scope) || count($scope)>20000) CatalogInput::invalid(); $scope=array_values(array_unique(array_map(static fn(mixed $v):string=>ImportNumber::sku($v),$scope)));
        if(isset($options['snapshot_confirmed'])) CatalogInput::boolean($options['snapshot_confirmed']); if(isset($options['branch_id'])) CatalogInput::uuid($options['branch_id']); if(isset($options['sheet_name'])) CatalogInput::text($options['sheet_name'],160);
        return array_replace($options,['mode'=>$mode,'mapping'=>$mapping,'currency'=>$currency,'inventory_policy'=>$policy,'snapshot_scope_skus'=>$scope,'snapshot_confirmed'=>$options['snapshot_confirmed'] ?? false]);
    }
    private static function pathKey(array $path): string { return CatalogInput::json(array_map(static fn(string $name):string=>CatalogInput::nameKey($name),$path)); }
    private static function issue(string $code,string $message): array { return compact('code','message'); }
    public static function build(array $table,array $options,array $existing,array $paths,bool $owner,string $today): array
    {
        $o=self::options($options,$table['headers']); $mode=$o['mode']; $map=$o['mapping']; $scope=$o['snapshot_scope_skus']; $policy=$o['inventory_policy']; $counts=[]; $source=[]; $taxonomy=[];
        foreach($paths as $id=>$path) $taxonomy[self::pathKey($path)]=['id'=>$id,'path'=>$path];
        if($policy==='complete_snapshot' && (!$owner || !$o['snapshot_confirmed'] || !$scope || array_diff($scope,array_keys($existing)))) throw new ApiError(403,'جایگزینی کامل موجودی به مجوز مدیرکل، محدوده معتبر و تأیید نیاز دارد.');
        if(in_array($mode,['prices','combined'],true)) CatalogInput::date($o['price_date'] ?? null,$today,null);
        foreach($table['rows'] as $row) { $values=[]; foreach($map as $field=>$header) $values[$field]=$row['values'][$header] ?? null; $sku=null; $error=null; try { $sku=ImportNumber::sku($values['sku']); $counts[$sku]=($counts[$sku] ?? 0)+1; } catch(ApiError $e) { $error=self::issue('invalid_sku',$e->getMessage()); } $source[]=[$row,$values,$sku,$error]; }
        $rows=[];
        foreach($source as [$sourceRow,$values,$sku,$skuError]) {
            $row=['source_row'=>$sourceRow['number'],'sku'=>$sku,'action'=>'unchanged','changes'=>[],'warnings'=>[],'category_suggestions'=>[],'errors'=>[],'raw_data'=>$sourceRow['values']];
            try {
                if($skuError) throw new ApiError(422,$skuError['message']); if($counts[$sku]>1) throw new ApiError(422,'کد محصول در فایل تکراری است؛ هیچ ردیف آن اعمال نمی‌شود.');
                if(in_array($map['sku'],$sourceRow['numeric_headers'] ?? [],true)) { $row['warnings'][]=self::issue('numeric_sku','کد عددی است؛ صفر ابتدایی احتمالی قابل بازیابی نیست.'); if(strlen($sku)>15) throw new ApiError(422,'کد عددی بیش از ۱۵ رقم دقت قابل اعتماد Excel ندارد.'); }
                $current=$existing[$sku] ?? null;
                if($mode==='add' && $current!==null) { $row['action']='skipped'; $rows[]=$row; continue; }
                if($mode!=='add' && $current===null) throw new ApiError(422,'محصولی با این کد پیدا نشد.'); if($current!==null && $current['archived']) throw new ApiError(422,'محصول آرشیوشده ابتدا باید بازیابی شود.');
                if($policy==='complete_snapshot' && !in_array($sku,$scope,true)) throw new ApiError(422,'کد محصول خارج از محدوده موجودی است.');
                if($mode==='add') {
                    $name=CatalogInput::text($values['name'] ?? null,500); if(str_starts_with($name,'=')) throw new ApiError(422,'نام محصول نباید فرمول باشد.');
                    $brand=CatalogInput::text((string)($values['brand'] ?? ''),160,true); if(str_starts_with($brand,'=')) throw new ApiError(422,'نام برند نباید فرمول باشد.');
                    $row['changes']=['name'=>$name,'brand'=>$brand,'description'=>CatalogInput::text((string)($values['description'] ?? ''),20000,true),'availability'=>'عدم نمایش','is_draft'=>true];
                }
                if(in_array($mode,['add','categories'],true)) {
                    $segments=[]; foreach(['group','category','subcategory'] as $field) $segments[]=CatalogInput::text((string)($values[$field] ?? ''),160,true);
                    if(array_filter($segments,static fn(string $x):bool=>$x!=='') || $mode==='categories') {
                        if($segments[0]==='' || ($segments[2]!=='' && $segments[1]==='')) throw new ApiError(422,'رابطه گروه، دسته و زیرمجموعه معتبر نیست.');
                        $path=array_slice($segments,0,$segments[2]!=='' ? 3 : ($segments[1]!=='' ? 2 : 1)); $canonical=$taxonomy[self::pathKey($path)] ?? null; if($canonical===null) throw new ApiError(422,'دسته با همین مسیر و والد پیدا نشد؛ دسته جدید خودکار ساخته نمی‌شود.');
                        if($current===null || $current['category_path']!==$canonical['path']) $row['changes']['category_path']=$canonical['path'];
                    } else { $row['category_suggestions']=CategorySuggestions::suggest($row['changes']['name'],array_values($paths)); $row['warnings'][]=self::issue('category_review_required','دسته مشخص نیست؛ نیاز به بررسی انسانی دارد.'); }
                }
                if(in_array($mode,['prices','combined'],true)) {
                    $amount=ImportNumber::money($values['price'] ?? null,$o['currency']); CatalogInput::date($o['price_date'],$today,$current['price_business_date']);
                    if($amount!==$current['price_rial'] || ($current['price_business_date']!==null && $o['price_date']>$current['price_business_date'])) $row['changes']['price_rial']=$amount;
                    if($current['price_rial']!==null && $current['price_rial']!=='0' && bccomp(bcmul(ltrim(bcsub($amount,$current['price_rial'],0),'-'),'100',0),bcmul($current['price_rial'],'50',0),0)>0) $row['warnings'][]=self::issue('large_price_change','قیمت بیش از ۵۰ درصد تغییر می‌کند.');
                }
                if(in_array($mode,['inventory','combined'],true) && $policy!==null) {
                    $quantity=null; $availability=null;
                    if($policy==='mark_available') $availability='موجود'; else {
                        if(isset($map['quantity'])) { $text=ImportNumber::integer($values['quantity'] ?? null,true); if($text!==null) { if(str_starts_with($text,'-') || strlen($text)>10 || (strlen($text)===10 && strcmp($text,'2147483647')>0)) throw new ApiError(422,'تعداد موجودی معتبر نیست.'); $quantity=(int)$text; } }
                        if(isset($map['availability']) && trim((string)($values['availability'] ?? ''))!=='') { $status=mb_convert_case(CatalogInput::text((string)$values['availability'],30),MB_CASE_FOLD,'UTF-8'); $availability=['موجود'=>'موجود','available'=>'موجود','ناموجود'=>'ناموجود','نا موجود'=>'ناموجود','unavailable'=>'ناموجود','عدم نمایش'=>'عدم نمایش','مخفی'=>'عدم نمایش','hidden'=>'عدم نمایش'][$status] ?? null; if($availability===null) throw new ApiError(422,'وضعیت موجودی معتبر نیست.'); }
                        if($quantity===null && $availability===null) throw new ApiError(422,'تعداد یا وضعیت موجودی خالی است.'); $availability ??= $quantity ? 'موجود' : 'ناموجود';
                    }
                    if($quantity!==null && $quantity!==$current['quantity']) $row['changes']['quantity']=$quantity;
                    if($current['visibility_override']==='hidden' || $current['availability']==='عدم نمایش') $row['warnings'][]=self::issue('manual_hiding_preserved','پنهان‌بودن محصول محفوظ می‌ماند.');
                    elseif($availability!==$current['availability']) $row['changes']['availability']=$availability;
                }
                $row['action']=$current===null ? 'add' : ($row['changes'] ? 'update' : 'unchanged');
            } catch(ApiError $error) { $row['action']='error'; $row['changes']=[]; $row['errors'][]=self::issue($skuError['code'] ?? 'invalid_row',$error->getMessage()); }
            $rows[]=$row;
        }
        if($policy==='complete_snapshot' && !array_filter($rows,static fn(array $r):bool=>$r['action']==='error')) foreach(array_diff($scope,array_keys($counts)) as $sku) {
            $current=$existing[$sku]; $changes=[]; $warnings=[]; if(!$current['archived']) { if($current['quantity']!==0) $changes['quantity']=0; if($current['visibility_override']==='hidden' || $current['availability']==='عدم نمایش') $warnings[]=self::issue('manual_hiding_preserved','پنهان‌بودن محصول محفوظ می‌ماند.'); elseif($current['availability']!=='ناموجود') $changes['availability']='ناموجود'; }
            $rows[]=['source_row'=>null,'sku'=>$sku,'action'=>$current['archived'] ? 'skipped' : ($changes ? 'update' : 'unchanged'),'changes'=>$changes,'warnings'=>$warnings,'category_suggestions'=>[],'errors'=>[],'raw_data'=>['snapshot_absent'=>true]];
        }
        return $rows;
    }
}
