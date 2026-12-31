import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson } from './atomic.js';
import { ProductionError } from './production-store.js';
import { WorkflowFileSchema } from './workflow-schema.js';
import { WORKFLOW_LIMITS } from '../../shared/workflows.js';
import type { Workflow, WorkflowInput } from '../../shared/workflows.js';

/** The station's workflows. Nothing here runs one: see WorkflowRunner. */
export class WorkflowLibrary {
  private list: readonly Workflow[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  /** Rises with every change, so that windows know when to read them again. */
  saved = 0;
  constructor(private file: string, private changed: () => void) {}
  /** Throws when the file can't be read. It stays as it is then, because the next save would replace it. */
  async init() {
    try { this.list = WorkflowFileSchema.parse(JSON.parse(await fs.readFile(this.file, 'utf8'))).workflows; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  all(): Workflow[] { return structuredClone(this.list) as Workflow[]; }
  get(id: string): Workflow | undefined { return structuredClone(this.list.find(workflow => workflow.id === id)); }

  private change<T>(make: (list: readonly Workflow[]) => { list: readonly Workflow[]; result: T }): Promise<T> {
    const done = this.chain.then(async () => {
      const { list, result } = make(this.list);
      await atomicWriteJson(this.file, { version: 1, workflows: list });
      this.list = list; this.saved++; this.changed();
      return structuredClone(result);
    });
    this.chain = done.catch(() => {});
    return done;
  }
  create(input: WorkflowInput) {
    return this.change(list => {
      if (list.length >= WORKFLOW_LIMITS.workflows) throw new ProductionError(409, `Lumen keeps up to ${WORKFLOW_LIMITS.workflows} workflows. Delete one you no longer need.`);
      const result: Workflow = { id: `workflow_${randomUUID()}`, rev: 1, ...input };
      return { list: [...list, result], result };
    });
  }
  /** `rev` is the one the window has. */
  save(id: string, rev: number, input: WorkflowInput) {
    return this.change(list => {
      const before = this.find(list, id);
      if (before.rev !== rev) throw new ProductionError(409, 'This workflow was changed on another device.');
      const result: Workflow = { id, rev: rev + 1, ...input };
      return { list: list.map(workflow => workflow === before ? result : workflow), result };
    });
  }
  remove(id: string) {
    return this.change(list => { const gone = this.find(list, id); return { list: list.filter(workflow => workflow !== gone), result: gone }; });
  }
  private find(list: readonly Workflow[], id: string) {
    const found = list.find(workflow => workflow.id === id);
    if (!found) throw new ProductionError(404, 'This workflow was deleted.');
    return found;
  }
}
