// A faster drop-in for makefun-diff 1.0.0.
//
// The rule, from the competition's own statement: a text is cut into lines after
// every "\n" (a "\r" stays part of its line), and a last line without "\n" is a
// line too. Two lines are equal only when they are the same code units, the
// newline or its absence included. The edit script keeps the common prefix,
// then the common suffix of what is left; between them Myers's greedy search
// runs from the first lines, keeping on each diagonal the path that reaches
// furthest into the old text, and taking the deletion when a deletion and an
// insertion reach the same point. It never moves past either text's end, prunes
// no edge diagonal, and follows every run of equal lines as far as it goes; the
// first path to reach both ends is the script. The patch is a header line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then per hunk a
// "@ os ol ns nl" line and one line per covered line ("=" kept, "-" deleted,
// "+" inserted); each change run lists deletions before insertions and shows up
// to 3 kept lines before and after it, and two runs at most 6 kept lines apart
// share a hunk. A line that ends its text without a newline is written with
// one and followed by a line "%". Identical texts are the header alone.
//
// How this one is faster. The reference walks the search with a linked list of
// path objects, allocating a fresh object for every step on every diagonal.
// This one does the same search, with the same choices at every step, but on
// flat typed arrays: lines are interned to small integers once, so every
// comparison in the search is one integer compare; the furthest point of every
// diagonal at every depth is kept in one Int32Array per depth, and the script
// is recovered afterwards by walking that trace backwards, re-deriving each
// step from the same comparison the forward pass made. Nothing is allocated
// inside the search loop except the depth's own row. The patch is built from
// the recovered runs with the same hunk arithmetic as the reference.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function splitLines(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const cut = text.indexOf('\n', start);
    if (cut === -1) {
      if (start < text.length) lines.push(text.slice(start));
      return lines;
    }
    lines.push(text.slice(start, cut + 1));
    start = cut + 1;
  }
}

/**
 * One small integer per distinct line, shared by both texts, so equal lines
 * share an id and the search compares integers. Returns the two id arrays.
 */
function internLines(oldLines, newLines) {
  const ids = new Map();
  const a = new Int32Array(oldLines.length);
  const b = new Int32Array(newLines.length);
  let next = 0;
  for (let i = 0; i < oldLines.length; i++) {
    const line = oldLines[i];
    let id = ids.get(line);
    if (id === undefined) { id = next++; ids.set(line, id); }
    a[i] = id;
  }
  for (let i = 0; i < newLines.length; i++) {
    const line = newLines[i];
    let id = ids.get(line);
    if (id === undefined) { id = next++; ids.set(line, id); }
    b[i] = id;
  }
  return { a, b };
}

/**
 * The runs of the edit script of A into B, in order, each { kind, count }.
 * The forward pass is Myers's greedy search: at depth d, diagonal k holds the
 * furthest old-lines-consumed count any d-edit path reaches there, after
 * following equal lines as far as they go. A depth's row is kept, so the
 * script is recovered by walking back from the end and re-deriving, at each
 * depth, the same deletion-or-insertion choice the forward pass made.
 */
function myersRuns(A, B) {
  const n = A.length;
  const m = B.length;
  if (n === 0 && m === 0) return [];

  // The furthest point of every diagonal, one row per depth. Row d has d + 1
  // entries; entry j is diagonal k = -d + 2j. -1 means no path reaches there.
  const trace = [];

  // Depth 0: the origin, then the opening run of equal lines.
  let x = 0;
  let y = 0;
  while (x < n && y < m && A[x] === B[y]) { x++; y++; }
  const first = new Int32Array(1);
  first[0] = x;
  trace.push(first);
  let depth = -1;
  if (x === n && y === m) {
    depth = 0;
  } else {
    for (let d = 1; d <= n + m; d++) {
      const prev = trace[d - 1];
      const cur = new Int32Array(d + 1);
      trace.push(cur);
      for (let j = 0; j <= d; j++) {
        const k = -d + 2 * j;
        // A deletion comes from diagonal k - 1 (entry j - 1 of the last row),
        // an insertion from diagonal k + 1 (entry j). A move past either
        // text's end is no candidate at all.
        const delSrc = j >= 1 ? prev[j - 1] : -1;
        const insSrc = j <= d - 1 ? prev[j] : -1;
        const canDel = delSrc >= 0 && delSrc < n;
        const canIns = insSrc >= 0 && insSrc - (k + 1) < m;
        let xx;
        if (canDel && (!canIns || delSrc + 1 >= insSrc)) {
          xx = delSrc + 1; // deletion: one old line further, new count unchanged
        } else if (canIns) {
          xx = insSrc; // insertion: old count unchanged, one new line further
        } else {
          cur[j] = -1;
          continue;
        }
        let yy = xx - k;
        while (xx < n && yy < m && A[xx] === B[yy]) { xx++; yy++; }
        cur[j] = xx;
        if (xx === n && yy === m) { depth = d; break; }
      }
      if (depth >= 0) break;
    }
  }
  if (depth < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk back from the end. At each depth the step into it is re-derived from
  // the last row, exactly as the forward pass chose it, and the run of kept
  // lines between the step and the point is everything the forward snake
  // covered there. The step point comes from the trace, never from comparing
  // lines: a deleted or inserted line can happen to equal the line at the same
  // place in the other text, and walking back by comparison would overshoot
  // the step and move lines between the script and the snake.
  const runsRev = [];
  const pushRun = (kind, count) => {
    const last = runsRev[runsRev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runsRev.push({ kind, count });
  };
  x = n;
  y = m;
  let k = n - m;
  for (let d = depth; d >= 1; d--) {
    const prev = trace[d - 1];
    const j = (k + d) / 2;
    const delSrc = j >= 1 ? prev[j - 1] : -1;
    const insSrc = j <= d - 1 ? prev[j] : -1;
    const canDel = delSrc >= 0 && delSrc < n;
    const canIns = insSrc >= 0 && insSrc - (k + 1) < m;
    if (canDel && (!canIns || delSrc + 1 >= insSrc)) {
      const kept = x - (delSrc + 1);
      if (kept > 0) pushRun(KEEP, kept);
      pushRun(DELETE, 1);
      x = delSrc;
      y = delSrc - (k - 1);
      k = k - 1;
    } else {
      const kept = x - insSrc;
      if (kept > 0) pushRun(KEEP, kept);
      pushRun(INSERT, 1);
      x = insSrc;
      y = insSrc - (k + 1);
      k = k + 1;
    }
  }
  // The opening run, from the origin to where depth 0 stopped.
  if (x > 0) pushRun(KEEP, x);
  runsRev.reverse();
  return runsRev;
}

/** A line as the patch writes it: its op, the line, and "%" on a line of its own when it had no newline. */
function written(op, line, out) {
  if (line.endsWith('\n')) {
    out.push(op, line);
  } else {
    out.push(op, line, '\n%\n');
  }
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = splitLines(input.old);
  const b = splitLines(input.new);
  const n = a.length;
  const m = b.length;
  const { a: aIds, b: bIds } = internLines(a, b);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written('=', a[at], out);
      for (let i = 0; i < c.dels; i++) written('-', a[c.o + i], out);
      for (let i = 0; i < c.ins; i++) written('+', b[c.p + i], out);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written('=', a[at], out);
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
