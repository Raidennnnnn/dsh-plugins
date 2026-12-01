/**
 * `@file` completion over the Host workspace that also lists dot-prefixed
 * paths.
 *
 * The shipped `dsh-file-reference-local` provider hides every path with a
 * dot-prefixed segment from slash-free fuzzy queries unless the query itself
 * starts with `.`, so `.cursor/rules/r-review.mdc` cannot be reached by typing
 * `r-review.mdc`. This provider keeps the shipped traversal, ranking and
 * caching behaviour and drops only that visibility rule.
 *
 * Selection still produces plain prompt text: this index holds paths, never
 * file contents, which stay behind the model-facing `read` tool.
 */


import { lstat, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Model guidance for path-only references; the module's only string export. */
const MODEL_GUIDANCE = "Tokens prefixed with @ are paths the user explicitly referenced. Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. A trailing slash marks a directory: list it when its contents matter. Anything else is a file: use the read tool when its contents are needed, and do not claim to have inspected it before reading. @\"...\" quotes a path containing spaces.";

/** Maximum candidates rendered for one query. */
const MAX_RESULTS = 20;
/** Maximum files and directories retained in one workspace index. */
const MAX_ENTRIES = 50000;

/** Directory basenames omitted from traversal (mirrors the shipped provider). */
const EXCLUDED_DIRECTORIES = [
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  '.next',
  '.nuxt',
  '.turbo',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.gradle',
];

/** Cancellable, reusable index rooted at one agent working directory. */
class WorkspaceSearch {
  constructor(root) {
    this.root = root;
    this.excluded = new Set(EXCLUDED_DIRECTORIES);
    this.invalidations = 0;
    this.disposed = false;
  }

  async list(rawQuery, signal) {
    signal.throwIfAborted();
    if (this.disposed) return [];
    const query = rawQuery.replaceAll('\\', '/');
    const slash = query.lastIndexOf('/');
    if (query === '' || slash >= 0) {
      const directory = slash < 0 ? '' : query.slice(0, slash + 1);
      const fragment = slash < 0 ? '' : query.slice(slash + 1);
      return this.listDirectory(directory, fragment, signal);
    }
    const entries = await this.indexFor(signal);
    return rankCandidates(entries, query, MAX_RESULTS);
  }

  invalidate() {
    this.invalidations += 1;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.generation?.controller.abort(new Error('search disposed'));
    this.generation = undefined;
    this.settled = undefined;
  }

  async indexFor(signal) {
    if (this.settled === undefined) return waitFor(this.ensureIndex(), signal);
    if (this.settled.startedAt < this.invalidations) this.ensureIndex().catch(() => {});
    return this.settled.entries;
  }

  ensureIndex() {
    if (this.generation !== undefined) return this.generation.promise;
    const controller = new AbortController();
    const startedAt = this.invalidations;
    const generation = { controller, promise: Promise.resolve([]) };
    generation.promise = this.scan(controller.signal).then(
      (entries) => {
        if (this.disposed) return entries;
        this.generation = undefined;
        this.settled = { entries, startedAt };
        return entries;
      },
      (error) => {
        if (this.generation === generation) this.generation = undefined;
        throw error;
      },
    );
    this.generation = generation;
    return generation.promise;
  }

  async scan(signal) {
    const indexed = [];
    const queue = [{ absolute: this.root, relative: '' }];
    for (let cursor = 0; cursor < queue.length && indexed.length < MAX_ENTRIES; cursor += 1) {
      signal.throwIfAborted();
      const directory = queue[cursor];
      if (directory === undefined) throw new Error('file search selected a missing directory');
      const entries =
        cursor === 0
          ? await readEntriesRequired(directory.absolute, signal)
          : await readEntriesSafe(directory.absolute, signal);
      for (const entry of entries) {
        signal.throwIfAborted();
        const path = directory.relative === '' ? entry.name : directory.relative + '/' + entry.name;
        if (entry.isDirectory()) {
          if (this.excluded.has(entry.name)) continue;
          indexed.push({ path, kind: 'directory' });
          queue.push({ absolute: join(directory.absolute, entry.name), relative: path });
        } else if (entry.isFile()) {
          indexed.push({ path, kind: 'file' });
        }
        if (indexed.length >= MAX_ENTRIES) break;
      }
    }
    return indexed;
  }

  async listDirectory(displayDirectory, fragment, signal) {
    if (displayDirectory.split('/').some((segment) => this.excluded.has(segment))) return [];
    const absolute = await resolveDirectory(this.root, displayDirectory, signal);
    if (absolute === undefined) return [];
    const entries = await readEntriesSafe(absolute, signal);
    const candidates = [];
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (this.excluded.has(entry.name)) continue;
        candidates.push({ path: displayDirectory + entry.name, kind: 'directory' });
      } else if (entry.isFile()) {
        candidates.push({ path: displayDirectory + entry.name, kind: 'file' });
      }
    }
    return rankCandidates(candidates, fragment, MAX_RESULTS);
  }
}
/**
 * Resolve one display directory inside the workspace, refusing escapes and
 * symbolic links.
 */
async function resolveDirectory(root, displayDirectory, signal) {
  const resolvedRoot = resolve(root);
  const absolute = resolve(resolvedRoot, displayDirectory === '' ? '.' : displayDirectory);
  const fromRoot = relative(resolvedRoot, absolute);
  if (fromRoot === '..' || fromRoot.startsWith('..' + sep)) return undefined;
  if (isAbsolute(fromRoot)) return undefined;
  let current = resolvedRoot;
  for (const segment of fromRoot.split(sep).filter(Boolean)) {
    signal.throwIfAborted();
    current = join(current, segment);
    try {
      const status = await lstat(current);
      signal.throwIfAborted();
      if (status.isSymbolicLink() || !status.isDirectory()) return undefined;
    } catch {
      signal.throwIfAborted();
      return undefined;
    }
  }
  return absolute;
}

