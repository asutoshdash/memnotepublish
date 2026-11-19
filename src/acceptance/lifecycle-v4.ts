import { digest } from '../contracts/index.js';

export interface LifecycleLesson { id: string; source: string; lesson: string; question: string; answer: string; exception?: string }

export const stageALessons: readonly LifecycleLesson[] = Object.freeze([
  { id: 'sqlite_authority', source: 'src/storage/sqlite/index.ts', lesson: 'SQLite publication is transactional and immutable.', question: 'What publication property must SQLite preserve?', answer: 'transactional immutable publication' },
  { id: 'git_remote', source: 'src/storage/git/index.ts', lesson: 'Configured Git publication succeeds only after ordinary non-force remote confirmation.', question: 'When is configured Git publication successful?', answer: 'after non-force remote confirmation' },
  { id: 'evaluation_unit', source: 'src/evaluation/index.ts', lesson: 'Independent tasks, not repeats, are the confidence-interval sampling unit.', question: 'What is the evaluation sampling unit?', answer: 'independent tasks' },
  { id: 'retrieval_budget', source: 'src/contracts/application.ts', lesson: 'The default retrieval budget is 2000 utf8-byte-v1 units.', question: 'What is the default retrieval budget?', answer: '2000 utf8-byte-v1 units' },
  { id: 'ranking', source: 'src/contracts/index.ts', lesson: 'Ranking weights are relevance 50%, reliability 25%, usefulness 15%, freshness 10%.', question: 'State the ranking weights in order.', answer: '50/25/15/10' },
  { id: 'hook_start', source: 'src/adapters/codex/hooks.ts', lesson: 'SessionStart pins and retrieves approved memory.', question: 'Which hook pins and retrieves approved memory?', answer: 'SessionStart' },
  { id: 'hook_stop', source: 'src/adapters/codex/hooks.ts', lesson: 'Stop may request at most one guarded continuation per turn.', question: 'What continuation bound applies at Stop?', answer: 'at most one guarded continuation per turn' },
  { id: 'hook_end', source: 'src/adapters/codex/hooks.ts', lesson: 'SessionEnd records closure and never continues reasoning.', question: 'What must SessionEnd do?', answer: 'record closure and never continue reasoning' },
  { id: 'http_origin', source: 'src/http/index.ts', lesson: 'Browser origins must be canonical loopback HTTP origins.', question: 'Which browser origins are accepted?', answer: 'canonical loopback HTTP origins' },
  { id: 'auth_publish', source: 'src/domain/index.ts', lesson: 'Only reviewer credentials may approve, publish, or roll back.', question: 'Which credential role may publish?', answer: 'reviewer' },
  { id: 'cli_verify', source: 'package.json', lesson: 'The integrated verification entry point is npm run verify.', question: 'Which command runs integrated verification?', answer: 'npm run verify' },
  { id: 'retry', source: 'src/adapters/responses/index.ts', lesson: 'A reserved Responses attempt is durable and is never automatically retried.', question: 'Can a reserved Responses attempt automatically retry?', answer: 'no' },
]);

export const stageBLessons: readonly LifecycleLesson[] = Object.freeze([
  { id: 'release_pin', source: 'src/domain/index.ts', lesson: 'Sessions remain on their exact release until explicit refresh.', question: 'When does a session change releases?', answer: 'only on explicit refresh' },
  { id: 'eligibility', source: 'src/domain/index.ts', lesson: 'Applicability and publication filters run before ranking.', question: 'What happens before ranking?', answer: 'applicability and publication filters' },
  { id: 'neutral_use', source: 'src/domain/index.ts', lesson: 'Usefulness is neutral when evidence is absent.', question: 'How is usefulness scored without evidence?', answer: 'neutral' },
  { id: 'retirement', source: 'src/domain/retirement.ts', lesson: 'Retirement preserves historical releases and revisions.', question: 'What history does retirement preserve?', answer: 'historical releases and revisions' },
  { id: 'rotation', source: 'src/domain/rotation.ts', lesson: 'Credential rotation preserves the principal role and grants.', question: 'What does credential rotation preserve?', answer: 'principal role and grants' },
  { id: 'backup_quiescence', source: 'src/administration/index.ts', lesson: 'Operational backup requires a quiesced workspace.', question: 'What state is required for operational backup?', answer: 'quiesced workspace' },
  { id: 'mcp_role', source: 'src/mcp/index.ts', lesson: 'The MCP transport is agent-only.', question: 'Which role may use MCP?', answer: 'agent' },
  { id: 'cost_missing', source: 'src/evaluation/index.ts', lesson: 'Missing monetary cost remains unavailable, never zero.', question: 'How is missing monetary cost reported?', answer: 'unavailable' },
]);

export const lifecycleV4Digest = () => digest({ stageALessons, stageBLessons });
