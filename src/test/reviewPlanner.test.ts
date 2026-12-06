import * as assert from 'assert';
import { formatReviewPlan, planReview } from '../planner';

suite('F-057 Adaptive Review Planner Test Suite', () => {
	test('small low-risk diffs stay fast', () => {
		const plan = planReview({
			diff: '+++ b/src/readme.ts\n+const value = 1;\n',
			files: ['src/readme.ts'],
			languages: ['typescript'],
			activeProfile: 'general',
		});
		assert.strictEqual(plan.riskLevel, 'low');
		assert.strictEqual(plan.mode, 'fast');
		assert.strictEqual(plan.recommendedProfile, 'general');
		assert.strictEqual(plan.dependencyScan, false);
	});

	test('security-sensitive files recommend the security profile', () => {
		const plan = planReview({
			diff: '+++ b/src/auth/session.ts\n+const token = sign(payload);\n',
			files: ['src/auth/session.ts'],
			languages: ['typescript'],
			activeProfile: 'general',
		});
		assert.strictEqual(plan.recommendedProfile, 'security');
		assert.ok(plan.riskScore >= 25);
		assert.ok(plan.reasons.some(reason => reason.includes('Security-sensitive')));
	});

	test('dependency manifests enable dependency scanning', () => {
		const plan = planReview({
			diff: '+++ b/package.json\n+  "left-pad": "1.3.0"\n',
			files: ['package.json'],
			languages: ['json'],
			activeProfile: 'general',
		});
		assert.strictEqual(plan.dependencyScan, true);
		assert.ok(plan.riskScore >= 25);
	});

	test('historical hotspots raise risk and agentic mode', () => {
		const plan = planReview({
			diff: '+++ b/src/billing/charge.ts\n+await charge(customer);\n',
			files: ['src/billing/charge.ts'],
			languages: ['typescript'],
			activeProfile: 'general',
			historicalHotspots: ['src/billing/charge.ts'],
		});
		assert.notStrictEqual(plan.riskLevel, 'low');
		assert.ok(plan.reasons.some(reason => reason.includes('hotspot')));
	});

	test('formats a readable plan report', () => {
		const plan = planReview({
			diff: '+++ b/src/auth/login.ts\n+verifyPassword();\n',
			files: ['src/auth/login.ts'],
			languages: ['typescript'],
			activeProfile: 'general',
		});
		const report = formatReviewPlan(plan);
		assert.match(report, /Adaptive Review Plan/);
		assert.match(report, /security/);
		assert.match(report, /Why/);
	});
});
