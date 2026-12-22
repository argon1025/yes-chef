export function withQuery(path: string, query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

/** `path` is relative to the workspace of the task or conversation. */
export function workspaceFileUrl(owner: 'tasks' | 'chats', id: string, path: string, download = false) {
  return withQuery(`/api/${owner}/${encodeURIComponent(id)}/workspace/file`, {
    path,
    download: download ? '1' : undefined,
  });
}

export const pluginIconUrl = (id: string, part: { node?: string; source?: string } = {}): string =>
  withQuery(`/api/plugins/${encodeURIComponent(id)}/icon`, { node: part.node, source: part.source });
