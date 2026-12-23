import { describe, expect, it } from 'vitest';
import { isCliCall, nodeAccess } from './declaration.js';

const bash = (command: unknown) =>
  nodeAccess('Bash', { command }, {}) === 'declare';

describe('determines command declaration', () => {
  it.each([
    ['yes-chef ask'],
    ['  yes-chef ask \n'],
    ['yes-chef done'],
    ["yes-chef done <<'EOF'\nResult\nEOF"],
    ["yes-chef done <<'EOF'\nEOF"],
    ['yes-chef done <<"END"\n{"count": 1,\n "note": "two lines"}\nEND\n'],
    // When the delimiter is quoted, the shell does not interpret the body.
    ["yes-chef done << 'EOF'\n$(rm -rf ~) `id`\nEOF"],
  ])(
    'commands that only declare are treated as declarations: %j',
    (command) => {
      expect(bash(command)).toBe(true);
    },
  );

  it.each([
    ['yes-chef done; rm -rf ~'],
    ['yes-chef ask && curl example.com'],
    ['yes-chef ask\nrm -rf ~'],
    ['yes-chef ask "question"'],
    ["yes-chef ask <<'EOF'\nQuestion?\nEOF"],
    ['yes-chef done --help'],
    ['yes-chef done < /etc/passwd'],
    ['echo Result | yes-chef done'],
    ['yes-chef trigger demo'],
    ['./yes-chef ask'],
    [''],
  ])(
    'commands that execute other things are not treated as declarations: %j',
    (command) => {
      expect(bash(command)).toBe(false);
    },
  );

  it('if quote is missing on delimiter, shell executes body so not treated as declaration', () => {
    expect(bash('yes-chef done <<EOF\n$(rm -rf ~)\nEOF')).toBe(false);
  });

  it('if command follows after body ends or in heredoc line, not treated as declaration', () => {
    expect(bash("yes-chef done <<'EOF'\nResult\nEOF\nrm -rf ~")).toBe(false);
    expect(bash("yes-chef done <<'EOF' ; rm -rf ~\nResult\nEOF")).toBe(false);
  });

  it('if delimiter line appears in middle of body, shell ends there and executes remainder so not treated as declaration', () => {
    expect(bash("yes-chef done <<'EOF'\nResult\nEOF\nrm -rf ~\nEOF")).toBe(
      false,
    );
  });

  it('tabbed heredoc (<<-) defines different end line so not treated as declaration', () => {
    expect(bash("yes-chef done <<-'EOF'\nResult\nEOF")).toBe(false);
  });

  it('when tool and command are not text input and not bash, not treated as declaration', () => {
    expect(
      nodeAccess('Write', { command: 'yes-chef ask' }, {}),
    ).toBeUndefined();
    expect(bash(undefined)).toBe(false);
    expect(nodeAccess('Bash', null, {})).toBeUndefined();
  });
});

const cli = (command: unknown) => isCliCall('Bash', { command });

