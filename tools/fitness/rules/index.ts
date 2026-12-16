import { definePlugin } from '@oxlint/plugins';
import { checkedCore } from './checked-core.ts';
import { conditionalMarker } from './conditional-marker.ts';
import { deterministicCore } from './deterministic-core.ts';
import { noUndeclaredDependencies } from './no-undeclared-dependencies.ts';
import { typeParameterName } from './type-parameter-name.ts';

// oxlint loads a plugin from the default export of its module.
export default definePlugin({
  meta: { name: 'fitness' },
  rules: {
    'checked-core': checkedCore,
    'conditional-marker': conditionalMarker,
    'deterministic-core': deterministicCore,
    'no-undeclared-dependencies': noUndeclaredDependencies,
    'type-parameter-name': typeParameterName,
  },
});