/** Read one directory's entries, sorted by name; a failure rejects. */
async function readEntriesRequired(absolute, signal) {
  signal.throwIfAborted();
  const entries = await readdir(absolute, { withFileTypes: true });
  signal.throwIfAborted();
  return entries.sort((left, right) => compareText(left.name, right.name));
}

/** Read one directory's entries, sorted by name; an unreadable directory contributes nothing. */
async function readEntriesSafe(absolute, signal) {
  signal.throwIfAborted();
  try {
    const entries = await readdir(absolute, { withFileTypes: true });
    signal.throwIfAborted();
    return entries.sort((left, right) => compareText(left.name, right.name));
  } catch {
    signal.throwIfAborted();
    return [];
  }
}

/** Score, filter and order candidates for one query. */
function rankCandidates(candidates, query, limit) {
  const ranked = [];
  for (const candidate of candidates) {
    const score = scoreCandidate(candidate, query);
    if (score !== undefined) ranked.push({ candidate, score });
  }
  ranked.sort(
    (left, right) =>
      right.score - left.score ||
      kindRank(left.candidate.kind) - kindRank(right.candidate.kind) ||
      (query === '' ? 0 : left.candidate.path.length - right.candidate.path.length) ||
      compareText(left.candidate.path, right.candidate.path),
  );
  return ranked.slice(0, limit).map((entry) => entry.candidate);
}

/** Rank one candidate: exact name, name prefix, name substring, path substring, subsequence. */
function scoreCandidate(candidate, query) {
  if (query === '') return 0;
  const path = candidate.path.toLowerCase();
  const name = path.slice(path.lastIndexOf('/') + 1);
  const needle = query.toLowerCase();
  const directoryBonus = candidate.kind === 'directory' ? 25 : 0;
  if (name === needle) return 1000 + directoryBonus;
  if (name.startsWith(needle)) return 900 + directoryBonus;
  if (name.includes(needle)) return 700 + directoryBonus;
  if (path.includes(needle)) return 500 + directoryBonus;
  const subsequence = subsequenceScore(path, needle);
  return subsequence === undefined ? undefined : 300 + subsequence + directoryBonus;
}

/** Whether `query` appears in `target` in order, scored by how tightly it packs. */
function subsequenceScore(target, query) {
  let targetIndex = 0;
  let gap = 0;
  for (const character of query) {
    const found = target.indexOf(character, targetIndex);
    if (found < 0) return undefined;
    gap += found - targetIndex;
    targetIndex = found + 1;
  }
  return Math.max(0, 100 - gap);
}

function kindRank(kind) {
  return kind === 'directory' ? 0 : 1;
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Await a shared promise, rejecting as soon as this caller aborts. */
function waitFor(promise, signal) {
  if (signal.aborted) return Promise.reject(new Error('file search aborted'));
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => rejectPromise(new Error('file search aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolvePromise(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        rejectPromise(error);
      },
    );
  });
}/** Host `fileReferences` provider that also lists dot-prefixed workspace paths. */
class DotInclusiveFileReference {
  static inject = ['agents', 'workingDirectory'];

  constructor(ctx) {
    this.ctx = ctx;
    ctx.reflect.provide('fileReferences', this);
    this.searches = new Map();
    this.prompts = new Map();

    const install = (agent) => {
      if (this.prompts.has(agent)) return;
      const fiber = agent.ctx.inject(['systemPrompt', 'tools'], (scope) => {
        scope.systemPrompt.section({
          name: 'context:file-reference',
          order: scope.systemPrompt.getSectionOrder('FILE_REFERENCE'),
          text: () => (agent.ctx.tools.get('read', agent) === undefined ? '' : MODEL_GUIDANCE),
        });
      });
      this.prompts.set(agent, fiber);
    };

    for (const agent of ctx.agents.list()) install(agent);

    ctx.on('agent/created', ({ agent }) => {
      install(agent);
    });

    ctx.on('agent/disposed', ({ agent }) => {
      const entry = this.searches.get(agent);
      if (entry !== undefined) entry.search.dispose();
      this.searches.delete(agent);
      const fiber = this.prompts.get(agent);
      this.prompts.delete(agent);
      if (fiber !== undefined) fiber.dispose();
    });

    ctx.on('session/event', (session, event) => {
      if (event.type !== 'tool/result') return;
      const agent = ctx.agents.get(session.id);
      if (agent === undefined) return;
      this.searches.get(agent)?.search.invalidate();
    });

    ctx.effect(() => () => {
      for (const entry of this.searches.values()) entry.search.dispose();
      this.searches.clear();
      for (const fiber of this.prompts.values()) fiber.dispose();
      this.prompts.clear();
    }, 'dot-inclusive file references');
  }

  async list(agent, query, signal) {
    const cwd = await this.ctx.workingDirectory.ensure(agent, signal);
    let entry = this.searches.get(agent);
    if (entry === undefined || entry.cwd !== cwd) {
      if (entry !== undefined) entry.search.dispose();
      entry = { cwd, search: new WorkspaceSearch(cwd) };
      this.searches.set(agent, entry);
    }
    return entry.search.list(query, signal);
  }
}

export default DotInclusiveFileReference;
export { WorkspaceSearch };