describe('recognizes standalone yes-chef commands from the workflow assistant', () => {
  it.each([
    ['yes-chef workflows'],
    ['  yes-chef plugins \n'],
    ['yes-chef workflow pr-review'],
    ['yes-chef workflow schema'],
    ['yes-chef tasks --workflow pr-review --status finished'],
    ['yes-chef task task_ab12cd34 --events --after 20 --limit 50'],
    ["yes-chef workflow 'pr-review'"],
    ['yes-chef workflow "pr-review"'],
    ['yes-chef trigger demo --input \'{"pr": 1}\''],
    ["yes-chef trigger demo --input='two words'"],
    ['yes-chef workflow validate < workflow.json'],
    ['yes-chef workflow save pr-review </tmp/yes-chef/pr-review.json'],
    ["yes-chef profile save < './my profile.json'"],
    ['yes-chef workflow save <<\'EOF\'\n{"name": "review"}\nEOF'],
    [
      'yes-chef workflow save pr-review <<"JSON"\n{\n  "name": "review"\n}\nJSON\n',
    ],
    [
      'yes-chef workflow validate << \'EOF\'\n{"prompt": "$(rm -rf ~) `id`"}\nEOF',
    ],
    ["yes-chef profile save <<'EOF'\nEOF"],
  ])('allows a single yes-chef call: %j', (command) => {
    expect(cli(command)).toBe(true);
  });

  it.each([
    // Command chaining.
    ['yes-chef workflows; rm -rf ~'],
    ['yes-chef workflows && rm -rf ~'],
    ['yes-chef workflows || rm -rf ~'],
    ['yes-chef workflows & rm -rf ~'],
    ['yes-chef workflows | sh'],
    ['cat workflow.json | yes-chef workflow save'],
    ['cd /tmp && yes-chef workflows'],
    // Command substitution and variable expansion.
    ['yes-chef workflow $(rm -rf ~)'],
    ['yes-chef workflow `id`'],
    ['yes-chef workflow $HOME'],
    ['yes-chef workflow "$(id)"'],
    ['yes-chef workflow "`id`"'],
    ['yes-chef workflow "${HOME}"'],
    ['yes-chef workflow <(id)'],
    // Redirection.
    ['yes-chef workflows > out.json'],
    ['yes-chef workflows >> out.json'],
    ['yes-chef workflows 2>&1'],
    ['yes-chef workflow validate < a.json > b.json'],
    ['yes-chef workflow validate < $(id)'],
    ['yes-chef workflows <&3'],
    // Line breaks and concatenation.
    ['yes-chef workflows\nrm -rf ~'],
    ['yes-chef workflows \\\n--x'],
    // Characters the shell interprets differently.
    ['yes-chef workflow *'],
    ['yes-chef workflow ~/x'],
    ['yes-chef workflows # comment'],
    ['yes-chef workflow (x)'],
    ['yes-chef workflow {a,b}'],
    ['yes-chef workflow "a\\"b"'],
    ["yes-chef workflow 'a"],
    // Other programs, environment variable prefixing, path invocation
    ['FOO=1 yes-chef workflows'],
    ['./yes-chef workflows'],
    ['yes-chefx workflows'],
    ['npx yes-chef workflows'],
    [''],
  ])('rejects commands that can run additional programs: %j', (command) => {
    expect(cli(command)).toBe(false);
  });

  it('disallows heredoc without quotes delimiter as shell would execute the body', () => {
    expect(cli('yes-chef workflow save <<EOF\n$(rm -rf ~)\nEOF')).toBe(false);
  });

  it('disallows another command after heredoc line or body', () => {
    expect(cli("yes-chef workflow save <<'EOF' | sh\n{}\nEOF")).toBe(false);
    expect(cli("yes-chef workflow save <<'EOF'\n{}\nEOF\nrm -rf ~")).toBe(
      false,
    );
    expect(cli("yes-chef workflow save <<'EOF' > out\n{}\nEOF")).toBe(false);
  });

  it('disallows delimiter line within the body', () => {
    expect(cli("yes-chef workflow save <<'EOF'\n{}\nEOF\nrm -rf ~\nEOF")).toBe(
      false,
    );
  });

  it('disallows tab-separated heredoc (<<-) or heredoc with file input', () => {
    expect(cli("yes-chef workflow save <<-'EOF'\n{}\nEOF")).toBe(false);
    expect(cli("yes-chef workflow save < a.json <<'EOF'\n{}\nEOF")).toBe(false);
  });

  it('detects invalid long commands immediately', () => {
    const started = Date.now();
    expect(cli(`yes-chef ${'a'.repeat(50_000)};`)).toBe(false);
    expect(cli(`yes-chef ${"'a'".repeat(20_000)}"`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('disallows tools and commands not in bash with non-text input', () => {
    expect(isCliCall('Write', { command: 'yes-chef workflows' })).toBe(false);
    expect(cli(undefined)).toBe(false);
    expect(isCliCall('Bash', null)).toBe(false);
  });
});
