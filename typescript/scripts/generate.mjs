#!/usr/bin/env node
// Writes src/generated/scripts.ts from ../openapi.json (the pinned copy of
// https://datafor.dev/openapi.json): one params interface per script, the
// ScriptName union and ScriptParams map, the SCRIPTS table the CLI reads, and a
// typed method per script (client.googleSerp(), ...).
//
//   node scripts/generate.mjs            write the file
//   node scripts/generate.mjs --check    exit 1 if the file is out of date
//
// --spec <file> and --out <file> override the input and output paths.
// The output depends only on the spec, so the same spec always gives the same file.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { values: args } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
    spec: { type: 'string', default: resolve(root, '..', 'openapi.json') },
    out: { type: 'string', default: resolve(root, 'src', 'generated', 'scripts.ts') },
  },
});

/** Client members a generated method must not shadow. */
const RESERVED_METHODS = new Set([
  'run',
  'get',
  'post',
  'runs',
  'scripts',
  'baseURL',
  'timeout',
  'maxRetries',
  '_runScript',
  'constructor',
]);

/** Exported type names a generated interface must not take. */
const RESERVED_TYPES = new Set(['ScriptParams', 'RunParams']);

function fail(message) {
  console.error(`generate: ${message}`);
  process.exit(1);
}

// ---------------------------------------------------------------- read the spec

function loadSpec(specPath) {
  try {
    return JSON.parse(readFileSync(specPath, 'utf8'));
  } catch (error) {
    return fail(`cannot read ${specPath}: ${error.message}`);
  }
}

function readScripts(spec, specPath) {
  const oneOf = spec?.paths?.['/v1/run']?.post?.requestBody?.content?.['application/json']?.schema?.oneOf;
  if (!Array.isArray(oneOf) || oneOf.length === 0) {
    fail(`${specPath} has no paths['/v1/run'].post.requestBody.content['application/json'].schema.oneOf`);
  }

  const seen = new Map();
  return oneOf.map((entry, index) => {
    const name = entry.title ?? entry.properties?.script_name?.const;
    const constName = entry.properties?.script_name?.const;
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(name)) {
      fail(`oneOf[${index}] has no valid script name (title: ${JSON.stringify(entry.title)})`);
    }
    if (constName !== undefined && constName !== name) {
      fail(`oneOf[${index}]: title "${name}" differs from script_name const "${constName}"`);
    }

    const method = camelCase(name);
    const typeName = `${pascalCase(name)}Params`;
    if (RESERVED_METHODS.has(method) || method in Object.prototype) {
      fail(`script "${name}" would become client.${method}(), which the client already has`);
    }
    if (RESERVED_TYPES.has(typeName)) fail(`script "${name}" would generate the reserved type ${typeName}`);
    for (const key of new Set([name, method, typeName])) {
      if (seen.has(key)) fail(`scripts "${seen.get(key)}" and "${name}" both map to ${key}`);
      seen.set(key, name);
    }

    const description = String(entry.description ?? '').trim();
    const costAt = description.indexOf(' Cost: ');
    const params = entry.properties?.params ?? { type: 'object', properties: {} };
    return {
      name,
      method,
      typeName,
      description,
      summary: costAt === -1 ? description : description.slice(0, costAt).trim(),
      cost: costAt === -1 ? undefined : description.slice(costAt + ' Cost: '.length).trim(),
      properties: params.properties ?? {},
      required: new Set(params.required ?? []),
    };
  });
}

function words(name) {
  return name.split(/[_-]+/).filter(Boolean);
}

