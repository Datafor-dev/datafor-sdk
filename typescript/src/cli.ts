#!/usr/bin/env node
// The `datafor` command: list scripts, run one, check a run. No dependencies.
// Exit codes: 0 ok, 1 API or network error, 2 usage error.

import { Datafor } from './client.js';
import {
  APIError,
  AuthenticationError,
  DataforError,
  InsufficientCreditsError,
  RunFailedError,
} from './errors.js';
import { SCRIPTS, SCRIPT_NAMES } from './generated/scripts.js';
import { readEnv } from './internal/utils.js';
import type { ParamSpec, RunStatus, ScriptDefinition, ScriptSpec } from './types.js';
import { VERSION } from './version.js';

class UsageError extends Error {}

interface Globals {
  apiKey?: string;
  baseURL?: string;
}

const KEYS_URL = 'https://app.datafor.dev/api-keys';

const MAIN_HELP = `datafor ${VERSION}: command line for the datafor.dev web data API

Usage:
  datafor scripts                       List the scripts and what they cost
  datafor run <script> [--param value]  Run a script and print the JSON result
  datafor runs <correlation-id>         Show a run's status and result

Options:
  --api-key <key>   API key (default: $DATAFOR_API_KEY)
  --base-url <url>  API base URL (default: $DATAFOR_BASE_URL or https://api.datafor.dev)
  -h, --help        Show help; also "datafor <command> --help" and "datafor run <script> --help"
  -v, --version     Show the version

Examples:
  datafor run google_serp --query "running shoes" --country de
  datafor run url_scraper --url https://example.com --raw
  datafor run amazon_search --query "standing desk" --country de --no-include-offers

Create an API key at ${KEYS_URL}. Docs: https://datafor.dev/docs`;

const SCRIPTS_HELP = `Usage: datafor scripts [--json]

Lists every script with what it does and what it costs. Without an API key it
shows the list bundled with this version.

  --json  Print the list as JSON`;

const RUN_HELP = `Usage: datafor run <script> [--<param> <value> ...] [--params '<json>'] [--async] [--raw]

Runs a script and prints the JSON response. The script name comes first.

  --<param> <value>  A script parameter. --kebab-case and --snake_case both work.
                     Booleans: --flag, --no-flag or --flag=false.
                     Lists: repeat the flag or use commas (--formats markdown,links).
  --params <json>    Parameters as a JSON object, sent as given. Flags override its keys.
  --async            Start the run and print its correlation id instead of waiting.
  --raw              Print only .result (with --async: only the correlation id).

Scripts: ${SCRIPT_NAMES.join(', ')}
Run "datafor run <script> --help" for its parameters and cost.`;

const RUNS_HELP = `Usage: datafor runs <correlation-id> [--wait] [--logs] [--raw]

Prints a run's status, and its result once completed.

  --wait                Poll until the run finishes; exit 1 if it failed
  --poll-interval <ms>  Time between polls with --wait (default 2000)
  --timeout <ms>        Stop waiting after this long (default 600000)
  --logs                Include the run's logs
  --raw                 Print only .result`;

// ---------------------------------------------------------------- output

function out(text: string): void {
  process.stdout.write(`${text}\n`);
}

function err(text: string): void {
  process.stderr.write(`${text}\n`);
}

function printJSON(value: unknown): void {
  out(JSON.stringify(value ?? null, null, 2));
}

