// Dependencias de una tarea, escritas en su campo `dependsOn`: `A, B:SS+2, C:FF-1`.
// Un id solo es un fin-a-inicio sin retraso, así que los tableros que ya existen no cambian.
// Azure DevOps solo conoce ese caso (sus enlaces «Predecessor»); el resto se queda en local.

export type DepType = 'FS' | 'SS' | 'FF' | 'SF';

export interface Dep {
  id: string;
  type: DepType;
  /** En días laborables; puede ser negativo (adelanto). */
  lag: number;
}

const DEP = /^(.+?)(?::(FS|SS|FF|SF)([+-]\d+)?)?$/;

/** Las dependencias de un campo `dependsOn`; lo que no se entienda se descarta sin romper nada. */
export function parseDeps(value: string | undefined): Dep[] {
  if (!value) return [];
  const deps: Dep[] = [];
  for (const part of value.split(',')) {
    const text = part.trim();
    if (!text || text === '-') continue;
    const match = text.match(DEP);
    if (!match) continue;
    deps.push({ id: match[1].trim(), type: (match[2] as DepType | undefined) ?? 'FS', lag: match[3] ? parseInt(match[3], 10) : 0 });
  }
  return deps;
}

/** El campo `dependsOn` de esas dependencias; sin ninguna, `-`. */
export function formatDeps(deps: readonly Dep[]): string {
  const text = deps
    .filter((dep) => dep.id)
    .map((dep) => (dep.type === 'FS' && dep.lag === 0 ? dep.id : `${dep.id}:${dep.type}${dep.lag >= 0 ? '+' : ''}${dep.lag}`));
  return text.join(', ') || '-';
}

/** Lo que Azure DevOps sabe representar: fin-a-inicio, sin retraso. */
export function isAzureDep(dep: Dep): boolean {
  return dep.type === 'FS' && dep.lag === 0;
}

/** Si añadir `from` como predecesora de `to` cerraría un ciclo. */
export function wouldCycle(tasks: readonly { id: string; dependsOn: string }[], to: string, from: string): boolean {
  if (from === to) return true;
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of parseDeps(byId.get(id)?.dependsOn)) stack.push(dep.id);
  }
  return false;
}

/**
 * Las dependencias de una tarea enlazada tras traerla: lo que el proveedor quitó sale, lo que añadió
 * entra y lo local (lo no enviable, o lo que aún no se envió) se queda como estaba.
 */
export function mergePredecessors(deps: readonly Dep[], previous: readonly string[], remote: readonly string[]): Dep[] {
  const kept = deps.filter((dep) => !(isAzureDep(dep) && previous.includes(dep.id) && !remote.includes(dep.id)));
  const added = remote.filter((id) => !kept.some((dep) => dep.id === id)).map((id): Dep => ({ id, type: 'FS', lag: 0 }));
  return [...kept, ...added];
}
