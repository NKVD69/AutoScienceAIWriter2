import { PlanNode } from './models';

export interface NumberedNode {
  node: PlanNode;
  /** « 2.3 », calculé sur la position : jamais écrit dans le titre. */
  number: string;
  leaf: boolean;
}

/** Plan aplati dans l'ordre de lecture, numéroté. */
export function numberNodes(nodes: PlanNode[], prefix = ''): NumberedNode[] {
  return [...nodes]
    .sort((a, b) => a.ordinal - b.ordinal)
    .flatMap((node, i) => {
      const number = `${prefix}${i + 1}`;
      return [
        { node, number, leaf: node.children.length === 0 },
        ...numberNodes(node.children, `${number}.`),
      ];
    });
}

export interface Chapter {
  number: string;
  title: string;
  sections: NumberedNode[];
}

/** Un chapitre par nœud racine, avec ses sections terminales. */
export function chapters(nodes: PlanNode[]): Chapter[] {
  const tous = numberNodes(nodes);
  return tous
    .filter((n) => n.node.parent_id === null)
    .map((racine) => ({
      number: racine.number,
      title: racine.node.title,
      sections: tous.filter(
        (n) => n.leaf && (n.number === racine.number || n.number.startsWith(`${racine.number}.`)),
      ),
    }));
}
