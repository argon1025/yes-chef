import { nodeCommandAccess } from '../command-access.js';

/**
 * `yes-chef done <<'TAG'`, body, `TAG`. Only tags enclosed in quotes are accepted. If no quotes are present, the
 * shell executes the body's `$( )`.
 */
const HEREDOC = /^yes-chef done[ \t]*<<[ \t]*(['"])([A-Za-z_][A-Za-z0-9_]*)\1[ \t]*\n(?:([\s\S]*)\n)?\2$/;

function commandOf(tool: string, input: unknown) {
  const command = (input as { command?: unknown } | null)?.command;
  return tool === 'Bash' && typeof command === 'string' ? command.trim() : '';
}

function singleHeredoc(pattern: RegExp, text: string) {
  const match = pattern.exec(text);
  if (!match) return false;
  const [, , tag, body = ''] = match;
  // If a delimiter appears in the middle, the line after it is a separate command.
  return !body.split('\n').includes(tag!);
}

/** Accept only standalone commands and a single quoted heredoc for result submission. */
export function nodeAccess(tool: string, input: unknown, env: Record<string, string>) {
  const text = commandOf(tool, input);
  if (singleHeredoc(HEREDOC, text)) return 'declare';
  const [program, ...args] = text.split(/[ \t]+/);
  if (program === 'yes-chef') return nodeCommandAccess(args, env);
}

/**
 * Characters without quotes, text in single quotes, and text in large quotes that the shell does not expand are
 * joined into a single argument. Spaces, `;`, `&`, `|`, `<`, `>`, `$`, backticks, parentheses, backslashes, glob
 * patterns, and `~`, `#` cannot appear outside of quotes. Characters outside quotes are matched one by one.
 * Nesting one loop inside another can cause exponential backtracking in long commands.
 */
const WORD = `(?:[A-Za-z0-9_@%+=:,./-]|'[^'\\n]*'|"[^"$\`\\\\!\\n]*")+`;
const CLI_CALL = `yes-chef(?:[ \\t]+${WORD})*`;

const CLI_PLAIN = new RegExp(`^${CLI_CALL}$`);
const CLI_FILE = new RegExp(`^${CLI_CALL}[ \\t]*<[ \\t]*${WORD}$`);
const CLI_HEREDOC = new RegExp(
  `^${CLI_CALL}[ \\t]*<<[ \\t]*(['"])([A-Za-z_][A-Za-z0-9_]*)\\1[ \\t]*\\n(?:([\\s\\S]*)\\n)?\\2$`,
);

// The assistant can also read standard input from a file or a quoted heredoc, but only in a standalone yes-chef
// command.
export function isCliCall(tool: string, input: unknown) {
  const text = commandOf(tool, input);
  return CLI_PLAIN.test(text) || CLI_FILE.test(text) || singleHeredoc(CLI_HEREDOC, text);
}
