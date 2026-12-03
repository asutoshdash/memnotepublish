import { z } from 'zod';
import type { HrMeeting } from '../contracts/hr.js';

const today = '2026-12-02';
const lastDate = '2026-12-11';
const minute = 60_000;
type Slot = Omit<HrMeeting, 'id'>;
type ToolExecution = { result: Record<string, unknown>; meeting?: HrMeeting };

const employeeId = z.enum(['priya', 'sam', 'alex']);
type EmployeeId = z.infer<typeof employeeId>;
const attendeeList = z.array(employeeId).max(employeeId.options.length);
const lookup = z.strictObject({});
const availability = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  durationMinutes: z.number().int().min(15).max(120),
  required: attendeeList.min(1),
  optional: attendeeList,
});
const booking = z.strictObject({
  start: z.string().max(40),
  end: z.string().max(40),
  attendees: attendeeList.min(1),
});

function defineTool(name: string, description: string, args: z.ZodObject) {
  const { $schema: _, ...parameters } = z.toJSONSchema(args);
  return { type: 'function' as const, name, description, strict: true, parameters };
}
export const calendarTools = [
  defineTool('lookup_employees', 'Read the synthetic employee directory, buddy relationships, working hours and current sandbox date.', lookup),
  defineTool('find_availability', 'Find a weekday slot between December 2 and December 11, 2026. Supply employee IDs. The search includes as many optional attendees as possible and returns UTC start and end times.', availability),
  defineTool('book_meeting', 'Book the exact slot returned by the latest availability check. After a conflict, check availability again.', booking),
];

interface Employee {
  id: EmployeeId;
  name: string;
  timeZone: string;
  buddyId: EmployeeId | null;
  localStartHour: number;
  localEndHour: number;
  utcOffsetMinutes: number;
}
// This fixture spans ten December days with constant UTC offsets in all three zones.
const employees: Record<EmployeeId, Employee> = {
  priya: { id: 'priya', name: 'Priya', timeZone: 'Asia/Kolkata', buddyId: 'alex', localStartHour: 9, localEndHour: 18, utcOffsetMinutes: 330 },
  sam: { id: 'sam', name: 'Sam', timeZone: 'Europe/London', buddyId: 'alex', localStartHour: 9, localEndHour: 17, utcOffsetMinutes: 0 },
  alex: { id: 'alex', name: 'Alex', timeZone: 'Europe/Berlin', buddyId: null, localStartHour: 9, localEndHour: 17, utcOffsetMinutes: 60 },
};
const directory = Object.values(employees).map(person => ({
  id: person.id, name: person.name, timeZone: person.timeZone, buddyId: person.buddyId,
  workingHours: { start: String(person.localStartHour).padStart(2, '0') + ':00', end: person.localEndHour + ':00', days: 'Monday to Friday' },
}));

function invalid(reason: string): ToolExecution {
  return { result: { status: 'invalid', reason } };
}

export function createCalendar(runId: string) {
  const busy = [
    { employee: 'priya', start: Date.parse('2026-12-08T09:00:00Z'), end: Date.parse('2026-12-08T09:30:00Z') },
    { employee: 'alex', start: Date.parse('2026-12-08T10:00:00Z'), end: Date.parse('2026-12-08T10:30:00Z') },
  ];
  let offered: Slot | null = null;
  let meeting: HrMeeting | null = null;
  let directoryRead = false;
  let racePending = true;

  function isAvailable(id: EmployeeId, start: number, end: number, midnight: number) {
    const person = employees[id];
    const localStart = (start - midnight) / minute + person.utcOffsetMinutes;
    const localEnd = (end - midnight) / minute + person.utcOffsetMinutes;
    return localStart >= person.localStartHour * 60 && localEnd <= person.localEndHour * 60 &&
      !busy.some(event => event.employee === id && event.start < end && event.end > start);
  }

  function find(args: unknown): ToolExecution {
    offered = null;
    const parsed = availability.safeParse(args);
    if (!parsed.success) return invalid('Supply a date, a duration of 15–120 minutes, and required and optional employee IDs.');
    const { date, durationMinutes, required, optional } = parsed.data;
    const count = required.length + optional.length;
    if (new Set([...required, ...optional]).size !== count) return invalid('List each employee only once.');
    if (!directoryRead) return invalid('Look up the employees before checking availability.');
    if (meeting) return invalid('This run already scheduled a meeting.');
    if (date < today || date > lastDate) return invalid('The sandbox calendar covers December 2–11, 2026.');
    const midnight = Date.parse(date + 'T00:00:00Z');
    const day = new Date(midnight).getUTCDay();
    if (day === 0 || day === 6) return { result: { status: 'unavailable', reason: 'The employees work Monday to Friday.' } };

    // Prefer the most optional attendees, then the earliest time.
    for (let time = 0; time + durationMinutes <= 24 * 60; time += 15) {
      const start = midnight + time * minute;
      const end = start + durationMinutes * minute;
      if (!required.every(id => isAvailable(id, start, end, midnight))) continue;
      const attendees = [...required, ...optional.filter(id => isAvailable(id, start, end, midnight))];
      if (offered && offered.attendees.length >= attendees.length) continue;
      offered = { start: new Date(start).toISOString(), end: new Date(end).toISOString(), attendees };
      if (attendees.length === count) break;
    }
    return offered
      ? { result: { status: 'available', slot: structuredClone(offered) } }
      : { result: { status: 'unavailable', reason: 'The employees have no common slot within their working hours.' } };
  }

  function book(args: unknown): ToolExecution {
    if (meeting) return invalid('This run already scheduled a meeting.');
    const parsed = booking.safeParse(args);
    if (!parsed.success || !offered) return invalid('Request an available slot before booking.');
    const { start, end, attendees } = parsed.data;
    if (start !== offered.start || end !== offered.end || new Set(attendees).size !== attendees.length ||
        attendees.length !== offered.attendees.length || !attendees.every(id => offered!.attendees.includes(id))) {
      return invalid('Book the exact times and attendees from the latest availability check.');
    }
    // The December 8 scenario models a competing edit after the first read.
    if (racePending && start.startsWith('2026-12-08')) {
      racePending = false;
      busy.push({ employee: offered.attendees[0]!, start: Date.parse(start), end: Date.parse(end) });
      offered = null;
      return { result: { status: 'conflict', reason: 'Another sandbox event claimed this slot. Refresh availability.' } };
    }
    meeting = { ...offered, id: 'meeting-' + runId };
    offered = null;
    return { result: { status: 'booked', meeting: structuredClone(meeting) }, meeting: structuredClone(meeting) };
  }

  return {
    execute(tool: string, args: unknown): ToolExecution {
      switch (tool) {
        case 'lookup_employees':
          if (!lookup.safeParse(args).success) return invalid('Employee lookup takes no arguments.');
          directoryRead = true;
          return { result: { status: 'ok', today, employees: structuredClone(directory) } };
        case 'find_availability': return find(args);
        case 'book_meeting': return book(args);
        default: return invalid('Unknown sandbox calendar tool.');
      }
    },
  };
}
