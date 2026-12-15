import { passwordProperties } from '../../plugins/model';
import type { JsonSchema, JsonValue, PluginInfo, PluginProfileType, ProfileInfo } from '@yes-chef/core/api';

interface ProfileGroups {
  types: { type: PluginProfileType; profiles: ProfileInfo[] }[];
  unknown: ProfileInfo[];
}

export function groupProfiles(plugin: PluginInfo, profiles: readonly ProfileInfo[]): ProfileGroups {
  const own = profiles.filter((profile) => profile.plugin === plugin.id);
  const byType = Map.groupBy(own, (profile) => profile.type);
  const declared = new Set(plugin.profiles.map((type) => type.name));
  return {
    types: plugin.profiles.map((type) => ({ type, profiles: byType.get(type.name) ?? [] })),
    unknown: own.filter((profile) => !declared.has(profile.type)),
  };
}

export const SUMMARY_LIMIT = 40;

/** A segment of the summary. Secret fields appear with only a name and no value. */
type SummaryPart = { key: string; secret: true } | { key: string; secret: false; value: string; full: string };

function valueText(value: JsonValue): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function shorten(text: string): string {
  const chars = [...text];
  return chars.length > SUMMARY_LIMIT ? `${chars.slice(0, SUMMARY_LIMIT - 1).join('')}…` : text;
}

/**
 * Summary of profile values in the form "name: value". Secrets show only their names. A field that the current schema
 * marks as secret stays hidden even if its value arrives as regular data.
 */
export function profileSummary(profile: ProfileInfo, schema?: JsonSchema): SummaryPart[] {
  const hidden = new Set([...profile.secrets, ...passwordProperties(schema)]);
  const parts: SummaryPart[] = Object.entries(profile.values).map(([key, value]) => {
    if (hidden.has(key)) return { key, secret: true };
    const full = valueText(value);
    return { key, secret: false, value: shorten(full), full };
  });
  const listed = new Set(parts.map((part) => part.key));
  for (const key of profile.secrets) {
    if (!listed.has(key)) parts.push({ key, secret: true });
  }
  return parts;
}
