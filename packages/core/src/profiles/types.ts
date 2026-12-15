import type { JsonObject, JsonSchema } from '../json.js';

export interface ProfileInput {
  plugin: string;
  type: string;
  name: string;
  values: JsonObject;
}
export type ProfilePatch = Partial<Pick<ProfileInput, 'name' | 'values'>>;
// Only fields exposed in the response are declared. Adding items present in the file does not propagate to the
// API.
export interface ProfileInfo extends ProfileInput {
  id: string;
  secrets: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SecretBox {
  readonly secure: boolean;
  encrypt(text: string): string;
  decrypt(sealed: string): string;
}
export class ProfileError extends Error {
  constructor(
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
    this.name = 'ProfileError';
  }
}

export interface ProfileStore {
  load(): Promise<void>;
  list(): ProfileInfo[];
  get(id: string): ProfileInfo | null;
  resolve(id: string): JsonObject | null;
  create(input: ProfileInput, schema: JsonSchema): Promise<ProfileInfo>;
  update(id: string, patch: ProfilePatch, schema: JsonSchema): Promise<ProfileInfo | null>;
  remove(id: string): Promise<void>;
}
