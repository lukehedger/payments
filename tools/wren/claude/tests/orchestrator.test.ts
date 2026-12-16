import { describe, expect, test } from 'claude-code/testing';
import { startSession, typed } from './fake-engine.ts';

describe('the orchestrator mod', () => {
  test('registers its commands, tools and the builder agent, and reconciles in one call', async ($, on) => {
    const { registered, calls } = await startSession($, on);

    expect(registered.commands).toEqual(['interview', 'build', 'arca']);
    expect(registered.tools).toEqual([
      'interview_answer',
      'interview_complete',
      'interview_pause',
      'build_report',
      'build_ticket',
      'build_run',
    ]);
    expect(registered.agents).toEqual(['builder worktree']);
    expect(calls).toEqual([{ action: 'build.reconcile', liveAgentIds: [] }]);
  });

  test('starts an interview by handing its brief to the model', async ($, on) => {
    const submitted: string[] = [];
    on('prompt.submit', (_$, e) => {
      submitted.push(e.text);
      return { text: e.text };
    });
    const { calls, clock } = await startSession($, on, {
      answers: {
        'interview.change': {
          text: 'The domain interview is in progress. Claude asks its questions next.',
          brief: 'Conduct the Domain interview.',
        },
      },
    });

    const result = await $.command.run(typed('interview', 'start domain'));
    await clock.advance(1);

    expect(result.text).toBe(
      'The domain interview is in progress. Claude asks its questions next.',
    );
    expect(submitted).toEqual(['Conduct the Domain interview.']);
    expect(calls.at(-1)).toEqual({
      action: 'interview.change',
      change: 'start',
      interview: 'domain',
    });
  });

  test('records an answer and refuses one the orchestrator refuses', async ($, on) => {
    await startSession($, on, {
      answers: {
        'interview.answer': {
          isOk: false,
          text: 'The answer to tracker must be one of github, jira.',
        },
      },
    });

    const result = await $.tool.call({
      tool: 'mcp__wren__interview_answer',
      interview: 'ticketing',
      question: 'tracker',
      answer: 'trello',
    });

    expect(result.deny).toBe(
      'The answer to tracker must be one of github, jira.',
    );
  });

  test('passes an answer that starts with a dash as it stands', async ($, on) => {
    const { calls } = await startSession($, on);

    await $.tool.call({
      tool: 'mcp__wren__interview_answer',
      interview: 'domain',
      question: 'terms',
      answer: '- **Account** - holds a balance',
    });

    expect(calls.at(-1)).toEqual({
      action: 'interview.answer',
      interview: 'domain',
      question: 'terms',
      answer: '- **Account** - holds a balance',
    });
  });

  test('shows the progress above the prompt', async ($, on) => {
    await startSession($, on);

    const ui = await $.ui.mount({
      plugin: 'wren',
      surface: 'terminal',
      component: 'AbovePrompt',
      props: {
        hasSurvey: false,
        isCollapsed: false,
        isWorking: false,
        maxRows: 4,
        bodyColumns: 120,
        scroll: { offset: 0, bodyRows: 4 },
        view: {},
      },
    });

    expect(
      (await ui.find({ type: 'Text', text: /arca interviews/u }))?.text,
    ).toBe(
      'arca interviews 1/4 · domain complete · architecture 2/9 · ticketing not started · sdlc not started · /arca',
    );
    await ui.unmount();
  });
});
