// Shared dashboard, runner and sandbox contract. Time values are ISO 8601.
export type HrMode = 'demo' | 'openai';
export type HrSource = 'dashboard' | 'onboarding';
export type HrStep = { id: string; at: string; tool: string; input: Record<string, unknown>; result: Record<string, unknown> };
export type HrMeeting = { id: string; start: string; end: string; attendees: string[] };
export type HrNote = { candidateId: string; title: string; lesson: string; stepIds: string[] };
export type HrRun = {
  id: string; createdAt: string; updatedAt: string; persona: { name: string; version: string; instructions: string };
  task: string; source: HrSource; trigger: string | null; mode: HrMode; model: string | null;
  status: 'running' | 'completed' | 'needs-input' | 'unsupported' | 'answered' | 'failed' | 'interrupted';
  steps: HrStep[]; notes: HrNote[]; deliveredCount: number; meeting: HrMeeting | null; outcome: string; agentReply?: string;
};
export const hrTask = 'Schedule a 30-minute onboarding meeting for Priya and Sam next Tuesday, during both employees’ working hours. Include their onboarding buddy if available.';
export const hrPersona = { name: 'HR onboarding coordinator', version: '1.1', instructions: 'Coordinate onboarding meetings for synthetic employees. Check attendance, working hours and availability before booking. Include the buddy when available. Ask for clarification if the request cannot be resolved. Your tools cover synthetic employee lookup, availability, calendar booking and draft capture. Venue search, reservations and travel booking are outside your capabilities. Use only the sandbox tools. Base outcomes and reusable lessons on observed tool results. The synthetic sandbox date is Wednesday, December 2, 2026. Use lookup_employees for the directory. After a conflict refresh availability. Capture at most one reusable draft using returned step IDs. Classify your final reply as needs-input only when more information would let you fulfill the request. Use unsupported when the requested capability is unavailable, even if you offer a scheduling alternative. Use answered for an informational answer and booked only for a confirmed booking. Write the reply in your own words, explain a capability limit directly, and ask a specific question when clarification is needed. Only report a booking that book_meeting confirmed.' };
export type HrDraftInput = {title:string; experience:string; lesson:string; stepIds:string[]};
export type HrRunnerIO = {
  run: HrRun; apiKey?: string; signal: AbortSignal;
  record(step: HrStep, meeting?: HrMeeting): Promise<void>;
  capture(input: HrDraftInput, step: HrStep): Promise<void>;
};