function printRaw(value: unknown): void {
  if (typeof value === 'string') out(value);
  else printJSON(value);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- argument helpers

const kebab = (name: string) => name.replace(/_/g, '-');

/** `--name=value` or `--name value`. Returns [name, inline value]. */
function splitFlag(token: string): [string, string | undefined] {
  const eq = token.indexOf('=');
  return eq === -1 ? [token.slice(2), undefined] : [token.slice(2, eq), token.slice(eq + 1)];
}

/** Reads a flag's value from `--x=value` or the next token; returns [value, tokens used]. */
function flagValue(tokens: string[], index: number, flag: string, inline: string | undefined): [string, number] {
  if (inline !== undefined) return [inline, 1];
  const next = tokens[index + 1];
  if (next === undefined || next.startsWith('--')) throw new UsageError(`${flag} needs a value`);
  return [next, 2];
}

/** Handles --api-key and --base-url anywhere. Returns tokens used, or 0. */
function takeGlobal(tokens: string[], index: number, globals: Globals): number {
  const token = tokens[index]!;
  if (!token.startsWith('--')) return 0;
  const [name, inline] = splitFlag(token);
  const key = name.replace(/-/g, '_');
  if (key !== 'api_key' && key !== 'base_url') return 0;
  const [value, used] = flagValue(tokens, index, `--${name}`, inline);
  if (key === 'api_key') globals.apiKey = value;
  else globals.baseURL = value;
  return used;
}

const BOOLEAN_WORD = /^(true|false|yes|no|1|0)$/i;

function parseBoolean(raw: string, flag: string): boolean {
  const word = raw.trim().toLowerCase();
  if (word === 'true' || word === 'yes' || word === '1') return true;
  if (word === 'false' || word === 'no' || word === '0') return false;
  throw new UsageError(`${flag} must be true or false (got "${raw}")`);
}

/** Parses fixed options (for `scripts` and `runs`). */
function parseOptions(
  tokens: string[],
  options: Record<string, 'boolean' | 'string'>,
  globals: Globals,
): { flags: Record<string, string | boolean>; positionals: string[] } {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i]!;
    if (token === '-h') {
      flags.help = true;
      i++;
      continue;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      i++;
      continue;
    }
    const used = takeGlobal(tokens, i, globals);
    if (used > 0) {
      i += used;
      continue;
    }
    const [name, inline] = splitFlag(token);
    const key = name.replace(/-/g, '_');
    const type = key === 'help' ? 'boolean' : options[key];
    if (!type) throw new UsageError(`unknown option --${name}`);
    if (type === 'boolean') {
      flags[key] = inline === undefined ? true : parseBoolean(inline, `--${name}`);
      i++;
    } else {
      const [value, n] = flagValue(tokens, i, `--${name}`, inline);
      flags[key] = value;
      i += n;
    }
  }
  return { flags, positionals };
}

function positiveInteger(raw: string | boolean | undefined, flag: string): number | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw) || Number(raw) <= 0) {
    throw new UsageError(`${flag} must be a positive whole number of milliseconds`);
  }
  return Number(raw);
}

function makeClient(globals: Globals): Datafor {
  const apiKey = globals.apiKey?.trim() || readEnv('DATAFOR_API_KEY');
  if (!apiKey) {
    throw new UsageError(`missing API key: set DATAFOR_API_KEY or pass --api-key (create one at ${KEYS_URL})`);
  }
  try {
    return new Datafor({ apiKey, ...(globals.baseURL ? { baseURL: globals.baseURL } : {}) });
  } catch (error) {
    if (error instanceof DataforError) throw new UsageError(error.message);
    throw error;
  }
}

// ---------------------------------------------------------------- datafor scripts

async function scriptsCommand(tokens: string[], globals: Globals): Promise<number> {
  const { flags, positionals } = parseOptions(tokens, { json: 'boolean' }, globals);
  if (flags.help) {
    out(SCRIPTS_HELP);
    return 0;
  }
  if (positionals.length > 0) throw new UsageError(`unexpected argument "${positionals[0]}"`);

  if (!globals.apiKey && !readEnv('DATAFOR_API_KEY')) {
    const bundled = SCRIPT_NAMES.map((name) => ({ name, description: SCRIPTS[name].summary, cost: SCRIPTS[name].cost }));
    err(`No API key: showing the scripts bundled with datafor ${VERSION}. Set DATAFOR_API_KEY for the live list.`);
    if (flags.json) printJSON(bundled);
    else printScripts(bundled);
    return 0;
  }

  const items = await makeClient(globals).scripts.list();
  if (flags.json) printJSON(items);
  else printScripts(items.map((item) => ({ name: item.name, description: item.description, cost: liveCost(item) })));
  return 0;
}

