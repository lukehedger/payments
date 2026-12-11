import type { InterviewScript } from '../script.ts';

export const sdlcInterview = {
  id: 'sdlc',
  version: 1,
  title: 'Delivery',
  purpose:
    'Agree how a change travels from a branch to production, and what agents may do on the way. The pipelines step of the build reads the answers from CONTRIBUTING.md.',
  requiredFor: ['greenfield', 'migration'],
  sections: [
    {
      title: 'Change',
      questions: [
        {
          id: 'branching',
          prompt: 'How are branches named, and how long do they live?',
        },
        {
          id: 'reviews',
          prompt: 'Who must review a pull request, and what blocks a merge?',
        },
        {
          id: 'merging',
          prompt: 'How does a pull request merge?',
          guidance:
            'Such as a squash merge with auto-merge once the checks pass.',
        },
      ],
    },
    {
      title: 'Pipeline',
      questions: [
        {
          id: 'checks',
          prompt: 'Which checks run on every pull request beyond bun verify?',
          guidance: 'Such as bun mutation on a change to core/.',
        },
        {
          id: 'environments',
          prompt:
            'Which environments does a change pass through on its way to production?',
        },
        {
          id: 'approvals',
          prompt: 'Which deployments wait for a person to approve them?',
        },
        {
          id: 'dependency-updates',
          prompt: 'How do dependency updates arrive, and how often?',
          guidance:
            'Such as Dependabot or Renovate. Every version lives in the catalog in package.json.',
        },
      ],
    },
    {
      title: 'Agents',
      questions: [
        {
          id: 'agent-autonomy',
          prompt:
            'What may an agent do without asking, and what must it hand to a person?',
          guidance:
            'Such as open a pull request with auto-merge, but never approve a deployment.',
        },
        {
          id: 'migration-scope',
          prompt:
            'While the migration runs, which work belongs in the new implementation and which in the previous one?',
          guidance:
            'Such as "only work on the previous implementation for a production incident".',
          when: { projectKind: 'migration' },
        },
      ],
    },
  ],
  outputs: [
    {
      path: 'CONTRIBUTING.md',
      template: 'tools/wren/orchestrator/templates/contributing.md',
      instructions:
        'Copy the template to the output path and fill each placeholder from the answers.',
      placeholders: [
        '<branching>',
        '<reviews>',
        '<merging>',
        '<checks>',
        '<environments>',
        '<approvals>',
        '<dependency updates>',
      ],
    },
    {
      path: 'AGENTS.md',
      template: 'tools/wren/orchestrator/templates/agents.md',
      instructions:
        'Copy the template to the output path and fill each placeholder from the answers. Point at CLAUDE.md, ARCHITECTURE.md and DOMAIN.md for every other rule. Never copy them.',
      placeholders: ['<agent autonomy>', '<migration scope>'],
    },
  ],
} as const satisfies InterviewScript;
