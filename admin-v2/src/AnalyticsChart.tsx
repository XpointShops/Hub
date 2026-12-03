import { useEffect, useRef } from 'react';
import { init, use } from 'echarts/core';
import { LineChart, BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, AriaComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
use([LineChart, BarChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer]);
export type ChartMetric = { label: string; count: number };
export function dayLabel(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00+03:30`))
    ? new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric', timeZone: 'Asia/Tehran' }).format(new Date(`${value}T12:00:00+03:30`)) : value;
}
export default function AnalyticsChart({ items, daily = false, title }: { items: ChartMetric[]; daily?: boolean; title: string }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!element.current || !items.length) return;
    const chart = init(element.current, undefined, { renderer: 'svg' });
    const draw = () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      const ink = dark ? '#e4edf5' : '#384354', line = dark ? '#43505d' : '#dce2e9';
      chart.setOption({ animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
        textStyle: { fontFamily: 'inherit', color: ink }, aria: { enabled: true, label: { description: title } },
        tooltip: { trigger: 'axis', renderMode: 'richText', backgroundColor: dark ? '#252e38' : '#fff', textStyle: { color: ink } }, grid: { left: 55, right: 20, bottom: 80, top: 20 },
        xAxis: { type: 'category', data: items.map(item => daily ? dayLabel(item.label) : item.label), axisLabel: { color: ink, width: 100, overflow: 'truncate', rotate: daily ? 35 : 15 }, axisLine: { lineStyle: { color: line } } },
        yAxis: { type: 'value', minInterval: 1, axisLabel: { color: ink }, splitLine: { lineStyle: { color: line } } }, series: [{ type: daily ? 'line' : 'bar', data: items.map(item => item.count), itemStyle: { color: dark ? '#ffb582' : '#c34b12' }, smooth: false }] });
    };
    draw(); window.addEventListener('xpoint:theme', draw);
    const observer = new ResizeObserver(() => chart.resize()); observer.observe(element.current);
    return () => { window.removeEventListener('xpoint:theme', draw); observer.disconnect(); chart.dispose(); };
  }, [items, daily, title]);
  return <section className="usage-panel"><h2>{title}</h2>{items.length
    ? <div ref={element} className="analytics-chart" role="img" aria-label={`${title}؛ داده دقیق در فهرست متنی پایین صفحه`} />
    : <p>برای این بازه هنوز داده‌ای ثبت نشده است.</p>}</section>;
}