function camelCase(name) {
  return words(name)
    .map((word, i) => (i === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('');
}

function pascalCase(name) {
  return words(name)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('');
}

// ---------------------------------------------------------------- TypeScript helpers

function quote(value) {
  return `'${String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')}'`;
}

function literal(value) {
  return typeof value === 'string' ? quote(value) : JSON.stringify(value);
}

function propertyKey(name) {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name);
}

/** A TypeScript type for a JSON Schema. */
function tsType(schema) {
  if (!schema || typeof schema !== 'object') return 'unknown';
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum.map(literal).join(' | ');
  if ('const' in schema) return literal(schema.const);
  const variants = schema.oneOf ?? schema.anyOf;
  if (Array.isArray(variants) && variants.length > 0) return variants.map(tsType).join(' | ');
  if (Array.isArray(schema.type)) return schema.type.map((type) => tsType({ ...schema, type })).join(' | ');
  switch (schema.type) {
    case 'string':
      return 'string';
    case 'integer':
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array':
      return `Array<${tsType(schema.items)}>`;
    case 'object': {
      const properties = Object.entries(schema.properties ?? {});
      if (properties.length === 0) return 'Record<string, unknown>';
      const required = new Set(schema.required ?? []);
      const fields = properties.map(
        ([key, value]) => `${propertyKey(key)}${required.has(key) ? '' : '?'}: ${tsType(value)}`,
      );
      return `{ ${fields.join('; ')} }`;
    }
    default:
      return 'unknown';
  }
}

/** A doc comment, indented. Returns no lines for empty text. */
function docComment(lines, indent = '') {
  const body = lines
    .flatMap((line) => String(line).split('\n'))
    .map((line) => line.replace(/\*\//g, '*\\/').trimEnd());
  while (body.length > 0 && body[body.length - 1] === '') body.pop();
  if (body.length === 0) return [];
  if (body.length === 1 && body[0].length + indent.length <= 110) return [`${indent}/** ${body[0]} */`];
  return [`${indent}/**`, ...body.map((line) => (line ? `${indent} * ${line}` : `${indent} *`)), `${indent} */`];
}

function paramDoc(schema) {
  const lines = [];
  if (schema.description) lines.push(schema.description);
  const facts = [];
  if (schema.minimum !== undefined && schema.maximum !== undefined) {
    facts.push(`Range: ${schema.minimum} to ${schema.maximum}.`);
  } else if (schema.minimum !== undefined) {
    facts.push(`Minimum: ${schema.minimum}.`);
  } else if (schema.maximum !== undefined) {
    facts.push(`Maximum: ${schema.maximum}.`);
  }
  if (schema.format) facts.push(`Format: ${schema.format}.`);
  if (facts.length > 0) lines.push('', facts.join(' '));
  if (schema.default !== undefined) lines.push('', `@defaultValue ${literal(schema.default)}`);
  return lines;
}

const PARAM_TYPES = new Set(['string', 'integer', 'number', 'boolean', 'array', 'object']);

function specType(schema) {
  const type = Array.isArray(schema?.type) ? schema.type.find((t) => t !== 'null') : schema?.type;
  if (PARAM_TYPES.has(type)) return type;
  if (Array.isArray(schema?.enum) && schema.enum.every((v) => typeof v === 'string')) return 'string';
  return 'unknown';
}

/** Runtime facts about one param, for the CLI. */
function paramSpec(schema, required) {
  const spec = { type: specType(schema), required };
  if (schema.description) spec.description = schema.description;
  if (Array.isArray(schema.enum)) spec.enum = schema.enum;
  if (schema.default !== undefined) spec.default = schema.default;
  if (schema.minimum !== undefined) spec.minimum = schema.minimum;
  if (schema.maximum !== undefined) spec.maximum = schema.maximum;
  if (schema.format) spec.format = schema.format;
  if (spec.type === 'array') {
    spec.items = specType(schema.items);
    spec.list = 'array';
  } else if (spec.type === 'string' && /\bcomma\b[^.]*\bseparated\b/i.test(schema.description ?? '')) {
    spec.list = 'comma';
  }
  return spec;
}

/** A value as a TypeScript literal, objects on several lines. */
function tsValue(value, indent) {
  if (value === null || typeof value !== 'object') return literal(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.map((item) => tsValue(item, inner));
    const inline = `[${items.join(', ')}]`;
    if (inline.length + indent.length <= 100 && !inline.includes('\n')) return inline;
    return `[\n${items.map((item) => `${inner}${item},`).join('\n')}\n${indent}]`;
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(([k, v]) => `${inner}${propertyKey(k)}: ${tsValue(v, inner)},`).join('\n')}\n${indent}}`;
}

// ---------------------------------------------------------------- render

function render(scripts, specInfo) {
  const out = [];
  const emit = (...lines) => out.push(...lines);

  emit(
    '// Code generated by scripts/generate.mjs from openapi.json. DO NOT EDIT.',
    '//',
    '// Source: https://datafor.dev/openapi.json (pinned at openapi.json in the repository root).',
    `// Spec version: ${specInfo.version ?? 'unknown'}. Scripts: ${scripts.length}.`,
    '// Regenerate with `npm run generate`; `node scripts/generate.mjs --check` fails when this file is stale.',
    '',
    "import type { RunAccepted, RunOptions, RunResponse, RunResult, ScriptSpec } from '../types.js';",
    '',
  );

  for (const script of scripts) {
    emit(...docComment([`Parameters for the \`${script.name}\` script.`, '', script.summary]));
    emit(`export interface ${script.typeName} {`);
    for (const [key, schema] of Object.entries(script.properties)) {
      emit(...docComment(paramDoc(schema), '  '));
      emit(`  ${propertyKey(key)}${script.required.has(key) ? '' : '?'}: ${tsType(schema)};`);
    }
    emit('}', '');
  }

  emit(
    '/** Names of the scripts this version of the SDK has typed methods for. */',
    `export type ScriptName =\n${scripts.map((s) => `  | ${quote(s.name)}`).join('\n')};`,
    '',
    '/** Params type of each script, by name. */',
    'export interface ScriptParams {',
    ...scripts.map((s) => `  ${propertyKey(s.name)}: ${s.typeName};`),
    '}',
    '',
    '/** Every script name, in the order of the spec. */',
    `export const SCRIPT_NAMES: readonly ScriptName[] = ${tsValue(scripts.map((s) => s.name), '')};`,
    '',
    '/**',
    ' * Method name, description, cost and parameters of each script, used by the CLI.',
    ' * @internal',
    ' */',
    'export const SCRIPTS: { readonly [N in ScriptName]: ScriptSpec } = {',
  );
  for (const script of scripts) {
    const table = {
      method: script.method,
      summary: script.summary,
      cost: script.cost,
      params: Object.fromEntries(
        Object.entries(script.properties).map(([key, schema]) => [key, paramSpec(schema, script.required.has(key))]),
      ),
    };
    emit(`  ${propertyKey(script.name)}: ${tsValue(table, '  ')},`);
  }
  emit('};', '');

  emit(
    '/**',
    ' * One typed method per script. `Datafor` extends this class; each method is',
    ' * `client.run(name, params, options)` with the params type of that script.',
    ' */',
    'export abstract class ScriptMethods {',
    '  /** @internal */',
    '  protected abstract _runScript(',
    '    name: string,',
    '    params: object,',
    '    options?: RunOptions,',
    '  ): Promise<RunResult | RunAccepted>;',
  );
  for (const script of scripts) {
    emit(
      '',
      ...docComment(
        [
          script.summary,
          ...(script.cost ? ['', `Cost: ${script.cost}`] : []),
          '',
          `Runs the \`${script.name}\` script and resolves to the finished run; its data is in \`.result\`.`,
          `With \`{ async: true }\` it resolves to a \`correlation_id\` for \`client.runs.wait()\` instead.`,
        ],
        '  ',
      ),
      `  ${script.method}<O extends RunOptions = {}>(params: ${script.typeName}, options?: O): Promise<RunResponse<O>> {`,
      `    return this._runScript(${quote(script.name)}, params, options) as Promise<RunResponse<O>>;`,
      '  }',
    );
  }
  emit('}', '');

  return out.join('\n');
}

// ---------------------------------------------------------------- main

const specPath = resolve(args.spec);
const outPath = resolve(args.out);
const spec = loadSpec(specPath);
const source = render(readScripts(spec, specPath), spec.info ?? {});
const shown = relative(process.cwd(), outPath) || outPath;

if (args.check) {
  let current = null;
  try {
    current = readFileSync(outPath, 'utf8');
  } catch {
    // missing file: out of date
  }
  if (current !== source) {
    console.error(`generate: ${shown} is out of date with ${relative(process.cwd(), specPath) || specPath}.`);
    console.error('Run `node scripts/generate.mjs` and commit the result.');
    process.exit(1);
  }
  console.log(`generate: ${shown} is up to date.`);
} else {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, source);
  console.log(`generate: wrote ${shown}.`);
}
