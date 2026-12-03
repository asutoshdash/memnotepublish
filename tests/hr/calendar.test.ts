import { describe, expect, it } from 'vitest';
import { calendarTools, createCalendar } from '../../src/hr/calendar.js';

const request = { date: '2026-12-08', durationMinutes: 30, required: ['priya', 'sam'], optional: ['alex'] };
const firstSlot = { start: '2026-12-08T09:30:00.000Z', end: '2026-12-08T10:00:00.000Z', attendees: ['priya', 'sam', 'alex'] };

describe('per-run synthetic calendar', () => {
  it('exposes a closed tool set and requires a directory lookup before scheduling', () => {
    expect(calendarTools.map(tool => tool.name)).toEqual(['lookup_employees', 'find_availability', 'book_meeting']);
    const cal = createCalendar('r');
    expect(cal.execute('find_availability', request).result.status).toBe('invalid');
    expect(cal.execute('lookup_employees', { department: 'HR' }).result.status).toBe('invalid');
    expect(cal.execute('lookup_employees', {}).result).toMatchObject({ today: '2026-12-02', employees: [
      { id: 'priya', buddyId: 'alex', timeZone: 'Asia/Kolkata' }, { id: 'sam' }, { id: 'alex' },
    ] });
    expect(cal.execute('invite_remote', {}).result.status).toBe('invalid');
  });

  it('honors local working hours, busy periods and an optional buddy, then records a refreshed booking', () => {
    const cal = createCalendar('a');
    cal.execute('lookup_employees', {});
    const find = () => cal.execute('find_availability', request).result.slot;
    expect(find()).toEqual(firstSlot);
    expect(cal.execute('book_meeting', firstSlot).result.status).toBe('conflict');
    expect(cal.execute('book_meeting', firstSlot).result.status).toBe('invalid');
    const next = find();
    expect(next).toEqual({ ...firstSlot, start: '2026-12-08T10:30:00.000Z', end: '2026-12-08T11:00:00.000Z' });
    expect(cal.execute('book_meeting', firstSlot).result.status).toBe('invalid');
    const booked = cal.execute('book_meeting', next);
    expect(booked.result).toEqual({ status: 'booked', meeting: booked.meeting });
    expect(booked.meeting).toMatchObject({ id: 'meeting-a', attendees: firstSlot.attendees });
    expect(cal.execute('book_meeting', next).result.status).toBe('invalid');

    const second = createCalendar('b');
    second.execute('lookup_employees', {});
    expect(second.execute('find_availability', request).result.slot).toEqual(firstSlot);
  });

  it('rejects off-fixture dates, unknown or duplicate attendees, and tampered offers', () => {
    const cal = createCalendar('r');
    cal.execute('lookup_employees', {});
    for (const override of [
      { date: '2026-12-15' }, { required: ['sam', 'sam'] }, { optional: ['sam'] },
      { durationMinutes: -1 }, { optional: ['external'] }, { required: [] },
    ]) {
      expect(cal.execute('find_availability', { ...request, ...override }).result.status).toBe('invalid');
    }
    expect(cal.execute('find_availability', { ...request, date: '2026-12-05' }).result.status).toBe('unavailable');
    const result = cal.execute('find_availability', request).result;
    expect(result.slot).toEqual(firstSlot);
    for (const attendees of [['priya'], ['alex','alex','sam']]) {
      expect(cal.execute('book_meeting', { ...firstSlot, attendees }).result.status).toBe('invalid');
    }
  });

  it('can book an available date without encountering the example conflict', () => {
    const cal = createCalendar('r');
    cal.execute('lookup_employees', {});
    const { slot } = cal.execute('find_availability', { ...request, date: '2026-12-09', durationMinutes: 45 }).result;
    expect(cal.execute('book_meeting', slot).meeting).toEqual({
      id: 'meeting-r', start: '2026-12-09T09:00:00.000Z', end: '2026-12-09T09:45:00.000Z', attendees: firstSlot.attendees,
    });
  });
});
