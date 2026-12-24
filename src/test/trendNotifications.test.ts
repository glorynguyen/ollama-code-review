import * as assert from 'assert';
import * as vscode from 'vscode';
import { initializeCredentialStorage } from '../credentials';
import type { ReviewScore, ReviewScoreStore } from '../reviewScore';
import type { ReviewTrendAlert } from '../analytics/trendAlerts';
import { checkReviewTrendAlert } from '../analytics/trendAlertService';
import { sendTrendAlertNotifications } from '../notifications';

const alert: ReviewTrendAlert = {
	repo: 'repo-a',
	branch: 'main',
	timestamp: '2026-01-08T00:00:00.000Z',
	currentScore: 50,
	baselineAverage: 100,
	dropPercent: 50,
	thresholdPercent: 20,
	windowDays: 7,
	sampleSize: 2,
};

function makeScore(id: string, timestamp: string, score: number): ReviewScore {
	return {
		id,
		timestamp,
		repo: 'repo-a',
		branch: 'main',
		model: 'model-a',
		profile: 'general',
		score,
		correctness: score,
		security: score,
		maintainability: score,
		performance: score,
		findingCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
	};
}

suite('Review Trend Notification Test Suite', () => {
	let previousConfig: unknown;

	setup(() => {
		previousConfig = (globalThis as any).__vscodeTestConfig;
		(globalThis as any).__vscodeTestConfig = {
			trendAlerts: { externalNotifications: false },
			'notifications.slack.webhookUrl': '',
			'notifications.teams.webhookUrl': '',
			'notifications.discord.webhookUrl': '',
			'notifications.triggerOn': [],
		};
		initializeCredentialStorage();
	});

	teardown(() => {
		(globalThis as any).__vscodeTestConfig = previousConfig;
		initializeCredentialStorage();
	});

	test('does not send external notifications by default', async () => {
		let calls = 0;
		await sendTrendAlertNotifications(alert, undefined, async () => {
			calls += 1;
		});
		assert.strictEqual(calls, 0);
	});

	test('sends opt-in alerts only to configured Slack and Teams webhooks', async () => {
		(globalThis as any).__vscodeTestConfig = {
			trendAlerts: { externalNotifications: true },
			'notifications.slack.webhookUrl': 'https://example.invalid/slack',
			'notifications.teams.webhookUrl': 'https://example.invalid/teams',
			'notifications.discord.webhookUrl': 'https://example.invalid/discord',
			'notifications.triggerOn': [],
		};
		const calls: Array<{ url: string; payload: any }> = [];
		await sendTrendAlertNotifications(alert, undefined, async (url, payload) => {
			calls.push({ url, payload });
		});
		assert.strictEqual(calls.length, 2);
		assert.deepStrictEqual(calls.map(call => call.url).sort(), [
			'https://example.invalid/slack',
			'https://example.invalid/teams',
		]);
		const slack = calls.find(call => call.url.endsWith('/slack'))?.payload;
		const teams = calls.find(call => call.url.endsWith('/teams'))?.payload;
		assert.match(JSON.stringify(slack), /Review quality regression/);
		assert.match(JSON.stringify(slack), /50\.0%/);
		assert.strictEqual(teams['@type'], 'MessageCard');
		assert.strictEqual(teams.sections[0].facts.length, 4);
		assert.strictEqual(calls.some(call => call.url.endsWith('/discord')), false);
	});

	test('shows a local warning with aggregate evidence only', () => {
		const current = makeScore('current', '2026-01-08T00:00:00.000Z', 50);
		const priorA = makeScore('prior-a', '2026-01-07T00:00:00.000Z', 100);
		const priorB = makeScore('prior-b', '2026-01-06T00:00:00.000Z', 100);
		const store = {
			getAllScores: () => [current, priorA, priorB],
		} as unknown as ReviewScoreStore;
		(globalThis as any).__vscodeTestConfig = {
			trendAlerts: {
				enabled: true,
				windowDays: 7,
				dropPercent: 20,
				minSamples: 2,
				externalNotifications: false,
			},
		};
		let warning: string | undefined;
		const originalShowWarning = vscode.window.showWarningMessage;
		(vscode.window as any).showWarningMessage = async (message: string) => {
			warning = message;
			return undefined;
		};
		try {
			checkReviewTrendAlert(current, store);
			assert.match(warning ?? '', /Review quality dropped 50\.0%/);
			assert.strictEqual(warning?.includes('findingCounts'), false);
			assert.strictEqual(warning?.includes('diff'), false);
		} finally {
			(vscode.window as any).showWarningMessage = originalShowWarning;
		}
	});
});
