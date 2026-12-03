<?php
declare(strict_types=1);
namespace XPoint;

/** Minimal real XLSX, inline strings only: customer-controlled text is never a formula. */
final class SpreadsheetExport
{
    public function __construct(private readonly string $temporaryRoot, string $publicRoot) { new PrivateFiles($temporaryRoot,$publicRoot); }
    public function workbook(array $rows):string
    {
        if(count($rows)>10001) throw new ApiError(400,'خروجی بیش از ۱۰هزار ردیف است.');
        $escape=static fn(string $s):string=>htmlspecialchars($s,ENT_XML1|ENT_QUOTES,'UTF-8');
        $sheet='<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><sheetData>';
        foreach($rows as $i=>$row) { $sheet.='<row r="'.($i+1).'">'; foreach(array_values($row) as $j=>$cell) { if($j>25 || (!is_string($cell) && !is_int($cell))) throw new ApiError(503,'ساختار خروجی معتبر نیست.'); $ref=chr(65+$j).($i+1); $sheet.='<c r="'.$ref.'"'.(is_int($cell) ? '><v>'.$cell.'</v>' : ' t="inlineStr"><is><t xml:space="preserve">'.$escape($cell).'</t></is>').'</c>'; } $sheet.='</row>'; if(strlen($sheet)>16777216) throw new ApiError(413,'حجم خروجی بیش از حد مجاز است.'); }
        $sheet.='</sheetData><autoFilter ref="A1:G'.max(1,count($rows)).'"/></worksheet>';
        $files=[
            '[Content_Types].xml'=>'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
            '_rels/.rels'=>'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
            'xl/workbook.xml'=>'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="مشتریان" sheetId="1" r:id="rId1"/></sheets></workbook>',
            'xl/_rels/workbook.xml.rels'=>'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
            'xl/worksheets/sheet1.xml'=>$sheet,
        ];
        $path=$this->temporaryRoot.'/xlsx-'.bin2hex(random_bytes(16)).'.tmp'; $handle=@fopen($path,'x+b'); if($handle===false) throw new ApiError(503,'ساخت خروجی ممکن نیست.');
        try { if(!chmod($path,0600)) throw new ApiError(503,'انبار خروجی امن نیست.'); fclose($handle); $handle=null; $zip=new \ZipArchive(); if($zip->open($path,\ZipArchive::OVERWRITE)!==true) throw new ApiError(503,'ساخت خروجی ممکن نیست.'); try { foreach($files as $name=>$content) if(!$zip->addFromString($name,$content)) throw new ApiError(503,'ساخت خروجی ممکن نیست.'); } finally { $zip->close(); } $result=file_get_contents($path); if($result===false) throw new ApiError(503,'خواندن خروجی ممکن نیست.'); return $result; }
        finally { if(is_resource($handle)) fclose($handle); if(is_file($path) && !is_link($path)) unlink($path); }
    }
}
