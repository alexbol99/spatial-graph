import type { AbstractGraph } from 'graphology-types';

/** Undirected link between two node numbers. Parallel links are separate links. */
type Link = readonly [number, number];

interface Network {
  links: Link[];
  /** Indices into `links` of the links at each node. */
  incident: number[][];
}

interface Frame {
  node: number;
  /** Link this node was entered through; -1 at a root. */
  via: number;
  next: number;
}

/** Number the graph's nodes and link them by `edges`, so link i is edges[i]. */
function numbered(graph: AbstractGraph, edges: readonly string[]) {
  const keys = graph.nodes();
  const indexOf = new Map(keys.map((key, index) => [key, index]));
  const network: Network = { links: [], incident: keys.map(() => []) };

  for (const edge of edges) {
    const [source, target] = graph.extremities(edge);
    addLink(network, indexOf.get(source)!, indexOf.get(target)!);
  }

  return { keys, indexOf, network };
}

function addLink({ links, incident }: Network, a: number, b: number): void {
  incident[a]!.push(links.length);
  incident[b]!.push(links.length);
  links.push([a, b]);
}

const farEnd = ([a, b]: Link, node: number): number => (a === node ? b : a);

/**
 * Links whose removal disconnects their component, by Tarjan's low-link depth-first search with
 * an explicit stack, in O(nodes + links). Two parallel links are never bridges.
 */
function bridgeLinks({ links, incident }: Network): Set<number> {
  const bridges = new Set<number>();
  const entered = incident.map(() => -1);
  // Earliest node reachable from the subtree without the link that leads into it.
  const low = incident.map(() => -1);
  let time = 0;

  const enter = (node: number, via: number): Frame => {
    entered[node] = low[node] = time++;
    return { node, via, next: 0 };
  };

  for (let root = 0; root < incident.length; root++) {
    if (entered[root] !== -1) {
      continue;
    }

    const stack = [enter(root, -1)];

    while (stack.length > 0) {
      const frame = stack.at(-1)!;
      const link = incident[frame.node]![frame.next++];

      if (link === undefined) {
        stack.pop();
        const parent = stack.at(-1)?.node;

        if (parent !== undefined) {
          low[parent] = Math.min(low[parent]!, low[frame.node]!);
          if (low[frame.node]! > entered[parent]!) {
            bridges.add(frame.via);
          }
        }
        continue;
      }

      if (link === frame.via) {
        continue;
      }

      const next = farEnd(links[link]!, frame.node);

      if (entered[next] === -1) {
        stack.push(enter(next, link));
      } else {
        low[frame.node] = Math.min(low[frame.node]!, entered[next]!);
      }
    }
  }

  return bridges;
}

/** Those of `edges` whose removal disconnects their component of the graph made of `edges`. */
export function findBridges(graph: AbstractGraph, edges: readonly string[]): string[] {
  const bridges = bridgeLinks(numbered(graph, edges).network);
  return edges.filter((_edge, index) => bridges.has(index));
}

/**
 * Keys of the nodes with two edge-disjoint walks over `edges` to a virtual outside node, which
 * is joined to each target by `ways` links: the outside node's 2-edge-connected component.
 */
export function twoWayNodes(
  graph: AbstractGraph,
  edges: readonly string[],
  ways: ReadonlyMap<string, number>,
): Set<string> {
  const { keys, indexOf, network } = numbered(graph, edges);
  const outside = network.incident.push([]) - 1;

  for (const [target, count] of ways) {
    // A third link adds nothing to two.
    for (let i = 0; i < Math.min(count, 2); i++) {
      addLink(network, indexOf.get(target)!, outside);
    }
  }

  const bridges = bridgeLinks(network);
  const reached = new Set([outside]);

  // A Set visits the entries added while iterating.
  for (const node of reached) {
    for (const link of network.incident[node]!) {
      if (!bridges.has(link)) {
        reached.add(farEnd(network.links[link]!, node));
      }
    }
  }

  reached.delete(outside);
  return new Set([...reached].map((node) => keys[node]!));
}
