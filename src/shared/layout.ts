// Pure layout-tree operations, used by both the UI and the daemon.
import type { DropZone, LayoutNode, LayoutState, LeafNode, SplitDir, SplitNode, Workspace } from './types';

export const uid = (prefix = 'n') => prefix + Math.random().toString(36).slice(2, 10);

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export function leaf(sessionId: string | null = null): LeafNode {
  return { type: 'leaf', id: uid('p'), sessionId };
}

export function newWorkspace(name: string): Workspace {
  const l = leaf();
  return { id: uid('w'), name, root: l, focusedPaneId: l.id, zoomedPaneId: null };
}

export function defaultLayout(): LayoutState {
  const w = newWorkspace('Main');
  return { workspaces: [w], activeId: w.id };
}

export function leaves(node: LayoutNode): LeafNode[] {
  if (node.type === 'leaf') return [node];
  return node.children.flatMap(leaves);
}

export function findLeaf(node: LayoutNode, id: string | null | undefined): LeafNode | null {
  if (!id) return null;
  return leaves(node).find((l) => l.id === id) ?? null;
}

export function findLeafBySession(node: LayoutNode, sid: string): LeafNode | null {
  return leaves(node).find((l) => l.sessionId === sid) ?? null;
}

export function normalize(n: LayoutNode): LayoutNode {
  if (n.type === 'leaf') return n;
  const kids: LayoutNode[] = [];
  const sizes: number[] = [];
  n.children.forEach((c, i) => {
    const nc = normalize(c);
    const s = n.sizes[i] ?? 1 / n.children.length;
    if (nc.type === 'split' && nc.dir === n.dir) {
      nc.children.forEach((cc, j) => {
        kids.push(cc);
        sizes.push(s * (nc.sizes[j] ?? 1 / nc.children.length));
      });
    } else {
      kids.push(nc);
      sizes.push(s);
    }
  });
  if (kids.length === 0) return leaf();
  if (kids.length === 1) return kids[0];
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return { ...n, children: kids, sizes: sizes.map((s) => s / total) };
}

export function removeLeaf(root: LayoutNode, id: string): LayoutNode {
  if (root.type === 'leaf') return root.id === id ? { ...root, sessionId: null } : root;
  const r = clone(root);
  const rec = (n: SplitNode): boolean => {
    const i = n.children.findIndex((c) => c.id === id);
    if (i >= 0) {
      n.children.splice(i, 1);
      n.sizes.splice(i, 1);
      return true;
    }
    return n.children.some((c) => c.type === 'split' && rec(c));
  };
  rec(r);
  return normalize(r);
}

export function zoneToDir(zone: DropZone): { dir: SplitDir; after: boolean } {
  return { dir: zone === 'left' || zone === 'right' ? 'row' : 'col', after: zone === 'right' || zone === 'bottom' };
}

export function splitLeaf(root: LayoutNode, targetId: string, zone: Exclude<DropZone, 'center'>, nl: LeafNode): LayoutNode {
  const { dir, after } = zoneToDir(zone);
  const wrap = (t: LayoutNode): SplitNode => ({
    type: 'split',
    id: uid('s'),
    dir,
    children: after ? [t, nl] : [nl, t],
    sizes: [0.5, 0.5],
  });
  if (root.type === 'leaf') return root.id === targetId ? wrap(root) : root;
  const r = clone(root);
  const rec = (n: SplitNode): boolean => {
    const i = n.children.findIndex((c) => c.id === targetId);
    if (i >= 0) {
      if (n.dir === dir) {
        const half = n.sizes[i] / 2;
        n.sizes[i] = half;
        const at = after ? i + 1 : i;
        n.children.splice(at, 0, nl);
        n.sizes.splice(at, 0, half);
      } else {
        n.children[i] = wrap(n.children[i]);
      }
      return true;
    }
    return n.children.some((c) => c.type === 'split' && rec(c));
  };
  rec(r);
  return normalize(r);
}

export function setLeafSession(root: LayoutNode, leafId: string, sid: string | null): LayoutNode {
  const r = clone(root);
  const l = findLeaf(r, leafId);
  if (l) l.sessionId = sid;
  return r;
}

export function equalize(n: LayoutNode): LayoutNode {
  if (n.type === 'leaf') return n;
  return { ...n, sizes: n.children.map(() => 1 / n.children.length), children: n.children.map(equalize) };
}

export function setSizes(root: LayoutNode, splitId: string, sizes: number[]): LayoutNode {
  if (root.type === 'leaf') return root;
  if (root.id === splitId) return { ...root, sizes };
  return { ...root, children: root.children.map((c) => setSizes(c, splitId, sizes)) };
}

/** Drop a session onto a pane. center = put it there (swap if it was already shown); edges = split. */
export function dropSession(ws: Workspace, targetId: string, zone: DropZone, sid: string): Workspace {
  let root = ws.root;
  const target = findLeaf(root, targetId);
  if (!target) return ws;
  const existing = findLeafBySession(root, sid);
  if (zone === 'center') {
    if (existing && existing.id === targetId) return { ...ws, focusedPaneId: targetId };
    root = clone(root);
    const t = findLeaf(root, targetId)!;
    const prev = t.sessionId;
    t.sessionId = sid;
    if (existing) {
      if (prev) findLeaf(root, existing.id)!.sessionId = prev;
      else root = removeLeaf(root, existing.id);
    }
    return { ...ws, root, focusedPaneId: targetId, zoomedPaneId: null };
  }
  if (existing && existing.id === targetId) return ws;
  if (existing) root = removeLeaf(root, existing.id);
  const nl = leaf(sid);
  root = splitLeaf(root, targetId, zone, nl);
  return { ...ws, root, focusedPaneId: nl.id, zoomedPaneId: null };
}

/** Remove every pane showing a session (used when the session is deleted). */
export function removeSessionFromLayout(layout: LayoutState, sid: string): LayoutState {
  return {
    ...layout,
    workspaces: layout.workspaces.map((ws) => {
      let root = ws.root;
      for (const l of leaves(root)) if (l.sessionId === sid) root = removeLeaf(root, l.id);
      const ls = leaves(root);
      const focusedPaneId = ls.some((l) => l.id === ws.focusedPaneId) ? ws.focusedPaneId : ls[0]?.id ?? null;
      const zoomedPaneId = ls.some((l) => l.id === ws.zoomedPaneId) ? ws.zoomedPaneId : null;
      return { ...ws, root, focusedPaneId, zoomedPaneId };
    }),
  };
}

export function isValidLayout(v: any): v is LayoutState {
  const okNode = (n: any): boolean =>
    n &&
    typeof n.id === 'string' &&
    ((n.type === 'leaf' && (n.sessionId === null || typeof n.sessionId === 'string')) ||
      (n.type === 'split' &&
        (n.dir === 'row' || n.dir === 'col') &&
        Array.isArray(n.children) &&
        Array.isArray(n.sizes) &&
        n.children.length === n.sizes.length &&
        n.children.every(okNode)));
  return (
    v &&
    Array.isArray(v.workspaces) &&
    v.workspaces.length > 0 &&
    typeof v.activeId === 'string' &&
    v.workspaces.every((w: any) => w && typeof w.id === 'string' && typeof w.name === 'string' && okNode(w.root))
  );
}
