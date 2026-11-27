# Diff Speed — a faster drop-in for makefun-diff 1.0.0

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/riskiozora12/makefun-diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/riskiozora12/makefun-diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A drop-in replacement for **makefun-diff 1.0.0** that returns byte-identical
patches, faster. `solve.js` exports `run(input)`; `main.ts` is the kit's
own harness driver, kept as shipped — it reads every case from
`/input/cases.json`, answers each one alone with `run`, and writes
`/output/answers.json`.

## How it works

The same search as the reference, on flat typed arrays:

- Lines are split with `indexOf` / `slice` (no template-literal rebuild) and
  interned once into small integers through a shared `Map`, so every search
  comparison is one integer compare.
- The common prefix and suffix are trimmed on the id arrays before the
  search, exactly as the reference does.
- Myers's greedy search keeps, per depth, one `Int32Array` row holding the
  furthest old-lines-consumed count of every diagonal (entry `j` is diagonal
  `k = -d + 2j`, `-1` means no path). Same diagonal order, same candidate
  choice and guards, same snake, same termination as the reference — and
  when a deletion and an insertion reach the same point, the deletion wins,
  as the reference does. No edge diagonal is pruned.
- The script is recovered by walking the trace backwards. Each step point
  is re-derived from the trace rows, never by comparing lines: a deleted or
  inserted line can happen to equal the line at the same place in the other
  text, and walking back by comparison would overshoot the step and move
  lines between the script and the snake.
- The patch is built with the same hunk arithmetic as the reference
  (context 3, hunks merge when at most 6 kept lines apart), emitting op and
  line as separate pieces into one array joined once. A line ending its text
  with no newline is written with one and followed by a `%` line.

No dependencies, no native code, no caching between cases — each case is
answered alone from its own input.

## Measured speed

On this machine (Node 24.22.1, practice set of 4 cases, ~0.84–1.24M chars
each, ~21.5k–31.8k lines):

| | total for 4 cases |
|---|---|
| makefun-diff 1.0.0 (house baseline) | ~1,250–1,440 ms |
| this entry | ~370–490 ms |

About **3.3× faster** than the baseline, steady state. The answers are
byte-identical to the baseline on all 4 practice cases, on 1,204 randomized
and edge-case inputs (empty texts, missing trailing newlines, CRLF, blank
lines, reordered and repeated lines, tiny alphabets), and on 3 large
randomized cases (~20k lines each).

Honest note: the live leaderboard for this bounty is dominated by
WASM/SIMD entries at under 20 ms for the practice set, so this pure-JavaScript
entry is not expected to place in the paid top 10. It is a correct,
well-tested, materially faster drop-in.

## Run it

```sh
node main.ts
```

`main.ts` sets V8 `--no-incremental-marking` before importing `solve.js`
(the baseline runs under the same flag). Outside a container,
`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` stand in for `/input` and
`/output`.

## Links

- Bounty: https://make.fun/bounty/diff-speed-01-run-20261126
- Try make.fun: https://make.fun/?ref=wt28nn7m
