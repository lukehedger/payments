import { describe, expect, test } from 'bun:test';
import {
  changeInterview,
  finishInterview,
  recordAnswer,
} from '../orchestrator/interview-commands.ts';
import { ARCHITECTURE_DECISIONS } from '../orchestrator/interviews/architecture.ts';
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import type { InterviewId } from '../orchestrator/vocabulary.ts';
import { answeredRecord } from './answers.ts';
import { createFakes, type Fakes } from './fake-store.ts';

const writeOutputs = (
  fakes: Fakes,
  id: InterviewId,
  text = 'Written.',
): void => {
  for (const output of INTERVIEWS[id].outputs)
    fakes.files.set(`/work/app/${output.path}`, text);
};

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
    expect(result.text).toContain(
      'Next question (ticketing/tracker): Where does the team track work?',
    );
    expect(result.text).toContain('mcp__wren__interview_answer');
  });

  test('resumes a paused interview at its next unanswered question', () => {
    const fakes = createFakes('greenfield');
    changeInterview(fakes, 'start', 'ticketing');
    recordAnswer(fakes, 'ticketing', 'tracker', 'jira');
    changeInterview(fakes, 'pause', 'ticketing');

    const resumed = changeInterview(fakes, 'resume', 'ticketing');

    expect(resumed.text).toContain('- tracker: jira');
    expect(resumed.text).toContain('Next question (ticketing/jira-site)');
  });

  test('briefs an interview with the choices of the other complete interviews', () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(
      answeredRecord('architecture', 'greenfield', 'complete', {
        'state-mode': 'crud',
      }),
    );

    expect(changeInterview(fakes, 'start', 'domain').text).toContain(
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

  test('asks for the outputs once the last question has an answer', () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));

    expect(changeInterview(fakes, 'resume', 'sdlc').text).toContain(
      'Write its outputs:\n- CONTRIBUTING.md',
    );
  });
});

describe('completing an interview', () => {
  test('refuses while an output is missing or holds a placeholder', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));
    fakes.files.set(
      '/work/app/CONTRIBUTING.md',
      '## Branches\n\n<branching>\n',
    );

    const result = await finishInterview(fakes, 'sdlc', '/work');

    expect(result).toEqual({
      exitCode: 1,
      text: 'The interview is not complete:\nCONTRIBUTING.md still holds <branching>.\nAGENTS.md does not exist in /work/app.',
    });
    expect(fakes.store.readInterview('sdlc').status).toBe('in-progress');
  });

  test('records the outputs and names the interviews still to complete', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(answeredRecord('sdlc', 'greenfield'));
    writeOutputs(fakes, 'sdlc');

    const result = await finishInterview(fakes, 'sdlc', '/work');

    expect(result.exitCode).toBe(0);
    expect(result.text).toContain(
      'Still to complete: domain, architecture, ticketing.',
    );
    expect(fakes.store.readInterview('sdlc').status).toBe('complete');
    expect(
      fakes.store.readOutputs('sdlc').map((output) => output.path),
    ).toEqual(['AGENTS.md', 'CONTRIBUTING.md']);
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

    expect(result.text).toContain('attempt 2');
    expect(fakes.store.readInterview('sdlc')).toMatchObject({
      status: 'in-progress',
      attempt: 2,
      answers: {},
    });
  });
});