function liveCost(item: ScriptDefinition): string {
  const most = `A default run costs up to ${item.cost_per_run} credit${item.cost_per_run === 1 ? '' : 's'}.`;
  return item.billing ? `${item.billing} ${most}` : most;
}

function printScripts(items: { name: string; description: string; cost: string | undefined }[]): void {
  const lines: string[] = [];
  for (const item of items) {
    lines.push(item.name, `  ${oneLine(item.description)}`);
    if (item.cost) lines.push(`  Cost: ${oneLine(item.cost)}`);
    lines.push('');
  }
  lines.push('Run "datafor run <script> --help" for its parameters.');
  out(lines.join('\n'));
}

// ---------------------------------------------------------------- datafor run

async function runCommand(tokens: string[], globals: Globals): Promise<number> {
  let help = false;
  let runAsync = false;
  let raw = false;
  let paramsJson: string | undefined;

  // Before the script name only these options may appear.
  const takeReserved = (i: number): number => {
    const token = tokens[i]!;
    if (token === '-h') {
      help = true;
      return 1;
    }
    const used = takeGlobal(tokens, i, globals);
    if (used > 0) return used;
    if (!token.startsWith('--')) return 0;
    const [name, inline] = splitFlag(token);
    switch (name.replace(/-/g, '_')) {
      case 'help':
        help = true;
        return 1;
      case 'async':
        runAsync = inline === undefined ? true : parseBoolean(inline, '--async');
        return 1;
      case 'raw':
        raw = inline === undefined ? true : parseBoolean(inline, '--raw');
        return 1;
      case 'params': {
        const [value, n] = flagValue(tokens, i, `--${name}`, inline);
        paramsJson = value;
        return n;
      }
      default:
        return 0;
    }
  };

  let i = 0;
  let script: string | undefined;
  while (i < tokens.length) {
    const used = takeReserved(i);
    if (used > 0) {
      i += used;
      continue;
    }
    const token = tokens[i]!;
    if (token.startsWith('-')) {
      throw new UsageError(`put the script name before ${token}, e.g. datafor run google_serp --query "..."`);
    }
    script = token;
    i++;
    break;
  }

  if (!script) {
    if (help) {
      out(RUN_HELP);
      return 0;
    }
    throw new UsageError('missing script name, e.g. datafor run google_serp --query "running shoes" (see datafor run --help)');
  }

  // Bundled specs for known scripts; scripts added to the API since this version are looked up.
  const knownSpec = (SCRIPTS as Record<string, ScriptSpec | undefined>)[script];
  let client: Datafor | undefined;
  let spec: ScriptSpec;
  if (knownSpec) {
    spec = knownSpec;
  } else {
    // --api-key may come after the script name.
    for (let j = i; j < tokens.length; j++) j += Math.max(takeGlobal(tokens, j, globals) - 1, 0);
    client = makeClient(globals);
    spec = specFromDefinition(await client.scripts.retrieve(script));
  }

  const flagParams: Record<string, unknown> = {};
  for (; i < tokens.length; ) {
    const used = takeReserved(i);
    if (used > 0) {
      i += used;
      continue;
    }
    const token = tokens[i]!;
    if (token === '--') {
      if (i + 1 < tokens.length) throw new UsageError(`unexpected argument "${tokens[i + 1]}"`);
      break;
    }
    if (!token.startsWith('--')) throw new UsageError(`unexpected argument "${token}"`);
    i += readParam(tokens, i, script, spec, flagParams);
  }

  if (help) {
    out(scriptHelp(script, spec));
    return 0;
  }

  let params: Record<string, unknown> = {};
  if (paramsJson !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(paramsJson);
    } catch {
      throw new UsageError('--params must be a JSON object, e.g. --params \'{"query":"running shoes"}\'');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new UsageError('--params must be a JSON object, e.g. --params \'{"query":"running shoes"}\'');
    }
    params = parsed as Record<string, unknown>;
  }
  params = { ...params, ...flagParams };

  const missing = Object.entries(spec.params)
    .filter(([name, param]) => param.required && params[name] === undefined)
    .map(([name]) => `--${kebab(name)}`);
  if (missing.length > 0) {
    throw new UsageError(`${script} needs ${missing.join(', ')} (see datafor run ${script} --help)`);
  }

  client ??= makeClient(globals);
  if (runAsync) {
    const accepted = await client.run(script, params, { async: true });
    if (raw) out(accepted.correlation_id);
    else printJSON(accepted);
  } else {
    const result = await client.run(script, params);
    if (raw) printRaw(result.result);
    else printJSON(result);
  }
  return 0;
}

