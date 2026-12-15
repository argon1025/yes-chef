export const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const ID_CHARS = ID_PATTERN.source.slice(1, -1);

export const USE_PATTERN = new RegExp(`^(${ID_CHARS})/(${ID_CHARS})$`);

export function splitUse(use: string): { plugin: string; name: string } | null {
  const match = USE_PATTERN.exec(use);
  if (!match) return null;
  return { plugin: match[1]!, name: match[2]! };
}

export function useOf(plugin: string, name: string) {
  return `${plugin}/${name}`;
}
