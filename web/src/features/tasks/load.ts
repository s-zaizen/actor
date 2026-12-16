import type { Node } from "@/lib/types"

/**
 * How hard the factory works, from 0 to 1: of what its machines have for tasks, the share the tasks at work were
 * given, CPUs or memory, whichever is the fuller. What else holds a machine's memory (a model's runtime, the
 * environments kept for review) is not counted: it is there whether the factory works or not.
 */
export function loadOf(nodes: Pick<Node, "status" | "capacity" | "used">[]): number {
  const up = nodes.filter(node => node.status && node.capacity)
  const share = (of: "cpus" | "memory") => {
    const all = up.reduce((sum, node) => sum + node.capacity![of], 0)
    return all > 0 ? up.reduce((sum, node) => sum + node.used[of], 0) / all : 0
  }
  return Math.min(1, Math.max(share("cpus"), share("memory")))
}
