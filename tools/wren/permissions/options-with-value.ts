// The Claude Code mod imports this module, so it imports no Node or npm module.

// Options that take the next word as their value, so the parser skips that word.
export const GLOBAL_OPTIONS_WITH_VALUE = new Set([
  '--ca-bundle',
  '--cli-binary-format',
  '--cli-connect-timeout',
  '--cli-read-timeout',
  '--color',
  '--endpoint-url',
  '--output',
  '--profile',
  '--query',
  '--region',
]);

export const WRAPPER_OPTIONS_WITH_VALUE: Readonly<
  Record<string, ReadonlySet<string>>
> = {
  env: new Set(['--chdir', '--split-string', '--unset', '-C', '-S', '-u']),
  sudo: new Set([
    '--chdir',
    '--close-from',
    '--group',
    '--host',
    '--prompt',
    '--role',
    '--type',
    '--user',
    '-C',
    '-D',
    '-g',
    '-h',
    '-p',
    '-r',
    '-t',
    '-u',
  ]),
  timeout: new Set(['--kill-after', '--signal', '-k', '-s']),
  xargs: new Set([
    '--arg-file',
    '--delimiter',
    '--eof',
    '--exit',
    '--max-args',
    '--max-chars',
    '--max-lines',
    '--max-procs',
    '--process-slot-var',
    '--replace',
    '-E',
    '-I',
    '-L',
    '-P',
    '-a',
    '-d',
    '-l',
    '-n',
    '-s',
  ]),
};
