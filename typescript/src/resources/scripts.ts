import type { Datafor } from '../client.js';
import type { ScriptName } from '../generated/scripts.js';
import type { RequestOptions, ScriptDefinition } from '../types.js';

/** The scripts you can run, with their parameters and credit costs. */
export class Scripts {
  readonly #client: Datafor;

  constructor(client: Datafor) {
    this.#client = client;
  }

  /** Every script with its parameters and cost (`GET /v1/scripts`). */
  async list(options: RequestOptions = {}): Promise<ScriptDefinition[]> {
    const page = await this.#client.get<{ items: ScriptDefinition[] }>('/v1/scripts', options);
    return page.items;
  }

  /** One script with its parameters and cost (`GET /v1/scripts/{name}`). Throws NotFoundError for an unknown name. */
  async retrieve(name: ScriptName | (string & {}), options: RequestOptions = {}): Promise<ScriptDefinition> {
    const page = await this.#client.get<{ script: ScriptDefinition }>(
      `/v1/scripts/${encodeURIComponent(name)}`,
      options,
    );
    return page.script;
  }
}
