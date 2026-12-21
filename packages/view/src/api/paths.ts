export function withQuery(path: string, query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

export function taskFileUrl(task: string, run: string, fileID: string, download = false) {
  const path = `/api/tasks/${encodeURIComponent(task)}/runs/${encodeURIComponent(run)}/files/${encodeURIComponent(fileID)}`;
  return download ? path + '?download=1' : path;
}

export const pluginIconUrl = (id: string, part: { node?: string; source?: string } = {}): string =>
  withQuery(`/api/plugins/${encodeURIComponent(id)}/icon`, { node: part.node, source: part.source });
