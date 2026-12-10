// Fills {{placeholders}} in a JSON template with values from data.
// A string that is exactly one placeholder keeps the original value type (number, boolean, ...).
const INLINE = /\{\{\s*([\w.]+)\s*\}\}/g;
const WHOLE = /^\{\{\s*([\w.]+)\s*\}\}$/;

function getByPath(obj, dotted) {
  return dotted.split('.').reduce(
    (o, key) => (o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined),
    obj
  );
}

function renderTemplate(template, data) {
  const missing = new Set();

  const walk = (node) => {
    if (typeof node === 'string') {
      const whole = node.match(WHOLE);
      if (whole) {
        const value = getByPath(data, whole[1]);
        if (value === undefined) {
          missing.add(whole[1]);
          return node;
        }
        return value;
      }
      return node.replace(INLINE, (_, key) => {
        const value = getByPath(data, key);
        if (value === undefined) {
          missing.add(key);
          return '';
        }
        return String(value);
      });
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node !== null && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    }
    return node;
  };

  const output = walk(template);
  return { output, missing: [...missing] };
}

module.exports = { renderTemplate };
