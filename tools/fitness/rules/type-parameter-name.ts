import { defineRule } from '@oxlint/plugins';

// Two letters at least, and a lower-case second letter, so neither T nor TEvent passes.
const ROLE_NAME = /^[A-Z][a-z][A-Za-z0-9]*$/u;

export const typeParameterName = defineRule({
  meta: { type: 'suggestion' },
  create: (context) => ({
    TSTypeParameter: (node) => {
      const { name } = node.name;
      if (ROLE_NAME.test(name)) return;
      context.report({
        node: node.name,
        message: `Name the type parameter ${name} for the role it plays, such as Event or BodySchema. A single letter or a T prefix says nothing about what the signature accepts.`,
      });
    },
  }),
});
