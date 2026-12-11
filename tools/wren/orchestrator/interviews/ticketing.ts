import type { InterviewScript } from '../script.ts';

export const ticketingInterview = {
  id: 'ticketing',
  version: 1,
  title: 'Ticketing',
  purpose:
    'Agree where work is tracked and what every ticket holds, then write the tickets skill that agents use to read and write tickets.',
  requiredFor: ['greenfield', 'migration'],
  sections: [
    {
      title: 'Tracker',
      questions: [
        {
          id: 'tracker',
          prompt: 'Where does the team track work?',
          choices: ['github', 'jira'],
        },
        {
          id: 'github-repository',
          prompt: 'Which GitHub repository holds the issues?',
          guidance: 'As owner/name. The skill runs the GitHub CLI, gh.',
          when: { question: 'tracker', isOneOf: ['github'] },
        },
        {
          id: 'github-labels',
          prompt: 'Which labels and project board does a new issue get?',
          when: { question: 'tracker', isOneOf: ['github'] },
        },
        {
          id: 'jira-site',
          prompt: 'Which Jira site and project key hold the tickets?',
          guidance: 'Such as https://example.atlassian.net and PAY.',
          when: { question: 'tracker', isOneOf: ['jira'] },
        },
        {
          id: 'jira-cli',
          prompt: 'Which Jira CLI do agents run, and how does it authenticate?',
          guidance:
            'Such as the Atlassian CLI, acli, or jira-cli. Never record a token. Name the environment variable that holds it.',
          when: { question: 'tracker', isOneOf: ['jira'] },
        },
        {
          id: 'jira-issue-types',
          prompt: 'Which issue types and fields does a new ticket need?',
          when: { question: 'tracker', isOneOf: ['jira'] },
        },
      ],
    },
    {
      title: 'Ticket template',
      questions: [
        {
          id: 'ticket-sections',
          prompt: 'Which sections does every ticket hold?',
          guidance: 'Such as context, acceptance criteria and out of scope.',
        },
        {
          id: 'definition-of-done',
          prompt: 'When is a ticket done?',
        },
        {
          id: 'ticket-reference',
          prompt: 'How does a pull request or commit reference its ticket?',
          guidance:
            'Such as "Closes #123" in the description or the key at the start of the title.',
        },
      ],
    },
  ],
  outputs: [
    {
      path: '.claude/skills/tickets/SKILL.md',
      template: 'tools/wren/orchestrator/templates/tickets-skill.md',
      instructions:
        'Copy the template to the output path and fill each placeholder from the answers. Give the exact commands to create, read, update and close a ticket with the chosen CLI.',
      placeholders: [
        '<tracker>',
        '<create command>',
        '<read command>',
        '<update command>',
        '<close command>',
        '<ticket template>',
        '<ticket reference>',
        '<definition of done>',
      ],
    },
  ],
} as const satisfies InterviewScript;
