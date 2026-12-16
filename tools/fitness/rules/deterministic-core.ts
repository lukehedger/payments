import { defineRule, type ESTree } from '@oxlint/plugins';

const RANDOM =
  'The core is deterministic, so it cannot call Math.random. Generate the value in the shell and pass it in with the command.';
const COMPUTED =
  'Read Math by a named property, such as Math.max. A computed key can reach Math.random.';
const ALIAS =
  'Call Math functions directly, such as Math.max(a, b). An alias of Math can reach Math.random.';

const isMath = (node: ESTree.Node): boolean =>
  node.type === 'Identifier' && node.name === 'Math';

// A property name or object key spelled Math is not the global.
const namesSomethingElse = (node: ESTree.Node): boolean => {
  const parent = node.parent;
  if (parent?.type === 'MemberExpression') {
    return (
      parent.object === node || (!parent.computed && parent.property === node)
    );
  }
  return (
    parent?.type === 'Property' &&
    parent.key === node &&
    !parent.computed &&
    !parent.shorthand
  );
};

// The core is a pure function of state and command, so it may use Math only through a named deterministic function.
export const deterministicCore = defineRule({
  meta: { type: 'problem' },
  create: (context) => ({
    MemberExpression: (node) => {
      if (!isMath(node.object)) return;
      if (node.computed) {
        context.report({ node, message: COMPUTED });
        return;
      }
      if (
        node.property.type === 'Identifier' &&
        node.property.name === 'random'
      ) {
        context.report({ node, message: RANDOM });
      }
    },
    Identifier: (node) => {
      if (!isMath(node) || namesSomethingElse(node)) return;
      context.report({ node, message: ALIAS });
    },
  }),
});
