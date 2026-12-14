import { createHash } from 'node:crypto';
import { z } from 'zod';

const label = z.string().trim().min(1).max(256);
const passage = z.string().min(1).max(16000).refine(value => Boolean(value.trim()), 'Select a nonempty passage.');
const artifactText = z.string().min(1).max(131072)
  .refine(value => Buffer.byteLength(value, 'utf8') <= 131072, 'Session artifacts may contain at most 128 KiB of UTF-8 text.');
const live = { kind: z.literal('live'), sessionId: label, firstTurn: label, lastTurn: label, sourceAgent: label.optional() };
const artifact = {
  kind: z.literal('artifact'), filename: label.regex(/^[^/\\\x00-\x1f]+$/),
  startLine: z.number().int().positive(), endLine: z.number().int().positive(),
  sourceAgent: label.optional(), sessionId: label.optional(),
};
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

export const SessionSourceInput = z.discriminatedUnion('kind', [
  z.strictObject({ ...live, text: passage }),
  z.strictObject({ ...artifact, text: artifactText }),
]);
export type SessionSourceInput = z.infer<typeof SessionSourceInput>;
export const SessionSource = z.discriminatedUnion('kind', [
  z.strictObject({ ...live, passage, digest: sha256 }),
  z.strictObject({ ...artifact, passage, digest: sha256 }),
]);
export const DraftingAgent = z.strictObject({ kind: z.enum(['agent', 'model']), name: label });
export type DraftingAgent = z.infer<typeof DraftingAgent>;
export const SessionEvidence = z.strictObject({ source: SessionSource, drafter: DraftingAgent });

export function captureSessionSource(input: SessionSourceInput): z.infer<typeof SessionSource> {
  const { text, ...locator } = SessionSourceInput.parse(input);
  const digest = createHash('sha256').update(text, 'utf8').digest('hex');
  let selected = text;
  if (locator.kind === 'artifact') {
    const lines = text.split(/\r\n|\n|\r/);
    if (locator.endLine > lines.length || locator.startLine > locator.endLine) {
      throw new z.ZodError([{ code: 'custom', path: ['endLine'], message: 'Select an inclusive line range within the artifact.' }]);
    }
    selected = lines.slice(locator.startLine - 1, locator.endLine).join('\n');
  }
  return SessionSource.parse({ ...locator, passage: selected, digest });
}
