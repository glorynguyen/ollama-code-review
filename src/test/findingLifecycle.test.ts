import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ReviewFinding } from '../github/commentMapper';
import {
	FindingLifecycleStore,
	createEmptyLifecycleState,
	fingerprintFinding,
	reconcileFindingLifecycle,
} from '../reviewFindings';

function finding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
	return {
		severity: 'high',
		message: 'SQL injection in query builder',
		file: 'src/db.ts',
		line: 10,
		...overrides,
	};
}

suite('F-055 Finding Lifecycle Test Suite', () => {
	test('fingerprints are stable across line shifts and severity labels', () => {
		const first = fingerprintFinding(finding({ severity: 'high', message: 'High: SQL injection in query builder', line: 4 }));
		const second = fingerprintFinding(finding({ severity: 'critical', message: 'SQL injection in query builder at src/db.ts:14', line: 14 }));
		assert.strictEqual(first, second);
	});

	test('new findings become recurring on the next review', () => {
		const first = reconcileFindingLifecycle([finding()], createEmptyLifecycleState(), new Date('2026-01-01T00:00:00Z'));
		assert.strictEqual(first.newCount, 1);
		assert.strictEqual(first.recurringCount, 0);
		assert.strictEqual(first.infos.get(fingerprintFinding(finding()))?.status, 'new');

		const second = reconcileFindingLifecycle([finding({ line: 12 })], first.state, new Date('2026-01-02T00:00:00Z'));
		assert.strictEqual(second.newCount, 0);
		assert.strictEqual(second.recurringCount, 1);
		assert.strictEqual(second.infos.get(fingerprintFinding(finding()))?.status, 'recurring');
	});

	test('missing findings are marked resolved once', () => {
		const first = reconcileFindingLifecycle([finding()], createEmptyLifecycleState(), new Date('2026-01-01T00:00:00Z'));
		const second = reconcileFindingLifecycle([], first.state, new Date('2026-01-02T00:00:00Z'));
		assert.strictEqual(second.resolvedCount, 1);
		assert.strictEqual(second.resolved[0].file, 'src/db.ts');

		const third = reconcileFindingLifecycle([], second.state, new Date('2026-01-03T00:00:00Z'));
		assert.strictEqual(third.resolvedCount, 0);
	});

	test('suppressed findings stay hidden until expiry, then recur', () => {
		const first = reconcileFindingLifecycle([finding()], createEmptyLifecycleState(), new Date('2026-01-01T00:00:00Z'));
		const state = first.state;
		const fp = fingerprintFinding(finding());
		state.records[fp] = {
			...state.records[fp],
			status: 'suppressed',
			dismissReason: 'accepted-risk',
			expiresAt: '2026-02-01T00:00:00Z',
		};

		const hidden = reconcileFindingLifecycle([finding()], state, new Date('2026-01-15T00:00:00Z'));
		assert.strictEqual(hidden.suppressedCount, 1);
		assert.strictEqual(hidden.visibleFindings.length, 0);

		const expired = reconcileFindingLifecycle([finding()], hidden.state, new Date('2026-03-01T00:00:00Z'));
		assert.strictEqual(expired.suppressedCount, 0);
		assert.strictEqual(expired.recurringCount, 1);
		assert.strictEqual(expired.visibleFindings.length, 1);
	});

	test('store persists suppressions and exports a baseline', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-lifecycle-'));
		try {
			const store = new FindingLifecycleStore(dir);
			store.reconcile([finding()], new Date('2026-01-01T00:00:00Z'));
			store.suppress(finding(), 'false-positive', 'Framework escapes this value', '2026-12-31T00:00:00Z');

			const reloaded = new FindingLifecycleStore(dir);
			const baseline = reloaded.exportBaseline();
			assert.strictEqual(baseline.findings.length, 1);
			assert.strictEqual(baseline.findings[0].reason, 'false-positive');
			assert.match(baseline.findings[0].message, /SQL injection/);

			const result = reloaded.reconcile([finding()], new Date('2026-02-01T00:00:00Z'));
			assert.strictEqual(result.suppressedCount, 1);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
