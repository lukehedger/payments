import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join } from 'node:path';
import { defineRule, type ESTree } from '@oxlint/plugins';
import { z } from 'zod';

const dependencyMapSchema = z.record(z.string(), z.string()).optional();
const manifestSchema = z.object({
  dependencies: dependencyMapSchema,
  devDependencies: dependencyMapSchema,
  optionalDependencies: dependencyMapSchema,
  peerDependencies: dependencyMapSchema,
});

const readDeclared = (manifest: string): ReadonlySet<string> => {
  const parsed = manifestSchema.parse(
    JSON.parse(readFileSync(manifest, 'utf8')),
  );
  return new Set(
    [
      parsed.dependencies,
      parsed.devDependencies,
      parsed.optionalDependencies,
      parsed.peerDependencies,
    ].flatMap((dependencies) => Object.keys(dependencies ?? {})),
  );
};

// Linting reads the same manifests for every file, so each directory resolves once per run.
const declaredByDirectory = new Map<string, ReadonlySet<string> | undefined>();

const declaredFor = (directory: string): ReadonlySet<string> | undefined => {
  if (declaredByDirectory.has(directory))
    return declaredByDirectory.get(directory);
  const manifest = join(directory, 'package.json');
  const parent = dirname(directory);
  const declared = existsSync(manifest)
    ? readDeclared(manifest)
    : parent === directory
      ? undefined
      : declaredFor(parent);
  declaredByDirectory.set(directory, declared);
  return declared;
};

const isPackage = (specifier: string): boolean =>
  !specifier.startsWith('.') &&
  !specifier.startsWith('/') &&
  !isBuiltin(specifier) &&
  specifier !== 'bun' &&
  !specifier.startsWith('bun:');

const packageName = (specifier: string): string => {
  const [first = '', second = ''] = specifier.split('/');
  return first.startsWith('@') ? `${first}/${second}` : first;
};

const typesPackage = (name: string): string =>
  `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`;

type ModuleReference = {
  readonly node: ESTree.Node;
  readonly source: string;
  readonly typeOnly: boolean;
};

const isTypeOnlyImport = (node: ESTree.ImportDeclaration): boolean =>
  node.importKind === 'type' ||
  (node.specifiers.length > 0 &&
    node.specifiers.every(
      (specifier) =>
        specifier.type === 'ImportSpecifier' && specifier.importKind === 'type',
    ));

export const noUndeclaredDependencies = defineRule({
  meta: { type: 'problem' },
  create: (context) => {
    const check = ({ node, source, typeOnly }: ModuleReference): void => {
      if (!isPackage(source)) return;
      const declared = declaredFor(dirname(context.physicalFilename));
      if (declared === undefined) return;
      const name = packageName(source);
      if (declared.has(name)) return;
      if (typeOnly && declared.has(typesPackage(name))) return;
      context.report({
        node,
        message: `Declare ${name} in the nearest package.json before you import it. Use catalog: for a third-party package and workspace:* for a workspace package.`,
      });
    };

    return {
      ImportDeclaration: (node) =>
        check({
          node,
          source: node.source.value,
          typeOnly: isTypeOnlyImport(node),
        }),
      ExportNamedDeclaration: (node) => {
        if (node.source === null) return;
        check({
          node,
          source: node.source.value,
          typeOnly: node.exportKind === 'type',
        });
      },
      ExportAllDeclaration: (node) =>
        check({
          node,
          source: node.source.value,
          typeOnly: node.exportKind === 'type',
        }),
    };
  },
});