/** Reads one `--param` flag into `params`; returns the tokens used. */
function readParam(
  tokens: string[],
  index: number,
  script: string,
  spec: ScriptSpec,
  params: Record<string, unknown>,
): number {
  const [name, inline] = splitFlag(tokens[index]!);
  const flag = `--${name}`;
  let key = name.replace(/-/g, '_');
  let param = spec.params[key];
  let negated = false;
  if (!param && key.startsWith('no_') && spec.params[key.slice(3)]?.type === 'boolean') {
    key = key.slice(3);
    param = spec.params[key];
    negated = true;
  }
  if (!param) {
    const known = Object.keys(spec.params).map((p) => `--${kebab(p)}`);
    throw new UsageError(
      `unknown parameter ${flag} for ${script}${known.length ? ` (parameters: ${known.join(', ')})` : ''}`,
    );
  }

  let value: unknown;
  let used = 1;
  if (param.type === 'boolean') {
    if (negated) {
      if (inline !== undefined) throw new UsageError(`${flag} takes no value`);
      value = false;
    } else if (inline !== undefined) {
      value = parseBoolean(inline, flag);
    } else if (tokens[index + 1] !== undefined && BOOLEAN_WORD.test(tokens[index + 1]!)) {
      value = parseBoolean(tokens[index + 1]!, flag);
      used = 2;
    } else {
      value = true;
    }
  } else {
    const [rawValue, n] = flagValue(tokens, index, flag, inline);
    value = coerce(param, rawValue, `--${kebab(key)}`);
    used = n;
  }

  const previous = params[key];
  if (previous === undefined) {
    params[key] = value;
  } else if (param.list === 'array') {
    params[key] = [...(previous as unknown[]), ...(value as unknown[])];
  } else if (param.list === 'comma') {
    params[key] = `${String(previous)},${String(value)}`;
  } else {
    throw new UsageError(`--${kebab(key)} was given more than once`);
  }
  return used;
}

/** Turns a flag's text into the type the schema asks for, and checks enum and range. */
function coerce(param: ParamSpec, raw: string, flag: string): unknown {
  switch (param.type) {
    case 'integer': {
      if (!/^[+-]?\d+$/.test(raw.trim())) throw new UsageError(`${flag} must be a whole number (got "${raw}")`);
      return checkRange(param, Number(raw), flag);
    }
    case 'number': {
      const value = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(value)) throw new UsageError(`${flag} must be a number (got "${raw}")`);
      return checkRange(param, value, flag);
    }
    case 'boolean':
      return parseBoolean(raw, flag);
    case 'array': {
      const itemParam: ParamSpec = { type: param.items ?? 'string', required: false };
      return raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '')
        .map((item) => coerce(itemParam, item, flag));
    }
    case 'object': {
      try {
        const value: unknown = JSON.parse(raw);
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
      } catch {
        // fall through
      }
      throw new UsageError(`${flag} must be a JSON object`);
    }
    default: {
      if (param.enum && !param.enum.includes(raw)) {
        throw new UsageError(`${flag} must be one of: ${param.enum.join(', ')} (got "${raw}")`);
      }
      return raw;
    }
  }
}

