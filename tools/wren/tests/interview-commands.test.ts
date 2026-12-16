import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  changeInterview,
  finishInterview,
  recordAnswer,
} from '../orchestrator/interview-commands.ts';
import { ARCHITECTURE_DECISIONS } from '../orchestrator/interviews/architecture.ts';
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import type { InterviewId } from '../orchestrator/vocabulary.ts';
import { answeredRecord } from './answers.ts';
import { createFakes, type Fakes, PRIMARY } from './fake-store.ts';

const writeOutputs = (
  fakes: Fakes,
  id: InterviewId,
  text = 'Written.',
): void => {
  for (const output of INTERVIEWS[id].outputs)
    fakes.files.set(`/work/app/${output.path}`, text);
};

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const completableArchitecture = (): Fakes => {
  const fakes = createFakes('greenfield');
  fakes.store.writeInterview(
    answeredRecord('architecture', 'greenfield', 'in-progress', {
      'state-mode': 'crud',
    }),
  );
  writeOutputs(fakes, 'architecture');
  return fakes;
};

describe('an interview command', () => {
  test('starts an interview with a brief that asks its first question', () => {
    const fakes = createFakes('greenfield');
    const result = changeInterview(fakes, 'start', 'ticketing');

    expect(result.exitCode).toBe(0);
    expect(result.text).toBe(
      'The ticketing interview is in progress. Claude asks its questions next.',
    );
    expect(result.brief).toContain(
      'Next question (ticketing/tracker): Where does the team track work?',
    );
    expect(result.brief).toContain('mcp__wren__interview_answer');
  });

  test('resumes a paused interview at its next unanswered question', () => {
    const fakes = createFakes('greenfield');
    changeInterview(fakes, 'start', 'ticketing');
    recordAnswer(fakes, 'ticketing', 'tracker', 'jira');
    changeInterview(fakes, 'pause', 'ticketing');

    const resumed = changeInterview(fakes, 'resume', 'ticketing');

    expect(resumed.brief).toContain('- tracker: jira');
    expect(resumed.brief).toContain('Next question (ticketing/jira-site)');
  });

  test('briefs an interview with the choices of the other complete interviews', () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(
      answeredRecord('architecture', 'greenfield', 'complete', {
        'state-mode': 'crud',
      }),
    );

    expect(changeInterview(fakes, 'start', 'domain').brief).toContain(
      '- architecture/state-mode: crud',
    );
  });

  test('refuses an answer outside the choices and names the next question after a valid one', () => {
    const fakes = createFakes('greenfield');
    changeInterview(fakes, 'start', 'architecture');

    expect(
      recordAnswer(fakes, 'architecture', 'state-mode', 'nosql').exitCode,
    ).toBe(1);
    expect(
      recordAnswer(fakes, 'architecture', 'state-mode', 'event-sourcing').text,
    ).toContain('Next question (architecture/synchronous-operations)');
  });

  test('refuses an interview the project does not need', () => {
    const fakes = createFakes('greenfield');

    expect(changeInterview(fakes, 'start', 'migration')).toEqual({
      exitCode: 1,
      text: 'A greenfield project has no migration interview.',
    });
  });

  test('asks for the outputs once the last question has an answer', () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));

    expect(changeInterview(fakes, 'resume', 'sdlc').brief).toContain(
      'Write its outputs:\n- CONTRIBUTING.md',
    );
  });
});

