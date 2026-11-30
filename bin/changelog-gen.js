#!/usr/bin/env node
'use strict';

const { execSync } = require('child_process');
const path   = require('path');
const fs     = require('fs');

const VERSION = '1.0.1';

// ─── Conventional commit types → section labels ───────────────────────────────
const TYPE_MAP = {
  feat:     { label: '🚀 Features',           priority: 1 },
  fix:      { label: '🐛 Bug Fixes',           priority: 2 },
  perf:     { label: '⚡ Performance',          priority: 3 },
  refactor: { label: '♻️  Refactors',            priority: 4 },
  docs:     { label: '📚 Documentation',        priority: 5 },
  test:     { label: '🧪 Tests',                priority: 6 },
  chore:    { label: '🔧 Chores',               priority: 7 },
  build:    { label: '🏗️  Build',               priority: 8 },
  ci:       { label: '👷 CI',                   priority: 9 },
  style:    { label: '💄 Style',                priority: 10 },
  revert:   { label: '⏪ Reverts',              priority: 11 },
  other:    { label: '📦 Other',                priority: 99 },
};

// ─── ANSI ─────────────────────────────────────────────────────────────────────
const isTTY  = process.stdout.isTTY;
const c      = (code, t) => isTTY ? `\x1b[${code}m${t}\x1b[0m` : t;
const bold   = t => c('1', t);
const dim    = t => c('2', t);
const green  = t => c('32', t);
const yellow = t => c('33', t);
const cyan   = t => c('36', t);
const red    = t => c('31', t);

// ─── Git helpers ──────────────────────────────────────────────────────────────
function git(cwd, cmd) {
  try {
    return execSync(`git ${cmd}`, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return ''; }
}

function getLatestTag(repoDir) {
  return git(repoDir, 'describe --tags --abbrev=0') || '';
}

function getAllTags(repoDir) {
  const raw = git(repoDir, 'tag --sort=-version:refname');
  return raw ? raw.split('\n').filter(Boolean) : [];
}

function getCommits(repoDir, from, to = 'HEAD') {
  const range = from ? `${from}..${to}` : to;
  // Use ASCII record-separator (\x1e) between commits so multiline bodies don't corrupt parsing
  const raw   = git(repoDir, `log ${range} --no-merges --format="%x1e%H|||%s|||%an|||%ad" --date=short`);
  if (!raw) return [];
  return raw.split('\x1e').filter(Boolean).map(line => {
    const [hash, subject, author, date] = line.trim().split('|||');
    return { hash: (hash || '').slice(0, 7), subject: subject || '', author: author || '', date: date || '' };
  });
}

// ─── Parser ───────────────────────────────────────────────────────────────────
// Parses a conventional commit subject into { type, scope, breaking, description }
function parseCommit(subject) {
  // Conventional commit: type(scope)!: description
  const m = subject.match(/^(\w+)(?:\(([^)]+)\))?(!)?\s*:\s*(.+)$/);
  if (m) {
    return {
      type:        m[1].toLowerCase(),
      scope:       m[2] || '',
      breaking:    !!m[3],
      description: m[4],
    };
  }
  // Non-conventional: bucket into 'other'
  return { type: 'other', scope: '', breaking: false, description: subject };
}

