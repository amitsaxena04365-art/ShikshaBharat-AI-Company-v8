import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDemoDraft,
  extractDemoHandoff
} from '../tools/demo-planner.js';

const mission = 'Build a To-Do app with task creation, editing, completion, deletion and filtering.';

function draft(name, previous = '') {
  return createDemoDraft(
    { id: 1, name },
    mission,
    previous
  );
}

test('Product Manager creates feature scope and acceptance criteria', () => {
  const output = draft('Product Manager');

  assert.match(output, /SUMMARY:/);
  assert.match(output, /DELIVERABLES:/);
  assert.match(output, /acceptance criteria/i);
  assert.match(output, /task/i);
});

test('UI Designer describes screens, components and UI states', () => {
  const output = draft('UI Designer');

  assert.match(output, /screen/i);
  assert.match(output, /component/i);
  assert.match(output, /loading|empty|error/i);
});

test('Frontend Developer describes components and validation', () => {
  const output = draft('Frontend Developer');

  assert.match(output, /component/i);
  assert.match(output, /state/i);
  assert.match(output, /validation/i);
});

test('Backend Developer proposes API contracts and error handling', () => {
  const output = draft('Backend Developer');

  assert.match(output, /API/i);
  assert.match(output, /GET|POST|PUT|PATCH|DELETE/);
  assert.match(output, /error/i);
});

test('Database Engineer proposes entities and relationships', () => {
  const output = draft('Database Engineer');

  assert.match(output, /task/i);
  assert.match(output, /field/i);
  assert.match(output, /relationship/i);
});

test('QA Engineer creates concrete test scenarios', () => {
  const output = draft('QA Engineer');

  assert.match(output, /test scenario/i);
  assert.match(output, /expected result/i);
  assert.match(output, /delete|complete|filter/i);
});

test('CEO Assistant prepares a summary and handoff', () => {
  const output = draft('CEO Assistant');

  assert.match(output, /SUMMARY:/);
  assert.match(output, /DECISIONS:/);
  assert.match(output, /DELIVERABLES:/);
});

test('previous employee handoff is included in the next draft', () => {
  const previous = 'Product decision: tasks must support a due date.';
  const output = draft('UI Designer', previous);

  assert.ok(output.includes(previous));
});

test('handoff extractor returns structured handoff content', () => {
  const output = [
    'SUMMARY: Build task management.',
    'DECISIONS: Support due dates.',
    'DELIVERABLES: Screen and component plan.',
    'RISKS: Date validation needs testing.'
  ].join('\n');

  const handoff = extractDemoHandoff(output);

  assert.match(handoff, /Build task management/);
  assert.match(handoff, /Support due dates/);
  assert.match(handoff, /Screen and component plan/);
});

test('unknown roles receive a safe generic draft', () => {
  const output = draft('Unknown Specialist');

  assert.match(output, /SUMMARY:/);
  assert.match(output, /DELIVERABLES:/);
  assert.match(output, /handoff/i);
});

test('demo draft clearly states that no real execution occurred', () => {
  const output = draft('Backend Developer');

  assert.match(output, /DEMO/i);
  assert.match(output, /no .*execution|not .*executed|no real .*action/i);
});
