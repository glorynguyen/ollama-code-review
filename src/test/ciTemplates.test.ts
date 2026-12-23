import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

const repositoryRoot = path.resolve(__dirname, '..', '..');

function readTemplate(file: string): any {
	return yaml.load(fs.readFileSync(path.join(repositoryRoot, 'ci-templates', file), 'utf8'));
}

suite('CI Templates Test Suite', () => {
	for (const file of ['github-actions.yml', 'gitlab-ci.yml', 'github-actions-benchmark.yml']) {
		test(`${file} is valid YAML`, () => {
			const template = readTemplate(file);
			assert.ok(template && typeof template === 'object');
		});
	}

	test('GitHub Actions template defines review steps', () => {
		const template = readTemplate('github-actions.yml');
		const steps = template.jobs?.['code-review']?.steps;
		assert.ok(Array.isArray(steps));
		assert.ok(steps.length > 0);
	});

	test('GitLab template defines base and Claude jobs', () => {
		const template = readTemplate('gitlab-ci.yml');
		assert.deepStrictEqual(template.stages, ['review']);
		assert.strictEqual(template['.ai-code-review-base']?.stage, 'review');
		assert.strictEqual(template['ai-code-review-claude']?.extends, '.ai-code-review-base');
	});

	test('live benchmark template remains opt-in', () => {
		const template = readTemplate('github-actions-benchmark.yml');
		assert.strictEqual(template.jobs?.benchmark?.if, "vars.ENABLE_LIVE_BENCHMARK == 'true'");
		assert.deepStrictEqual(Object.keys(template.on ?? {}), ['workflow_dispatch']);
	});
});
