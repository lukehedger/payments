import type { InterviewScript } from '../script.ts';

export const ARCHITECTURE_DECISIONS =
  '<!-- The architecture interview writes this section. -->';

export const architectureInterview = {
  id: 'architecture',
  version: 1,
  title: 'Architecture',
  purpose:
    'Choose the state mode and record how requests, asynchronous work and AWS resources fit the core rules in ARCHITECTURE.md.',
  requiredFor: ['greenfield', 'migration'],
  sections: [
    {
      title: 'State',
      questions: [
        {
          id: 'state-mode',
          prompt:
            'Does the core keep state as an event stream or as a record guarded by a state machine?',
          guidance:
            'Recommend event sourcing: append-only events remove write conflicts, give a complete audit trail and make commands idempotent. CRUD suits an entity whose history nobody needs.',
          choices: ['event-sourcing', 'crud'],
          recommended: 'event-sourcing',
        },
      ],
    },
    {
      title: 'Flows',
      questions: [
        {
          id: 'synchronous-operations',
          prompt:
            'Which operations must answer the caller synchronously over the API?',
        },
        {
          id: 'asynchronous-flows',
          prompt: 'Which work happens after a decision, and what starts it?',
          guidance:
            'Such as a queue consumer, a durable function, a schedule or a callback from an external system.',
        },
        {
          id: 'callers',
          prompt: 'Who calls the API, and how do they authenticate?',
        },
      ],
    },
    {
      title: 'AWS',
      questions: [
        {
          id: 'accounts',
          prompt: 'Which AWS accounts and regions hold each environment?',
          guidance: 'ARCHITECTURE.md deploys one stack to each account.',
        },
        {
          id: 'services',
          prompt:
            'Which AWS services does the system need beyond the API, the functions and the table?',
          guidance:
            'Challenge each one. Every service the stack adds is one more thing to observe and secure.',
        },
        {
          id: 'service-levels',
          prompt: 'What load, latency and availability must the system meet?',
        },
        {
          id: 'retention',
          prompt:
            'How long must the system keep its data, and what must it delete?',
        },
      ],
    },
  ],
  outputs: [
    {
      path: 'ARCHITECTURE.md',
      template: 'ARCHITECTURE.md',
      instructions:
        'Replace the comment in the Decisions section with one subsection per answer. Keep every core rule. If a decision breaks a rule, state the rule, the decision and the reason. The orchestrator removes the blocks of the state mode the user did not choose from every file in the checkout when the interview completes.',
      placeholders: [ARCHITECTURE_DECISIONS],
    },
  ],
} as const satisfies InterviewScript;
