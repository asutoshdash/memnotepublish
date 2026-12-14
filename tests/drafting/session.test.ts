import { describe, expect, it, vi } from 'vitest';
import { captureSessionSource } from '../../src/contracts/index.js';
import { DRAFT_OUTPUT_TOKENS, generateDraftProposals } from '../../src/drafting/index.js';

const source = { kind: 'artifact' as const, filename: 'development.md', startLine: 2, endLine: 3, text: 'Private unrelated history\nAgent refused renewal.\nChecker: the hold was cancelled.\nOmitted conversation' };
const request = { source, model: 'fixture-model-alias', confirmPaid: true };
const proposal = { kind: 'lesson', title: 'Check hold status', experience: 'The checker found a cancelled hold.', lesson: 'Inspect the current hold status.', applicability: { scope: 'Loan renewal', prerequisites: ['A hold exists'], exceptions: [] } };
function fixture(proposals: unknown, model: string | null = 'fixture-observed-model') {
  return vi.fn<typeof fetch>().mockResolvedValue(Response.json({ model, status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ proposals }) }] }] }));
}

describe('session drafting', () => {
  it('sends only the selected passage and previews multiple lessons under the observed model identity', async () => {
    const proposals = [proposal, { ...proposal, title: 'Check remaining allowance' }];
    const transport = fixture(proposals);
    expect(await generateDraftProposals(request, { transport })).toEqual({ source: captureSessionSource(source), drafter: { kind: 'model', name: 'fixture-observed-model' }, proposals });
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    const requestBody = JSON.parse(String(init?.body));
    expect(JSON.parse(requestBody.input)).toEqual({ passage: 'Agent refused renewal.\nChecker: the hold was cancelled.' });
    expect(requestBody).toMatchObject({ store: false, tools: [], max_output_tokens: DRAFT_OUTPUT_TOKENS, model: request.model });
    expect(init?.body).not.toContain('Private unrelated history');
    expect(init?.body).not.toContain('development.md');
    expect(init?.headers).not.toHaveProperty('authorization');
  });
  it('accepts zero lessons for an observed live turn', async () => {
    const live = { kind: 'live' as const, sessionId: 'desk', firstTurn: 't1', lastTurn: 't1', text: 'Reader greeted the agent.' };
    expect((await generateDraftProposals({ ...request, source: live }, { transport: fixture([]) })).proposals).toEqual([]);
  });
  it('requires consent before execution and rejects an invalid source before egress', async () => {
    const transport = fixture([]);
    await expect(generateDraftProposals({ ...request, confirmPaid: false }, { transport })).rejects.toThrow(/Confirm/);
    await expect(generateDraftProposals({ ...request, source: { ...source, endLine: 50 } }, { transport })).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });
  it('rejects malformed proposals and missing model identity', async () => {
    await expect(generateDraftProposals(request, { transport: fixture([{ ...proposal, title: '' }]) })).rejects.toThrow(/invalid proposal/);
    await expect(generateDraftProposals(request, { transport: fixture([], null) })).rejects.toThrow(/invalid proposal/);
  });
  it('rejects refusal and provider failure without logging session or provider detail', async () => {
    const refusal = Response.json({ model: 'observed', status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: source.text }] }] });
    await expect(generateDraftProposals(request, { transport: vi.fn().mockResolvedValue(refusal) })).rejects.toThrow('The drafting provider returned an incomplete or invalid proposal response');
    await expect(generateDraftProposals(request, { transport: vi.fn().mockResolvedValue(new Response(source.text, { status: 429 })) })).rejects.toThrow('The drafting provider rejected the request (HTTP 429)');
  });
});
