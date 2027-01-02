export type RowWindow = { start: number; end: number };

export function visibleRows({
  count,
  rowHeight,
  listTop,
  viewport,
  spare,
}: {
  count: number;
  rowHeight: number;
  listTop: number;
  viewport: number;
  spare: number;
}): RowWindow {
  if (count <= 0) return { start: 0, end: 0 };
  const height = rowHeight > 0 ? rowHeight : 1;
  const first = Math.floor(-listTop / height) - spare;
  const last = Math.ceil((viewport - listTop) / height) + spare;
  const start = Math.max(0, Math.min(count, first));
  const end = Math.max(start, Math.min(count, last));
  return { start, end };
}

/** The rows to draw now: a list that is or became short is drawn whole, whatever window an earlier list left behind. */
export function drawnRows(view: RowWindow, count: number, firstItems: number): RowWindow {
  if (count <= firstItems) return { start: 0, end: count };
  const start = Math.min(view.start, count);
  return { start, end: Math.min(Math.max(view.end, start), count) };
}

export function measuredHeight(drawnHeight: number, drawnRows: number, previous: number) {
  if (drawnRows <= 0 || !(drawnHeight > 0)) return previous;
  const measured = drawnHeight / drawnRows;
  return Math.abs(measured - previous) < 1 ? previous : measured;
}
