import type { InterviewScript } from '../script.ts';

export const domainInterview = {
  id: 'domain',
  version: 1,
  title: 'Domain',
  purpose:
    'Agree the ubiquitous language, the data model, the lifecycle and the invariants of the domain. For a migration, draft each answer from the existing code outside the app directory and ask the user to confirm it.',
  requiredFor: ['greenfield', 'migration'],
  sections: [
    {
      title: 'Boundary',
      questions: [
        {
          id: 'domain-name',
          prompt: 'What is the domain called?',
          guidance: 'A short noun phrase, such as "Payments" or "Ledger".',
        },
        {
          id: 'boundary',
          prompt:
            'What does the domain own, and what does it leave to other systems?',
          guidance:
            'Name the central boundary that every other decision follows from.',
        },
        {
          id: 'core-entity',
          prompt: 'What is the core entity of the domain?',
          guidance:
            'One noun in lower case, such as "account" or "order". It replaces <entity> in DOMAIN.md.',
        },
      ],
    },
    {
      title: 'Ubiquitous language',
      questions: [
        {
          id: 'terms',
          prompt:
            'Which terms does the domain use, and what does each one mean?',
          guidance:
            'Propose terms from the earlier answers. Ask the user to confirm each one. One term per concept.',
        },
      ],
    },
    {
      title: 'Data model',
      questions: [
        {
          id: 'state',
          prompt: 'Which fields make up the state of the entity?',
          guidance:
            'Mark the fields that hold quantities that matter, such as money, balances or counts.',
        },
        {
          id: 'immutable-context',
          prompt:
            'Which facts are fixed when the entity is created and never change?',
        },
        {
          id: 'idempotency',
          prompt:
            'Which key identifies a repeated command, and what happens when it arrives again?',
        },
        {
          id: 'access-patterns',
          prompt: 'How is the entity read, apart from by its identifier?',
          guidance:
            'Each secondary access pattern needs an index behind the store interface.',
        },
      ],
    },
    {
      title: 'Lifecycle',
      questions: [
        {
          id: 'operations',
          prompt: 'Which operations change the entity?',
          guidance:
            'Imperative names in snake_case, such as open_account. Each becomes a command or a transition.',
        },
        {
          id: 'statuses',
          prompt:
            'Which statuses does the entity pass through, and which are terminal?',
        },
      ],
    },
    {
      title: 'Invariants',
      questions: [
        {
          id: 'invariants',
          prompt: 'Which rules must always hold?',
          guidance:
            'Name each invariant in kebab-case, such as balance-never-negative, with one sentence of meaning. For a migration, name the file in the existing code that enforces it.',
        },
        {
          id: 'cross-entity-invariants',
          prompt:
            'Does any invariant span more than one entity? How does it hold?',
          guidance:
            'Inside one entity, in one transaction or eventually, as ARCHITECTURE.md defines them. "None" is a valid answer.',
        },
      ],
    },
    {
      title: 'The outside',
      questions: [
        {
          id: 'external-systems',
          prompt:
            'Which external systems does the domain read from before a decision or call after one?',
        },
        {
          id: 'contracts',
          prompt:
            'Which shapes do other systems depend on, such as API schemas, published events or shared identifiers?',
        },
      ],
    },
  ],
  outputs: [
    {
      path: 'DOMAIN.md',
      template: 'DOMAIN.md',
      instructions:
        'Write each section from the answers and delete each guidance comment once its section is written. Every name in the command, event, transition, status and invariant tables becomes a name in core/vocabulary.ts, so use the exact names the user confirmed. While the architecture interview has not chosen the state mode, keep the event-sourcing and crud blocks with their markers.',
      placeholders: [
        '<Domain>',
        '<Entity>',
        '<entity>',
        '<ENTITY>',
        '<Term>',
        '<path to core model>',
      ],
    },
  ],
} as const satisfies InterviewScript;