// ─── Renderer ─────────────────────────────────────────────────────────────────
function renderMarkdown(version, date, commits, repoUrl) {
  const sections = {};
  const breaking = [];

  for (const commit of commits) {
    const parsed = parseCommit(commit.subject);
    const type   = TYPE_MAP[parsed.type] ? parsed.type : 'other';

    if (parsed.breaking) {
      breaking.push({ ...parsed, hash: commit.hash, author: commit.author });
    }

    if (!sections[type]) sections[type] = [];
    const scopeStr = parsed.scope ? `**${parsed.scope}:** ` : '';
    const hashLink = repoUrl
      ? `[\`${commit.hash}\`](${repoUrl}/commit/${commit.hash})`
      : `\`${commit.hash}\``;
    sections[type].push(`- ${scopeStr}${parsed.description} (${hashLink})`);
  }

  const lines = [];
  lines.push(`## [${version}] — ${date}`);
  lines.push('');

  if (breaking.length) {
    lines.push('### ⚠️  BREAKING CHANGES');
    lines.push('');
    for (const b of breaking)
      lines.push(`- **${b.scope ? b.scope + ': ' : ''}${b.description}**`);
    lines.push('');
  }

  const orderedTypes = Object.entries(TYPE_MAP)
    .sort(([, a], [, b]) => a.priority - b.priority)
    .map(([type]) => type);

  for (const type of orderedTypes) {
    if (!sections[type] || !sections[type].length) continue;
    lines.push(`### ${TYPE_MAP[type].label}`);
    lines.push('');
    lines.push(...sections[type]);
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

function getRepoUrl(repoDir) {
  const remote = git(repoDir, 'remote get-url origin');
  if (!remote) return '';
  // Convert SSH to HTTPS
  return remote
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/^git@gitlab\.com:/, 'https://gitlab.com/')
    .replace(/\.git$/, '');
}

// ─── CLI ──────────────────────────────────────────────────────────────────────
const args       = process.argv.slice(2);
const flags      = new Set(args.filter(a => a.startsWith('-')));
const positional = args.filter(a => !a.startsWith('-'));

function getFlag(name) {
  const idx = args.indexOf(name);
  return idx !== -1 ? args[idx + 1] : null;
}

if (flags.has('--version') || flags.has('-v')) {
  console.log(`changelog-gen v${VERSION}`);
  process.exit(0);
}

if (flags.has('--help') || flags.has('-h')) {
  console.log(`
${bold('changelog-gen')} — Zero-config changelog from git commits

${bold('USAGE')}
  changelog-gen [options]

${bold('OPTIONS')}
  --from <tag|hash>   Start from a specific tag or commit (default: latest tag)
  --to   <tag|hash>   End at a specific tag or commit (default: HEAD)
  --version-name <v>  Label for this release (default: Unreleased)
  --write             Prepend to CHANGELOG.md instead of printing to stdout
  --list-tags         Show all tags and exit
  --version           Show version
  --help              Show this help

${bold('EXAMPLES')}
  changelog-gen                        # since last tag → stdout
  changelog-gen --write                # prepend to CHANGELOG.md
  changelog-gen --from v1.0.0          # since v1.0.0
  changelog-gen --version-name 2.0.0   # label the release
  changelog-gen --from v1.0.0 --to v2.0.0

${bold('CONVENTIONAL COMMITS')}
  Parses types: feat, fix, perf, refactor, docs, test, chore, build, ci, style, revert
  Non-conventional commits go in the "Other" section.
  Commits with ! or BREAKING CHANGE in body get a separate breaking-changes section.
`);
  process.exit(0);
}

const repoDir     = process.cwd();
const fromTag     = getFlag('--from');
const toRef       = getFlag('--to') || 'HEAD';
const versionName = getFlag('--version-name') || 'Unreleased';
const doWrite     = flags.has('--write');
const listTags    = flags.has('--list-tags');

// Validate it's a git repo
if (!git(repoDir, 'rev-parse --git-dir')) {
  console.error(red('\nNot a git repository. Run this inside a git project.\n'));
  process.exit(1);
}

if (listTags) {
  const tags = getAllTags(repoDir);
  if (!tags.length) console.log(dim('\nNo tags found.\n'));
  else {
    console.log(`\n${bold('Tags')} (${tags.length}):\n`);
    tags.slice(0, 20).forEach(t => {
      const date = git(repoDir, `log -1 --format="%ad" --date=short ${t}`);
      console.log(`  ${cyan(t.padEnd(20))} ${dim(date)}`);
    });
    if (tags.length > 20) console.log(dim(`  … and ${tags.length - 20} more`));
    console.log();
  }
  process.exit(0);
}

// Determine from ref
const from = fromTag || getLatestTag(repoDir);
if (!from) {
  console.log(yellow('\nNo tags found — generating changelog for all commits.\n'));
}

const commits = getCommits(repoDir, from, toRef);

if (!commits.length) {
  console.log(dim(`\nNo commits found between ${from || 'beginning'} and ${toRef}.\n`));
  process.exit(0);
}

const repoUrl = getRepoUrl(repoDir);
const today   = new Date().toISOString().slice(0, 10);
const output  = renderMarkdown(versionName, today, commits, repoUrl);

if (doWrite) {
  const changelogPath = path.join(repoDir, 'CHANGELOG.md');
  const header = `# Changelog\n\nAll notable changes to this project will be documented here.\n\n`;

  let existing = '';
  if (fs.existsSync(changelogPath)) {
    existing = fs.readFileSync(changelogPath, 'utf8');
    // Strip the header if it exists so we don't duplicate it
    existing = existing.replace(/^# Changelog\n[\s\S]*?\n\n/, '');
  }

  fs.writeFileSync(changelogPath, header + output + '\n' + existing);
  console.log(green(`✓ CHANGELOG.md updated`));
  console.log(dim(`  ${commits.length} commit(s) · ${changelogPath}`));
  console.log(dim(`  From: ${from || 'beginning'}  →  ${toRef}\n`));
} else {
  // Print to stdout — strip emoji if not TTY for pipe-friendliness
  process.stdout.write(output);
  if (isTTY) {
    console.error(dim(`\n— ${commits.length} commit(s) · from: ${from || 'beginning'} → ${toRef}`));
    console.error(dim(`— Run with --write to update CHANGELOG.md\n`));
  }
}