describe('completing an interview', () => {
  test('refuses while an output holds a placeholder', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));
    fakes.files.set(
      '/work/app/CONTRIBUTING.md',
      '## Branches\n\n<branching>\n',
    );

    const result = await finishInterview(fakes, 'sdlc', '/work');

    expect(result).toEqual({
      exitCode: 1,
      text: 'The interview is not complete:\nCONTRIBUTING.md still holds <branching>.',
    });
    expect(fakes.store.readInterview('sdlc').status).toBe('in-progress');
  });

  test('refuses while an output is missing', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));

    const result = await finishInterview(fakes, 'sdlc', '/work');

    expect(result).toEqual({
      exitCode: 1,
      text: 'The interview is not complete:\nCONTRIBUTING.md does not exist in /work/app.',
    });
    expect(fakes.store.readInterview('sdlc').status).toBe('in-progress');
  });

  test('records the outputs and names the interviews a starting step waits for', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));
    writeOutputs(fakes, 'sdlc');

    const result = await finishInterview(fakes, 'sdlc', '/work');

    expect(result.exitCode).toBe(0);
    expect(result.text).toContain(
      'No build step can start yet. The core step waits for domain, architecture.',
    );
    expect(fakes.store.readInterview('sdlc').status).toBe('complete');
    expect(
      fakes.store.readOutputs('sdlc').map((output) => output.path),
    ).toEqual(['CONTRIBUTING.md']);
  });

  test('reports that core is ready once domain and architecture complete', async () => {
    const fakes = completableArchitecture();
    fakes.store.writeInterview(
      answeredRecord('domain', 'greenfield', 'complete'),
    );

    const result = await finishInterview(fakes, 'architecture', '/work');

    expect(result.exitCode).toBe(0);
    expect(result.text).toContain(
      'Ready to start: core. Run /build start once the outputs are on origin/main. Still to complete: ticketing, sdlc.',
    );
  });

  test('points at /build when an interview completes after the build has started', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.startBuild(['core', 'shell', 'infra', 'pipelines']);
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));
    writeOutputs(fakes, 'sdlc');

    const result = await finishInterview(fakes, 'sdlc', '/work');

    expect(result.exitCode).toBe(0);
    expect(result.text).toContain(
      'Run /build once the outputs are on origin/main to continue the build.',
    );
  });

  test('refuses to complete from the primary checkout and changes nothing there', async () => {
    const fakes = completableArchitecture();
    for (const output of INTERVIEWS.architecture.outputs)
      fakes.files.set(`${PRIMARY}/app/${output.path}`, 'Written.');

    const result = await finishInterview(fakes, 'architecture', PRIMARY);

    expect(result.text).toBe(
      '/primary is the primary checkout. Complete the architecture interview from the worktree that holds its outputs: call EnterWorktree, write them there, then complete it again.',
    );
    expect(fakes.appliedModes).toEqual([]);
    expect(fakes.store.readInterview('architecture').status).toBe(
      'in-progress',
    );
  });

  test('records the version on origin/main that each output replaces', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));
    writeOutputs(fakes, 'sdlc');
    fakes.main.set('CONTRIBUTING.md', 'Before.');

    await finishInterview(fakes, 'sdlc', '/work');

    expect(fakes.store.readOutputs('sdlc')).toEqual([
      {
        path: 'CONTRIBUTING.md',
        sha256: sha256('Written.'),
        baseSha256: sha256('Before.'),
      },
    ]);
  });

  test('refuses a redo that switches the state mode once the other mode is gone', async () => {
    const fakes = completableArchitecture();
    await finishInterview(fakes, 'architecture', '/work');
    changeInterview(fakes, 'redo', 'architecture');
    fakes.store.writeInterview({
      ...answeredRecord('architecture', 'greenfield', 'in-progress', {
        'state-mode': 'event-sourcing',
      }),
      attempt: 2,
    });
    const applyStateMode: Fakes['applyStateMode'] = async () => ({
      changed: [],
      removed: [],
    });

    const result = await finishInterview(
      { ...fakes, applyStateMode },
      'architecture',
      '/work',
    );

    expect(result.text).toContain(
      'The crud state mode already applied to /work/app and removed the event-sourcing code',
    );
    expect(fakes.store.readInterview('architecture').status).toBe(
      'in-progress',
    );
  });

  test('applies no state mode while the architecture output still holds its placeholder', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('architecture', 'greenfield'));
    writeOutputs(fakes, 'architecture', ARCHITECTURE_DECISIONS);

    expect(
      (await finishInterview(fakes, 'architecture', '/work')).exitCode,
    ).toBe(1);
    expect(fakes.appliedModes).toEqual([]);
  });

  test('applies the chosen state mode to the checkout when the architecture interview completes', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(
      answeredRecord('architecture', 'greenfield', 'in-progress', {
        'state-mode': 'crud',
      }),
    );
    writeOutputs(fakes, 'architecture');

    const result = await finishInterview(fakes, 'architecture', '/work');

    expect(fakes.appliedModes).toEqual(['crud']);
    expect(result.text).toContain(
      'Applied the crud state mode to DOMAIN.md, packages/store/crud.ts (removed).',
    );
  });

  test('checks lint before and lint and types after it applies the state mode', async () => {
    const fakes = completableArchitecture();

    expect(
      (await finishInterview(fakes, 'architecture', '/work')).exitCode,
    ).toBe(0);
    expect(fakes.checks).toEqual(['lint before', 'lint after', 'types after']);
  });

  test('applies no state mode while lint fails, so a moved marker cannot delete the wrong code', async () => {
    const fakes = completableArchitecture();
    fakes.failingChecks.add('lint before');

    const result = await finishInterview(fakes, 'architecture', '/work');

    expect(result.exitCode).toBe(1);
    expect(result.text).toContain('Applied no state mode: `bun lint` fails');
    expect(result.text).toContain('lint before failed');
    expect(fakes.appliedModes).toEqual([]);
    expect(fakes.store.readInterview('architecture').status).toBe(
      'in-progress',
    );
  });

  test('keeps the interview in progress when the applied state mode leaves code that fails the type check', async () => {
    const fakes = completableArchitecture();
    fakes.failingChecks.add('types after');

    const result = await finishInterview(fakes, 'architecture', '/work');

    expect(result.exitCode).toBe(1);
    expect(result.text).toContain(
      'Applied the crud state mode, but `bun types` now fails',
    );
    expect(fakes.store.readInterview('architecture').status).toBe(
      'in-progress',
    );
    expect(fakes.store.readOutputs('architecture')).toEqual([]);
  });

  test('runs no check for an interview that applies no state mode', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));
    writeOutputs(fakes, 'sdlc');

    expect((await finishInterview(fakes, 'sdlc', '/work')).exitCode).toBe(0);
    expect(fakes.checks).toEqual([]);
  });

  test('redo restarts a complete interview so its outputs are written again', () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(
      answeredRecord('sdlc', 'greenfield', 'complete'),
    );

    const result = changeInterview(fakes, 'redo', 'sdlc');

    expect(result.brief).toContain('attempt 2');
    expect(fakes.store.readInterview('sdlc')).toMatchObject({
      status: 'in-progress',
      attempt: 2,
      answers: {},
    });
  });
});
