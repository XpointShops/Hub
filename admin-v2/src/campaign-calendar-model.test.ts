import { it, expect } from 'vitest';
import { calendarEvents, overlappingCampaigns } from './campaign-calendar-model';
import type { Campaign } from './campaign-model';
const item = { id: 'a', title: '<img src=x>', placement: 'banner', is_enabled: true, starts_at: '2026-11-16T20:30:00Z', ends_at: '2026-11-17T20:30:00Z' } as Campaign;
it('keeps exact UTC instants and marks end-only events, omitting unscheduled ones', () => {
  const events = calendarEvents([item, { ...item, id: 'b', starts_at: null }, { ...item, id: 'c', starts_at: null, ends_at: null }]);
  expect(events).toHaveLength(2); expect(events[0].start).toBe(item.starts_at); expect(events[0].title).toBe('<img src=x>'); expect(events[1].title).toContain('فقط پایان'); expect(events[1].end).toBeUndefined();
});
it('overlap uses half-open time windows and respects placement and disabled state', () => {
  expect(overlappingCampaigns([item, { ...item, id: 'b', starts_at: item.ends_at, ends_at: null }])).toEqual([]);
  expect(overlappingCampaigns([item, { ...item, id: 'b', placement: 'festival' }])).toEqual([]);
  expect(overlappingCampaigns([item, { ...item, id: 'b', is_enabled: false }])).toEqual([]);
  expect(overlappingCampaigns([item, { ...item, id: 'b', starts_at: null, ends_at: null }])).toHaveLength(1);
});
