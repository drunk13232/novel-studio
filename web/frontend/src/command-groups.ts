// Preserve first occurrence, group order, and the user's recent-command order.
export function indexCommands<T extends {id: string; group: string}>(rows: T[], recent: readonly string[]) {
  const byId = new Map<string, T>();
  const groups = new Map<string, T[]>();
  const recentIds = new Set(recent);
  const recentRows: T[] = [];
  groups.set('最近使用', recentRows);
  for (const row of rows) {
    const {id} = row;
    if (byId.has(id)) continue;
    byId.set(id, row);
    let group = groups.get(row.group);
    if (!group) {
      group = [];
      groups.set(row.group, group);
    }
    if (!recentIds.has(id)) group.push(row);
  }
  for (const id of recentIds) {
    const row = byId.get(id);
    if (row) recentRows.push(row);
  }
  return {groups, byId};
}
