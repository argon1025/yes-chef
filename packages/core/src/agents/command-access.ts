import { ID_PATTERN } from '@yes-chef/workflow';
import { nodeCli, RUN_KIND_ENV } from './node-cli.js';

export function nodeCommandAccess(args: string[], env: Record<string, string | undefined>) {
  const commands = env[RUN_KIND_ENV] === 'list' ? nodeCli.list : nodeCli.task;
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) args = ['help'];
  return commands.find(
    (entry) =>
      entry.args.length === args.length &&
      entry.args.every((part, i) => {
        if (part === '<command>') return commands.some(({ args: [name] }) => name === args[i]);
        if (part === '<node>') return ID_PATTERN.test(args[i]!);
        if (part === '<n>') return /^[1-9]\d*$/.test(args[i]!) && Number.isSafeInteger(Number(args[i]));
        return part === args[i];
      }),
  )?.access;
}
