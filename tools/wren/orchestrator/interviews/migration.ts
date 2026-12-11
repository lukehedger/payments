import type { InterviewScript } from '../script.ts';

export const migrationInterview = {
  id: 'migration',
  version: 1,
  title: 'Migration',
  purpose:
    'Assess the previous implementation, plan how traffic and data move to the new one and agree which behaviours the parity tests pin. Read the code and documents outside the app directory first, draft each answer and ask the user to confirm it.',
  requiredFor: ['migration'],
  sections: [
    {
      title: 'Assessment',
      questions: [
        {
          id: 'previous-implementation',
          prompt:
            'What is the previous implementation, and where does its code run?',
        },
        {
          id: 'assessment',
          prompt:
            'How does the previous implementation compare with the target architecture?',
          guidance:
            'Cover architecture and codebase structure, AWS service sprawl, test quality and coverage, CI checks, the delivery pipeline, tooling, and documentation and agentic guides.',
        },
      ],
    },
    {
      title: 'Traffic',
      questions: [
        {
          id: 'routing-config',
          prompt: 'Which file or service decides where traffic goes?',
          guidance:
            'It replaces <routing config> in CLAUDE.md. The shell step builds it.',
        },
        {
          id: 'shift-strategy',
          prompt: 'How does traffic move to the new implementation?',
          choices: ['by-route', 'by-percentage', 'by-tenant', 'all-at-once'],
          recommended: 'by-route',
        },
        {
          id: 'rollback',
          prompt: 'How does traffic move back if the new implementation fails?',
        },
      ],
    },
    {
      title: 'Data',
      questions: [
        {
          id: 'data-model',
          prompt:
            'Which data does the previous implementation hold, and in what shape?',
          guidance:
            'Express each store as a schema, so the plan can map it to the new model.',
        },
        {
          id: 'data-movement',
          prompt: 'How does existing data reach the new implementation?',
          guidance:
            'Such as a backfill, a dual write or a replay of history as events.',
        },
      ],
    },
    {
      title: 'Parity',
      questions: [
        {
          id: 'parity-scope',
          prompt: 'Which observable behaviours must stay identical?',
          guidance:
            'Responses, status codes, side effects, published events and error shapes.',
        },
        {
          id: 'intended-differences',
          prompt: 'Which behaviours change on purpose?',
        },
        {
          id: 'parity-method',
          prompt: 'How do the parity tests compare the two implementations?',
          choices: ['characterisation-tests', 'shadow-traffic', 'both'],
          recommended: 'characterisation-tests',
        },
        {
          id: 'cutover',
          prompt:
            'When is the migration done, and when is the previous implementation removed?',
        },
      ],
    },
  ],
  outputs: [
    {
      path: 'docs/migration-plan.md',
      template: 'tools/wren/orchestrator/templates/migration-plan.md',
      instructions:
        'Copy the template to the output path and fill each placeholder. List every invariant in DOMAIN.md. If the domain interview is not complete, list the invariants the existing code enforces and mark the list provisional.',
      placeholders: [
        '<assessment>',
        '<invariants>',
        '<data model>',
        '<routing>',
        '<rollback>',
        '<cutover>',
      ],
    },
    {
      path: 'docs/parity-tests.md',
      template: 'tools/wren/orchestrator/templates/parity-tests.md',
      instructions:
        'Copy the template to the output path. List each behaviour from the parity scope. The prepare-migration step of the build writes the behaviour catalogue and a characterisation test for each one.',
      placeholders: [
        '<parity method>',
        '<behaviours>',
        '<intended differences>',
      ],
    },
    {
      path: 'CLAUDE.md',
      template: 'CLAUDE.md',
      instructions:
        'Replace <routing config> with the path or service from the answers.',
      placeholders: ['<routing config>'],
    },
  ],
} as const satisfies InterviewScript;
