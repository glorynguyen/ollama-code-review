export type ChromeSecretKey = 'mcpToken' | 'slackWebhookUrl';

export async function getChromeSecret(key: ChromeSecretKey): Promise<string> {
	const sessionValue = await chrome.storage.session.get(key);
	if (typeof sessionValue[key] === 'string' && sessionValue[key]) {
		return sessionValue[key] as string;
	}

	const legacyValue = await chrome.storage.local.get(key);
	if (typeof legacyValue[key] === 'string' && legacyValue[key]) {
		const value = legacyValue[key] as string;
		await chrome.storage.session.set({ [key]: value });
		await chrome.storage.local.remove(key);
		return value;
	}
	return '';
}

export async function setChromeSecret(key: ChromeSecretKey, value: string): Promise<void> {
	const normalizedValue = value.trim();
	if (normalizedValue) {
		await chrome.storage.session.set({ [key]: normalizedValue });
	} else {
		await chrome.storage.session.remove(key);
	}
	await chrome.storage.local.remove(key);
}
