import { defineRule } from '@oxlint/plugins';

// The shell parses every value before the core sees it, so a core type never needs to admit unchecked data.
export const checkedCore = defineRule({
  meta: { type: 'problem' },
  create: (context) => ({
    TSUnknownKeyword: (node) => {
      context.report({
        node,
        message:
          'The core never sees unchecked data, so it cannot accept unknown. Parse the value at the boundary and give the core its type.',
      });
    },
  }),
});
