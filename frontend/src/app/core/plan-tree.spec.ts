import { PlanNode } from './models';
import { chapters } from './plan-tree';

const noeud = (id: number, parent_id: number | null, ordinal: number, children: PlanNode[] = []) =>
  ({ id, parent_id, ordinal, title: `n${id}`, children }) as unknown as PlanNode;

describe('chapters', () => {
  it('numérote selon l’ordre et ne garde que les sections à rédiger', () => {
    const plan = [
      noeud(1, null, 1, [noeud(3, 1, 1), noeud(2, 1, 0, [noeud(4, 2, 0), noeud(5, 2, 1)])]),
      noeud(6, null, 0),
    ];
    expect(chapters(plan).map((c) => c.sections.map((s) => [s.number, s.node.id]))).toEqual([
      [['1', 6]],
      [
        ['2.1.1', 4],
        ['2.1.2', 5],
        ['2.2', 3],
      ],
    ]);
  });

  it('ne confond pas les chapitres 1 et 10', () => {
    const plan = Array.from({ length: 10 }, (_, i) => noeud(i + 1, null, i));
    expect(chapters(plan)[0].sections).toHaveLength(1);
  });
});
