const test = require('node:test');
const assert = require('node:assert/strict');
const { renderTemplate } = require('../../src/utils/template');

test('renders nested placeholders and keeps value types', () => {
  const { output, missing } = renderTemplate(
    { title: 'Hi {{name}}', meta: { count: '{{count}}' } },
    { name: 'An', count: 5 }
  );
  assert.deepEqual(output, { title: 'Hi An', meta: { count: 5 } });
  assert.deepEqual(missing, []);
});

test('reports missing placeholders', () => {
  const { missing } = renderTemplate({ a: '{{x.y}}', b: '{{z}}' }, { x: {} });
  assert.deepEqual(missing.sort(), ['x.y', 'z']);
});