function checkRange(param: ParamSpec, value: number, flag: string): number {
  const { minimum, maximum } = param;
  if ((minimum !== undefined && value < minimum) || (maximum !== undefined && value > maximum)) {
    const range =
      minimum !== undefined && maximum !== undefined
        ? `between ${minimum} and ${maximum}`
        : minimum !== undefined
          ? `at least ${minimum}`
          : `at most ${maximum}`;
    throw new UsageError(`${flag} must be ${range} (got ${value})`);
  }
  if (param.enum && !param.enum.includes(value)) {
    throw new UsageError(`${flag} must be one of: ${param.enum.join(', ')} (got ${value})`);
  }
  return value;
}

const COMMA_LIST = /\bcomma\b[^.]*\bseparated\b/i;
const PARAM_TYPES = new Set<ParamSpec['type']>(['string', 'integer', 'number', 'boolean', 'array', 'object']);

/** A ScriptSpec from `GET /v1/scripts/{name}`, for scripts newer than this version. */
function specFromDefinition(definition: ScriptDefinition): ScriptSpec {
  const params: Record<string, ParamSpec> = {};
  for (const param of definition.params ?? []) {
    const type = PARAM_TYPES.has(param.type as ParamSpec['type']) ? (param.type as ParamSpec['type']) : 'string';
    params[param.name] = {
      type,
      required: param.required === true,
      description: param.description,
      ...(param.enum ? { enum: param.enum } : {}),
      ...(param.default !== undefined ? { default: param.default } : {}),
      ...(param.minimum !== undefined ? { minimum: param.minimum } : {}),
      ...(param.maximum !== undefined ? { maximum: param.maximum } : {}),
      ...(type === 'string' && COMMA_LIST.test(param.description ?? '') ? { list: 'comma' as const } : {}),
    };
  }
  return { method: '', summary: definition.description, cost: liveCost(definition), params };
}

function scriptHelp(script: string, spec: ScriptSpec): string {
  const rows = Object.entries(spec.params).map(([name, param]) => {
    const flag = param.type === 'boolean' ? `--[no-]${kebab(name)}` : `--${kebab(name)} ${placeholder(param)}`;
    const notes = [param.required ? 'Required.' : '', oneLine(param.description ?? '')];
    if (param.enum && placeholder(param) === '<value>') notes.push(`One of: ${param.enum.join(', ')}.`);
    if (param.list === 'comma') notes.push('Repeat the flag or use commas.');
    return [flag, notes.filter(Boolean).join(' ')] as const;
  });
  const width = Math.max(0, ...rows.map(([flag]) => flag.length));
  const example = Object.entries(spec.params)
    .filter(([, param]) => param.required)
    .map(([name, param]) => `--${kebab(name)} ${shellQuote(exampleValue(name, param))}`)
    .join(' ');

  return [
    `Usage: datafor run ${script} [--<param> <value> ...] [--params '<json>'] [--async] [--raw]`,
    '',
    oneLine(spec.summary),
    ...(spec.cost ? [`Cost: ${oneLine(spec.cost)}`] : []),
    '',
    'Parameters:',
    ...(rows.length ? rows.map(([flag, notes]) => `  ${flag.padEnd(width)}  ${notes}`) : ['  (none)']),
    '',
    'Example:',
    `  datafor run ${script}${example ? ` ${example}` : ''}`,
    '',
    'Options --params, --async, --raw and --api-key: see datafor run --help.',
  ].join('\n');
}

function placeholder(param: ParamSpec): string {
  if (param.enum) {
    const choices = `<${param.enum.join('|')}>`;
    return choices.length <= 40 ? choices : '<value>';
  }
  if ((param.type === 'integer' || param.type === 'number') && param.minimum !== undefined && param.maximum !== undefined) {
    return `<${param.minimum}-${param.maximum}>`;
  }
  if (param.list) return '<a,b,...>';
  return `<${param.type === 'unknown' ? 'value' : param.type}>`;
}

function exampleValue(name: string, param: ParamSpec): string {
  if (param.enum?.length) return String(param.enum[0]);
  const match = /e\.g\.\s+"([^"]+)"|e\.g\.\s+([^\s,)]+)/.exec(param.description ?? '');
  return match?.[1] ?? match?.[2] ?? `<${name}>`;
}

