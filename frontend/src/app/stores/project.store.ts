import { Injectable, computed, inject, signal } from '@angular/core';

import { Api } from '../core/api';
import { Loadable } from '../core/loadable';
import { Capabilities, Plan, PlanNodeEdit, Project } from '../core/models';
import { chapters, numberNodes } from '../core/plan-tree';

/** Projet ouvert, son plan, et ce que la machine sait faire. */
@Injectable({ providedIn: 'root' })
export class ProjectStore {
  private readonly api = inject(Api);
  private readonly _id = signal(0);
  private readonly _project = new Loadable<Project>();
  private readonly _plan = new Loadable<Plan>();
  private readonly _capabilities = new Loadable<Capabilities>();

  readonly id = this._id.asReadonly();
  readonly project = this._project.data;
  readonly projectError = this._project.error;
  readonly plan = this._plan.data;
  readonly planLoading = this._plan.loading;
  readonly capabilities = this._capabilities.data;

  /** Absence de plan : un état normal du début de projet, pas une erreur. */
  readonly noPlan = computed(
    () => this._plan.data() === null && this._plan.error()?.type === 'not_found',
  );
  readonly planError = computed(() => {
    const erreur = this._plan.error();
    return erreur?.type === 'not_found' ? null : erreur;
  });
  readonly planReady = computed(() => this.plan()?.status === 'VALIDATED');
  readonly nodes = computed(() => numberNodes(this.plan()?.nodes ?? []));
  readonly chapters = computed(() => chapters(this.plan()?.nodes ?? []));
  readonly sections = computed(() => this.nodes().filter((n) => n.leaf));
  readonly modelMissing = computed(() => this.capabilities()?.ollama_available === false);

  open(id: number): void {
    this._id.set(id);
    this._project.set(null);
    this._plan.set(null);
    void this._project.load(() => this.api.project(id));
    void this.reloadPlan();
    void this.reloadCapabilities();
  }

  reloadPlan(): Promise<void> {
    return this._plan.load(() => this.api.plan(this._id()));
  }
  reloadCapabilities(): Promise<void> {
    return this._capabilities.load(() => this.api.capabilities());
  }

  nodeById(id: number | null) {
    return this.nodes().find((n) => n.node.id === id) ?? null;
  }

  async validatePlan(): Promise<void> {
    this._plan.set(await this.api.validatePlan(this._id()));
  }
  async updateNode(id: number, corps: PlanNodeEdit): Promise<void> {
    this._plan.set(await this.api.updateNode(this._id(), id, corps));
  }
  async addNode(parent_id: number | null, corps: PlanNodeEdit): Promise<void> {
    this._plan.set(await this.api.addNode(this._id(), { ...corps, parent_id }));
  }
  async deleteNode(id: number, force: boolean): Promise<void> {
    this._plan.set(await this.api.deleteNode(this._id(), id, force));
  }

  /** Échange un nœud avec son voisin de même parent. */
  async moveNode(id: number, sens: -1 | 1): Promise<void> {
    const noeud = this.nodeById(id)?.node;
    if (!noeud) return;
    const freres = this.nodes()
      .map((n) => n.node)
      .filter((n) => n.parent_id === noeud.parent_id);
    const rang = freres.findIndex((n) => n.id === id);
    const cible = rang + sens;
    if (cible < 0 || cible >= freres.length) return;
    [freres[rang], freres[cible]] = [freres[cible], freres[rang]];
    this._plan.set(
      await this.api.reorder(
        this._id(),
        freres.map((n, ordinal) => ({ node_id: n.id, parent_id: n.parent_id, ordinal })),
      ),
    );
  }
}
