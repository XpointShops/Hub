<?php
declare(strict_types=1);
namespace XPoint;

/** Bounded CSV/XLSX decoding. No formula evaluation, macros, URLs or ZIP extraction. */
final class SpreadsheetReader
{
    public const MAX_UPLOAD=10485760;
    public const MAX_EXPANDED=83886080;
    public const MAX_ROWS=20000;
    public const MAX_COLUMNS=80;
    private const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    public static function header(mixed $value): string { return mb_convert_case(CatalogInput::digits(CatalogInput::text($value===null ? '' : (string)$value,10000,true)),MB_CASE_FOLD,'UTF-8'); }
    private static function invalid(string $message='ساختار فایل Excel معتبر نیست.'): never { throw new ApiError(422,$message); }
    public function read(string $bytes,string $filename,?string $sheet=null): array
    {
        if(strlen($bytes)>self::MAX_UPLOAD) throw new ApiError(413,'حداکثر حجم فایل ۱۰ مگابایت است.');
        $extension=strtolower(pathinfo($filename,PATHINFO_EXTENSION));
        if($extension==='csv') return $this->csv($bytes);
        if($extension!=='xlsx') self::invalid('فقط فایل CSV و XLSX مجاز است.');
        if(!class_exists(\ZipArchive::class) || !class_exists(\XMLReader::class)) throw new ApiError(503,'افزونه خواندن امن Excel در هاست فعال نیست.');
        $temporary=tmpfile(); if($temporary===false) throw new ApiError(503,'فایل موقت امن در دسترس نیست.'); $zip=new \ZipArchive();
        try {
            if(fwrite($temporary,$bytes)!==strlen($bytes) || !fflush($temporary)) throw new ApiError(503,'نوشتن فایل موقت کامل نشد.');
            $path=stream_get_meta_data($temporary)['uri']; if($zip->open($path,\ZipArchive::RDONLY)!==true) self::invalid();
            if($zip->numFiles>3000) self::invalid('تعداد اجزای فایل بیش از حد مجاز است.'); $expanded=0; $names=[];
            for($i=0;$i<$zip->numFiles;$i++) {
                $stat=$zip->statIndex($i); if(!$stat) self::invalid(); $name=$stat['name'];
                if(str_contains(strtolower($name),'vbaproject')) self::invalid('فایل دارای ماکرو مجاز نیست.');
                if(isset($names[$name]) || str_contains($name,'\\') || str_starts_with($name,'/') || preg_match('~(?:\A|/)\.\.(?:/|\z)~',$name) || ($stat['encryption_method'] ?? 0)!==0) self::invalid('ساختار فشرده امن نیست.');
                $names[$name]=true; $expanded+=$stat['size']; if($expanded>self::MAX_EXPANDED) self::invalid('حجم بازشده Excel بیش از حد مجاز است.');
            }
            $workbook=$this->xml($zip,'xl/workbook.xml',1048576); $sheets=[]; $active=0;
            try { while($workbook->read()) if($workbook->nodeType===\XMLReader::ELEMENT) {
                if($workbook->localName==='workbookView') $active=(int)($workbook->getAttribute('activeTab') ?? 0);
                if($workbook->localName==='sheet') { $name=$workbook->getAttribute('name'); $id=$workbook->getAttributeNs('id','http://schemas.openxmlformats.org/officeDocument/2006/relationships'); if(!$name || !$id || count($sheets)>=500 || mb_strlen($name)>160) self::invalid(); $sheets[]=['name'=>$name,'id'=>$id]; }
            } } finally { $workbook->close(); }
            if(!$sheets || count(array_unique(array_column($sheets,'name')))!==count($sheets)) self::invalid();
            $selected=$sheet===null ? ($sheets[$active] ?? null) : null;
            if($sheet!==null) foreach($sheets as $item) if($item['name']===$sheet) $selected=$item;
            if($selected===null) self::invalid('برگه انتخاب‌شده وجود ندارد.');
            $rels=$this->xml($zip,'xl/_rels/workbook.xml.rels',1048576); $target=null;
            try { while($rels->read()) if($rels->nodeType===\XMLReader::ELEMENT && $rels->localName==='Relationship' && $rels->getAttribute('Id')===$selected['id']) {
                if($rels->getAttribute('TargetMode')==='External' || $target!==null) self::invalid('ارجاع خارجی برگه مجاز نیست.'); $target=$rels->getAttribute('Target');
            } } finally { $rels->close(); }
            if(!is_string($target)) self::invalid();
            if(str_starts_with($target,'/xl/')) $target=substr($target,1); else $target='xl/'.$target;
            if(!preg_match('~\Axl/worksheets/[a-zA-Z0-9_-]+\.xml\z~D',$target)) self::invalid('مسیر برگه معتبر نیست.');
            $shared=[];
            if(isset($names['xl/sharedStrings.xml'])) { $reader=$this->xml($zip,'xl/sharedStrings.xml',self::MAX_EXPANDED); $text=null;
                try { while($reader->read()) if($reader->namespaceURI===self::NS) {
                    if($reader->nodeType===\XMLReader::ELEMENT && $reader->localName==='si') $text='';
                    if($reader->nodeType===\XMLReader::ELEMENT && $reader->localName==='t' && $text!==null) { $text.=$reader->readString(); if(mb_strlen($text)>10000) self::invalid('متن سلول بیش از حد بزرگ است.'); }
                    if($reader->nodeType===\XMLReader::END_ELEMENT && $reader->localName==='si') { if(count($shared)>1600080) self::invalid(); $shared[]=$text ?? ''; $text=null; }
                } } finally { $reader->close(); }
            }
            $rows=[]; $reader=$this->xml($zip,$target,self::MAX_EXPANDED); $current=null; $number=0; $cell=null; $numeric=[];
            try { while($reader->read()) {
                if($reader->nodeType===\XMLReader::ELEMENT && $reader->localName==='row' && $reader->namespaceURI===self::NS) {
                    $next=$reader->getAttribute('r'); if(!is_string($next) || !preg_match('/\A[1-9]\d{0,5}\z/D',$next) || (int)$next<=$number || (int)$next>self::MAX_ROWS+1) self::invalid('ابعاد یا شماره ردیف معتبر نیست.');
                    $number=(int)$next; $current=[]; if($reader->isEmptyElement) { $rows[$number]=[]; $current=null; }
                } elseif($reader->nodeType===\XMLReader::ELEMENT && $reader->localName==='c' && $reader->namespaceURI===self::NS && $current!==null) {
                    $ref=$reader->getAttribute('r'); if(!is_string($ref) || !preg_match('/\A([A-Z]{1,3})([1-9]\d{0,5})\z/D',$ref,$m) || (int)$m[2]!==$number) self::invalid();
                    $column=0; foreach(str_split($m[1]) as $letter) $column=$column*26+ord($letter)-64;
                    if($column>self::MAX_COLUMNS || array_key_exists($column-1,$current)) self::invalid('تعداد یا ترتیب ستون‌ها معتبر نیست.');
                    $cell=['index'=>$column-1,'type'=>$reader->getAttribute('t') ?? 'n','value'=>null,'formula'=>null,'inline'=>''];
                    if($reader->isEmptyElement) { $current[$column-1]=null; $cell=null; }
                } elseif($cell!==null && $reader->nodeType===\XMLReader::ELEMENT && $reader->namespaceURI===self::NS) {
                    if($reader->localName==='v') $cell['value']=$reader->readString();
                    elseif($reader->localName==='f') $cell['formula']='='.$reader->readString();
                    elseif($reader->localName==='t') $cell['inline'].=$reader->readString();
                } elseif($cell!==null && $reader->nodeType===\XMLReader::END_ELEMENT && $reader->localName==='c' && $reader->namespaceURI===self::NS) {
                    $value=$cell['formula'] ?? ($cell['type']==='inlineStr' ? $cell['inline'] : $cell['value']);
                    if($cell['formula']===null && $cell['type']==='s') { if(!is_string($value) || !ctype_digit($value) || !array_key_exists((int)$value,$shared)) self::invalid(); $value=$shared[(int)$value]; }
                    if($cell['formula']===null && $cell['type']==='n' && $value!==null) $numeric[$number][]=$cell['index'];
                    if($value!==null && mb_strlen((string)$value)>10000) self::invalid('متن سلول بیش از حد بزرگ است.');
                    $current[$cell['index']]=$value; $cell=null;
                } elseif($reader->nodeType===\XMLReader::END_ELEMENT && $reader->localName==='row' && $reader->namespaceURI===self::NS && $current!==null) { $rows[$number]=$current; $current=null; }
            } } finally { $reader->close(); }
            return $this->build($rows,$selected['name'],array_column($sheets,'name'),$numeric);
        } finally { if($zip->status===\ZipArchive::ER_OK) { try { $zip->close(); } catch(\ValueError) {} } fclose($temporary); }
    }
    private function xml(\ZipArchive $zip,string $name,int $limit): \XMLReader
    {
        $stat=$zip->statName($name); if(!$stat || $stat['size']>$limit) self::invalid();
        $memory=ini_get('memory_limit'); if(is_string($memory) && preg_match('/\A(\d+)([KMG]?)\z/i',$memory,$memoryParts)) { $budget=(int)$memoryParts[1]*(1024**([''=>0,'K'=>1,'M'=>2,'G'=>3][strtoupper($memoryParts[2])])); if($stat['size']>max(0,($budget-memory_get_usage(true))/3)) self::invalid('حجم برگه برای حافظه مجاز هاست زیاد است؛ فایل را به چند بخش تقسیم کنید.'); }
        $bytes=$zip->getFromName($name,$limit+1); if($bytes===false || strlen($bytes)!==$stat['size'] || str_contains($bytes,"\0") || preg_match('/<!\s*(?:DOCTYPE|ENTITY)/i',$bytes)) self::invalid('XML دارای ارجاع یا ساختار ناامن است.');
        if(!mb_check_encoding($bytes,'UTF-8') || (preg_match('/<\?xml[^>]*encoding=["\x27]([^"\x27]+)/i',$bytes,$m) && strtoupper($m[1])!=='UTF-8')) self::invalid('کدگذاری XML معتبر نیست.');
        // Reject malformed/truncated XML before consuming any otherwise plausible partial rows.
        $previous=libxml_use_internal_errors(true); libxml_clear_errors(); $validator=new \XMLReader();
        try { if(!$validator->XML($bytes,'UTF-8',LIBXML_NONET|LIBXML_COMPACT)) self::invalid(); $validator->setParserProperty(\XMLReader::LOADDTD,false); $validator->setParserProperty(\XMLReader::SUBST_ENTITIES,false); while($validator->read()) {} if(libxml_get_errors()) self::invalid(); }
        finally { $validator->close(); libxml_clear_errors(); libxml_use_internal_errors($previous); }
        $reader=new \XMLReader(); if(!@$reader->XML($bytes,'UTF-8',LIBXML_NONET|LIBXML_COMPACT)) self::invalid();
        $reader->setParserProperty(\XMLReader::LOADDTD,false); $reader->setParserProperty(\XMLReader::SUBST_ENTITIES,false); $reader->setParserProperty(\XMLReader::VALIDATE,false);
        return $reader;
    }
    private function csv(string $bytes): array
    {
        if(str_starts_with($bytes,"\xef\xbb\xbf")) $bytes=substr($bytes,3); if(!mb_check_encoding($bytes,'UTF-8') || str_contains($bytes,"\0")) self::invalid('فایل CSV را با UTF-8 ذخیره کنید.');
        $line=strtok($bytes,"\r\n") ?: ''; $delimiter=','; $score=-1;
        foreach([',',';',"\t"] as $candidate) { $count=count(str_getcsv($line,$candidate,'"','')); if($count>$score) { $score=$count; $delimiter=$candidate; } }
        $quoted=false; $start=true; $closed=false;
        for($i=0;$i<strlen($bytes);$i++) { $char=$bytes[$i];
            if($quoted) { if($char==='"') { if(($bytes[$i+1] ?? '')==='"') $i++; else { $quoted=false; $closed=true; } } continue; }
            if($char===$delimiter || $char==="\r" || $char==="\n") { $start=true; $closed=false; continue; }
            if($closed) self::invalid('ساختار نقل‌قول CSV معتبر نیست.');
            if($char==='"' && $start) $quoted=true; $start=false;
        }
        if($quoted) self::invalid('نقل‌قول CSV بسته نشده است.');
        $stream=fopen('php://temp/maxmemory:1048576','w+b'); if($stream===false) throw new ApiError(503,'خواندن فایل ممکن نیست.');
        try { fwrite($stream,$bytes); rewind($stream); $rows=[]; $number=0;
            while(($row=fgetcsv($stream,0,$delimiter,'"',''))!==false) { if(++$number>self::MAX_ROWS+1 || count($row)>self::MAX_COLUMNS) self::invalid('ابعاد فایل بیش از حد مجاز است.'); $rows[$number]=$row; } return $this->build($rows,null,[],[]);
        } finally { fclose($stream); }
    }
    private function build(array $raw,?string $sheet,array $sheets,array $numeric): array
    {
        if(!isset($raw[1])) self::invalid('عنوان ستون‌ها پیدا نشد.'); $first=$raw[1]; $last=$first ? max(array_keys($first)) : -1;
        while($last>=0 && (!isset($first[$last]) || $first[$last]==='')) $last--;
        if($last<0 || $last>=self::MAX_COLUMNS) self::invalid('عنوان ستون‌ها معتبر نیست.'); $headers=[];
        for($i=0;$i<=$last;$i++) $headers[]=self::header($first[$i] ?? null);
        if(in_array('',$headers,true) || count(array_unique($headers))!==count($headers)) self::invalid('عنوان ستون‌ها خالی یا تکراری است.'); $rows=[];
        foreach($raw as $number=>$values) {
            if($number===1 || !array_filter($values,static fn(mixed $v):bool=>$v!==null && $v!=='')) continue; $mapped=[];
            foreach($values as $index=>$value) { if($index>=$last+1 && $value!==null && $value!=='') self::invalid('ردیف ستون بدون عنوان دارد.'); if($value!==null && mb_strlen((string)$value)>10000) self::invalid('متن سلول بیش از حد بزرگ است.'); }
            foreach($headers as $index=>$header) $mapped[$header]=$values[$index] ?? null;
            $rows[]=['number'=>$number,'values'=>$mapped,'numeric_headers'=>array_values(array_intersect_key($headers,array_flip($numeric[$number] ?? [])))];
        }
        if(!$rows) self::invalid('فایل ردیف داده ندارد.'); return ['headers'=>$headers,'rows'=>$rows,'sheet_name'=>$sheet,'sheet_names'=>$sheets];
    }
    public function inspect(string $bytes,string $filename,?string $sheet=null): array { $table=$this->read($bytes,$filename,$sheet); return ['headers'=>$table['headers'],'row_count'=>count($table['rows']),'sheet_name'=>$table['sheet_name'],'sheet_names'=>$table['sheet_names'],'file_checksum'=>hash('sha256',$bytes),'sample'=>array_column(array_slice($table['rows'],0,10),'values')]; }
    public static function csvCell(mixed $value): string { $text=$value===null ? '' : (string)$value; return preg_match('/\A\s*[=+\-@]/u',$text) || preg_match('/\A[\t\r\n]/',$text) ? "'".$text : $text; }
}