function shellQuote(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

// ---------------------------------------------------------------- datafor runs

async function runsCommand(tokens: string[], globals: Globals): Promise<number> {
  const { flags, positionals } = parseOptions(
    tokens,
    { wait: 'boolean', logs: 'boolean', raw: 'boolean', poll_interval: 'string', timeout: 'string' },
    globals,
  );
  if (flags.help) {
    out(RUNS_HELP);
    return 0;
  }
  const [correlationId, extra] = positionals;
  if (!correlationId) throw new UsageError('missing correlation id, e.g. datafor runs 0b6e... --wait');
  if (extra !== undefined) throw new UsageError(`unexpected argument "${extra}"`);
  const pollInterval = positiveInteger(flags.poll_interval, '--poll-interval');
  const timeout = positiveInteger(flags.timeout, '--timeout');

  const client = makeClient(globals);
  let run: RunStatus;
  if (flags.wait) {
    run = await client.runs.wait(correlationId, {
      ...(pollInterval ? { pollInterval } : {}),
      ...(timeout ? { timeout } : {}),
    });
    if (flags.logs) run = await client.runs.retrieve(correlationId);
  } else {
    run = await client.runs.retrieve(correlationId, flags.logs ? {} : { logs: false });
  }
  if (flags.raw) printRaw(run.result);
  else printJSON(run);
  return 0;
}

// ---------------------------------------------------------------- main

async function main(argv: string[]): Promise<number> {
  const globals: Globals = {};
  let i = 0;
  while (i < argv.length && argv[i]!.startsWith('-')) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      out(MAIN_HELP);
      return 0;
    }
    if (arg === '-v' || arg === '--version') {
      out(VERSION);
      return 0;
    }
    const used = takeGlobal(argv, i, globals);
    if (used === 0) throw new UsageError(`unknown option ${arg} (see datafor --help)`);
    i += used;
  }

  const command = argv[i];
  const rest = argv.slice(i + 1);
  switch (command) {
    case undefined:
      err(MAIN_HELP);
      return 2;
    case 'scripts':
      return scriptsCommand(rest, globals);
    case 'run':
      return runCommand(rest, globals);
    case 'runs':
      return runsCommand(rest, globals);
    case 'help': {
      const topic = rest[0];
      if (topic === 'scripts') out(SCRIPTS_HELP);
      else if (topic === 'run') out(RUN_HELP);
      else if (topic === 'runs') out(RUNS_HELP);
      else out(MAIN_HELP);
      return 0;
    }
    default:
      throw new UsageError(`unknown command "${command}" (commands: scripts, run, runs; see datafor --help)`);
  }
}

/** One line for stderr, with the status, error code and correlation id when there are any. */
function describeError(error: unknown): string {
  if (error instanceof APIError) {
    const parts = [`${error.name} (HTTP ${error.status}${error.code ? ` ${error.code}` : ''}): ${error.message}`];
    if (error instanceof InsufficientCreditsError && (error.balance !== undefined || error.costPerRun !== undefined)) {
      parts.push(`balance ${error.balance ?? '?'} credits, this run needs ${error.costPerRun ?? '?'}`);
    }
    if (error instanceof AuthenticationError) parts.push(`check DATAFOR_API_KEY or --api-key (keys: ${KEYS_URL})`);
    if (error.refunded) parts.push('credits refunded');
    if (error.correlationId) parts.push(`correlation_id ${error.correlationId}`);
    return oneLine(parts.join('; '));
  }
  if (error instanceof RunFailedError) {
    return oneLine(
      `RunFailedError: run failed${error.errorMessage ? `: ${error.errorMessage}` : ''}; credits refunded; correlation_id ${error.correlationId}`,
    );
  }
  if (error instanceof DataforError) return oneLine(`${error.name}: ${error.message}`);
  return oneLine(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
}

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof UsageError) {
      err(`datafor: ${oneLine(error.message)}`);
      process.exitCode = 2;
    } else {
      err(`datafor: ${describeError(error)}`);
      process.exitCode = 1;
    }
  },
);
