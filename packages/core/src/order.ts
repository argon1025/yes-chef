type Created = { createdAt: string; id: string };

export function byRecentChat(a: Created & { updatedAt: string }, b: typeof a): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
  return byCreation(b, a);
}

export function byCreation(a: Created, b: typeof a) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}
