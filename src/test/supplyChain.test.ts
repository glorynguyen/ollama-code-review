import * as assert from 'assert';
import { reviewDependencyRisks } from '../dependencyReview';
import { buildCycloneDx, findLicenseViolations, parsePackageLock } from '../supplyChain';

const dependencyDiff = [
	'diff --git a/package.json b/package.json',
	'--- a/package.json',
	'+++ b/package.json',
	'@@ -3,3 +3,4 @@',
	'   "dependencies": {',
	'+    "lodash": "4.17.20",',
	'     "zod": "3.0.0"',
	'   }',
].join('\n');

const lockfile = JSON.stringify({
	name: 'demo-app',
	version: '1.0.0',
	lockfileVersion: 3,
	packages: {
		'': { name: 'demo-app', version: '1.0.0' },
		'node_modules/lodash': { version: '4.17.20', license: 'MIT' },
		'node_modules/gpl-lib': { version: '2.1.0', license: 'GPL-3.0' },
		'node_modules/@scope/pkg': { version: '1.2.3', license: 'Apache-2.0' },
	},
});

suite('F-058 Supply Chain Review Test Suite', () => {
	test('parses package-lock v3 components and licenses', () => {
		const components = parsePackageLock(lockfile);
		assert.strictEqual(components.length, 3);
		assert.deepStrictEqual(components.map(component => component.name).sort(), ['@scope/pkg', 'gpl-lib', 'lodash']);
		const lodash = components.find(component => component.name === 'lodash');
		assert.strictEqual(lodash?.license, 'MIT');
	});

	test('parses package-lock v1 dependency trees', () => {
		const components = parsePackageLock(JSON.stringify({
			lockfileVersion: 1,
			dependencies: {
				parent: {
					version: '1.0.0',
					license: 'MIT',
					dependencies: {
						child: { version: '2.0.0', license: 'BSD-3-Clause' },
					},
				},
			},
		}));
		assert.deepStrictEqual(components.map(component => component.name).sort(), ['child', 'parent']);
	});

	test('flags denied and non-allowed licenses', () => {
		const components = parsePackageLock(lockfile);
		const denied = findLicenseViolations(components, { denied: ['GPL-3.0'] });
		assert.strictEqual(denied.length, 1);
		assert.strictEqual(denied[0].name, 'gpl-lib');
		assert.strictEqual(denied[0].denied, true);

		const allowed = findLicenseViolations(components, { allowed: ['MIT'] });
		assert.strictEqual(allowed.length, 2);
		assert.ok(allowed.every(violation => violation.denied === false));
	});

	test('builds a CycloneDX 1.5 SBOM with purls and licenses', () => {
		const components = parsePackageLock(lockfile);
		const bom = buildCycloneDx(components, {
			name: 'demo-app',
			version: '1.0.0',
			timestamp: '2026-01-01T00:00:00.000Z',
		}) as any;
		assert.strictEqual(bom.bomFormat, 'CycloneDX');
		assert.strictEqual(bom.specVersion, '1.5');
		assert.strictEqual(bom.components.length, 3);
		const scoped = bom.components.find((component: any) => component.name === '@scope/pkg');
		assert.strictEqual(scoped.purl, 'pkg:npm/%40scope/pkg@1.2.3');
		assert.strictEqual(scoped.licenses[0].license.id, 'Apache-2.0');
	});

	test('OSV fixes produce an actionable upgrade version', async () => {
		const result = await reviewDependencyRisks(dependencyDiff, {}, async () => ({
			vulns: [{
				id: 'GHSA-test',
				summary: 'Prototype pollution',
				affected: [{
					ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }],
				}],
			}],
		}));
		assert.strictEqual(result.findings.length, 1);
		assert.match(result.findings[0].fix?.summary ?? '', /4\.17\.21/);
	});

	test('adds license policy findings from the lockfile', async () => {
		const result = await reviewDependencyRisks(
			dependencyDiff,
			{ licensePolicy: { denied: ['GPL-3.0'] } },
			async () => ({}),
			{ lockfileText: lockfile, lockfilePath: 'package-lock.json' },
		);
		const licenseFinding = result.findings.find(finding => finding.category === 'License Compliance');
		assert.ok(licenseFinding);
		assert.strictEqual(licenseFinding?.severity, 'high');
		assert.match(licenseFinding?.summary ?? '', /GPL-3.0/);
	});

	test('license policy runs even when the diff has no direct dependency changes', async () => {
		const result = await reviewDependencyRisks(
			'+++ b/src/app.ts\n+const value = 1;\n',
			{ licensePolicy: { denied: ['GPL-3.0'] } },
			async () => ({}),
			{ lockfileText: lockfile, lockfilePath: 'package-lock.json' },
		);
		assert.strictEqual(result.changes.length, 0);
		assert.ok(result.findings.some(finding => finding.category === 'License Compliance'));
	});
});
