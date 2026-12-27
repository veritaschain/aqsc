// 依存なしの小さな JSON Schema 検証器。
// declaration.schema.json が使う語だけを実装する。未対応の語が schema にあれば例外にして、
// 「書いたつもりの制約が黙って無視される」ことを防ぐ。
const SUPPORTED = new Set([
  '$schema', '$id', 'title', 'description', 'type', 'required', 'properties',
  'additionalProperties', 'enum', 'const', 'pattern', 'minLength', 'maxLength',
  'items', 'minItems', 'maxItems'
]);

const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' && Number.isInteger(v) ? 'integer' : typeof v);

export function assertSupported(schema, at = '#') {
  if (schema === true || schema === false) return;
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED.has(key)) throw new Error(`schema ${at}: 未対応のキーワード "${key}"`);
  }
  for (const [name, sub] of Object.entries(schema.properties || {})) assertSupported(sub, `${at}/properties/${name}`);
  if (schema.items) assertSupported(schema.items, `${at}/items`);
  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
    assertSupported(schema.additionalProperties, `${at}/additionalProperties`);
  }
}

export function validate(schema, value, at = '') {
  const errors = [];
  walk(schema, value, at, errors);
  return errors;
}

function walk(schema, value, at, errors) {
  const where = at || '(全体)';
  if ('const' in schema && value !== schema.const) {
    errors.push(`${where}: ${JSON.stringify(schema.const)} でなければなりません`);
    return;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${where}: ${schema.enum.map(v => JSON.stringify(v)).join(' / ')} のいずれかでなければなりません`);
    return;
  }
  if (schema.type) {
    const actual = typeOf(value);
    const ok = schema.type === actual || (schema.type === 'number' && actual === 'integer');
    if (!ok) {
      errors.push(`${where}: 型が ${schema.type} ではありません（${actual}）`);
      return;
    }
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    if (schema.minLength != null && length < schema.minLength) errors.push(`${where}: ${schema.minLength}文字以上が必要です`);
    if (schema.maxLength != null && length > schema.maxLength) errors.push(`${where}: ${schema.maxLength}文字以内にしてください`);
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${where}: 書式が合いません（${schema.pattern}）`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${where}: ${schema.minItems}件以上が必要です`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${where}: ${schema.maxItems}件以内にしてください`);
    if (schema.items) value.forEach((item, i) => walk(schema.items, item, `${at}[${i}]`, errors));
  }
  if (typeOf(value) === 'object') {
    for (const name of schema.required || []) {
      if (!Object.hasOwn(value, name)) errors.push(`${at ? at + '.' : ''}${name}: 必須です`);
    }
    for (const [name, child] of Object.entries(value)) {
      const sub = schema.properties && Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined;
      const path = `${at ? at + '.' : ''}${name}`;
      if (sub) walk(sub, child, path, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}: 定義されていない項目です`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') walk(schema.additionalProperties, child, path, errors);
    }
  }
}
