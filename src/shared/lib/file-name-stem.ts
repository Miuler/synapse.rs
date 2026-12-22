/** Largo del nombre sin extensión, contando las compuestas (`.board.md`, `.drawio.png`…). */
export function stemLength(name: string): number {
  const compound = /\.(board|excalidraw)\.md$|\.drawio\.(png|svg)$/i.exec(name);
  if (compound) return compound.index;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? dot : name.length;
}
