import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import { INTERVIEW_IDS } from '../orchestrator/vocabulary.ts';

describe.each(INTERVIEW_IDS)('the %s script', (id) => {
  const script = INTERVIEWS[id];
  const questions = script.sections.flatMap((section) => section.questions);

  test('is registered under its own id', () => {
    expect(script.id).toBe(id);
  });

  test('gives each question its own id', () => {
    expect(new Set(questions.map((question) => question.id)).size).toBe(
      questions.length,
    );
  });

  test('gates each question on an earlier choice question and one of its choices', () => {
    for (const [index, question] of questions.entries()) {
      const gate = question.when;
      if (gate === undefined || 'projectKind' in gate) continue;
      const gating = questions
        .slice(0, index)
        .find((candidate) => candidate.id === gate.question);
      expect(gating?.choices).toBeDefined();
      for (const value of gate.isOneOf)
        expect(gating?.choices).toContain(value);
    }
  });

  test('recommends one of its choices', () => {
    for (const question of questions) {
      if (question.recommended !== undefined)
        expect(question.choices).toContain(question.recommended);
    }
  });

  test('checks each output for a placeholder', () => {
    for (const output of script.outputs)
      expect(output.placeholders.length).toBeGreaterThan(0);
  });

  test('starts each output from a template the project holds', () => {
    for (const output of script.outputs) {
      expect(
        existsSync(join(import.meta.dirname, '../../..', output.template)),
      ).toBe(true);
    }
  });
});
