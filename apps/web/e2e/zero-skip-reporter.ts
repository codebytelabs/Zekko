// SPDX-License-Identifier: MIT OR Apache-2.0
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';

interface RecordedOutcome {
  title: string;
  file: string;
  project: string;
  status: TestResult['status'];
  durationMs: number;
  allowSkipReason: string | null;
  matrixIds: string[];
  errorMessage: string | null;
}

const MATRIX_ID_RE = /\b(?:FE-E-\d{2}|LIVE-\d{2}|BE-\d{2}|FE-U-\d{2})\b/g;

function extractMatrixIds(title: string): string[] {
  const matches = title.match(MATRIX_ID_RE);
  if (!matches) return [];
  return Array.from(new Set(matches));
}

function getAllowSkipReason(test: TestCase): string | null {
  for (const annotation of test.annotations) {
    if (annotation.type === 'allow-skip') {
      return annotation.description?.trim() || 'explicitly documented skip';
    }
  }
  return null;
}

/**
 * Custom Playwright reporter enforcing zero unexpected skips (LIVE-05).
 * Any skipped test without an explicit `allow-skip` annotation fails the run.
 */
class ZeroSkipReporter implements Reporter {
  private outcomes: RecordedOutcome[] = [];
  private totalDiscovered = 0;

  onBegin(_config: FullConfig, suite: Suite): void {
    this.totalDiscovered = suite.allTests().length;
    this.outcomes = [];
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const project = test.parent.project()?.name ?? 'default';
    const allowSkipReason = getAllowSkipReason(test);
    const firstError = result.errors[0]?.message ?? null;

    // Replace previous retry outcome for the same test + project
    this.outcomes = this.outcomes.filter(
      (item) => !(item.project === project && item.title === test.title && item.file === test.location.file)
    );

    this.outcomes.push({
      title: test.title,
      file: test.location.file,
      project,
      status: result.status,
      durationMs: result.duration,
      allowSkipReason,
      matrixIds: extractMatrixIds(test.title),
      errorMessage: firstError,
    });
  }

  onEnd(result: FullResult): void {
    const unexpectedSkips = this.outcomes.filter(
      (o) => o.status === 'skipped' && o.allowSkipReason === null
    );
    const allowedSkips = this.outcomes.filter(
      (o) => o.status === 'skipped' && o.allowSkipReason !== null
    );
    const failures = this.outcomes.filter(
      (o) => o.status === 'failed' || o.status === 'timedOut' || o.status === 'interrupted'
    );
    const passed = this.outcomes.filter((o) => o.status === 'passed');

    const lines: string[] = [];
    lines.push('');
    lines.push('=== Zekko QA Matrix Summary ===');
    lines.push(
      `Discovered: ${this.totalDiscovered} | Passed: ${passed.length} | Failed: ${failures.length} | Allowed skips: ${allowedSkips.length} | Unexpected skips: ${unexpectedSkips.length}`
    );

    const matrixStatus = new Map<string, { pass: number; fail: number; skip: number; unexpectedSkip: number }>();
    for (const outcome of this.outcomes) {
      for (const id of outcome.matrixIds) {
        const entry = matrixStatus.get(id) ?? { pass: 0, fail: 0, skip: 0, unexpectedSkip: 0 };
        if (outcome.status === 'passed') {
          entry.pass += 1;
        } else if (outcome.status === 'skipped') {
          if (outcome.allowSkipReason !== null) {
            entry.skip += 1;
          } else {
            entry.unexpectedSkip += 1;
          }
        } else {
          entry.fail += 1;
        }
        matrixStatus.set(id, entry);
      }
    }

    if (matrixStatus.size > 0) {
      const sortedIds = Array.from(matrixStatus.keys()).sort();
      lines.push('');
      lines.push('ID        | Result | Details');
      lines.push('----------+--------+-----------------------------------------');
      for (const id of sortedIds) {
        const entry = matrixStatus.get(id);
        if (!entry) continue;
        const label =
          entry.fail > 0 || entry.unexpectedSkip > 0
            ? 'FAIL  '
            : entry.pass > 0
              ? 'PASS  '
              : 'SKIP  ';
        lines.push(
          `${id.padEnd(9)} | ${label} | pass=${entry.pass} fail=${entry.fail} allowed_skip=${entry.skip} bad_skip=${entry.unexpectedSkip}`
        );
      }
    }

    if (allowedSkips.length > 0) {
      lines.push('');
      lines.push('Allowed skips:');
      for (const s of allowedSkips) {
        lines.push(`  - [${s.project}] ${s.title} (${s.allowSkipReason ?? 'documented'})`);
      }
    }

    if (unexpectedSkips.length > 0) {
      lines.push('');
      lines.push('FAIL: Unexpected skipped tests detected (zero-skip policy):');
      for (const s of unexpectedSkips) {
        lines.push(`  - [${s.project}] ${s.title}`);
      }
    }

    if (this.outcomes.length === 0 && result.status !== 'passed') {
      lines.push(`Run status: ${result.status}`);
    }

    process.stdout.write(`${lines.join('\n')}\n`);

    if (unexpectedSkips.length > 0) {
      process.exitCode = 1;
    }
  }
}

export default ZeroSkipReporter;
