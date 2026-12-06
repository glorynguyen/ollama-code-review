/**
 * Supply Chain Review 2.0 — lockfile parsing, license policy, and SBOM export.
 *
 * This module is intentionally free of VS Code APIs so CI and tests can reuse
 * the same parsing rules.
 */

import { randomUUID } from 'crypto';

export interface LockfileComponent {
	name: string;
	version: string;
	license?: string;
	dev?: boolean;
	source: 'package-lock' | 'lockfile';
}

export interface LicensePolicy {
	allowed?: string[];
	denied?: string[];
}

export interface LicenseViolation {
	name: string;
	version: string;
	license: string;
	reason: string;
	denied: boolean;
}

export interface CycloneDxOptions {
	name: string;
	version: string;
	timestamp?: string;
}

interface PackageLockEntry {
	name?: string;
	version?: string;
	license?: string | { type?: string };
	dev?: boolean;
	dependencies?: Record<string, PackageLockEntry>;
}

interface PackageLockLike {
	name?: string;
	version?: string;
	packages?: Record<string, PackageLockEntry>;
	dependencies?: Record<string, PackageLockEntry>;
}

export function parsePackageLock(text: string): LockfileComponent[] {
	let parsed: PackageLockLike;
	try {
		parsed = JSON.parse(text) as PackageLockLike;
	} catch {
		return [];
	}
	if (!parsed || typeof parsed !== 'object') { return []; }

	const components: LockfileComponent[] = [];
	if (parsed.packages && typeof parsed.packages === 'object') {
		for (const [key, entry] of Object.entries(parsed.packages)) {
			if (!key.startsWith('node_modules/') || !entry || typeof entry !== 'object') { continue; }
			const name = typeof entry.name === 'string' && entry.name ? entry.name : nameFromPackagePath(key);
			const version = typeof entry.version === 'string' ? entry.version : undefined;
			if (!name || !version) { continue; }
			components.push({
				name,
				version,
				license: normalizeLicense(entry.license),
				dev: Boolean(entry.dev),
				source: 'package-lock',
			});
		}
	} else if (parsed.dependencies && typeof parsed.dependencies === 'object') {
		walkV1Dependencies(parsed.dependencies, false, components);
	}

	return dedupeComponents(components);
}

function walkV1Dependencies(
	dependencies: Record<string, PackageLockEntry>,
	dev: boolean,
	out: LockfileComponent[],
): void {
	for (const [name, entry] of Object.entries(dependencies)) {
		if (!entry || typeof entry !== 'object') { continue; }
		if (typeof entry.version === 'string' && entry.version) {
			out.push({
				name,
				version: entry.version,
				license: normalizeLicense(entry.license),
				dev: dev || Boolean(entry.dev),
				source: 'package-lock',
			});
		}
		if (entry.dependencies && typeof entry.dependencies === 'object') {
			walkV1Dependencies(entry.dependencies, dev || Boolean(entry.dev), out);
		}
	}
}

function nameFromPackagePath(key: string): string | undefined {
	const index = key.lastIndexOf('node_modules/');
	if (index < 0) { return undefined; }
	const name = key.slice(index + 'node_modules/'.length);
	return name || undefined;
}

function normalizeLicense(license: string | { type?: string } | undefined): string | undefined {
	if (typeof license === 'string' && license.trim()) { return license.trim(); }
	if (license && typeof license === 'object' && typeof license.type === 'string' && license.type.trim()) {
		return license.type.trim();
	}
	return undefined;
}

function dedupeComponents(components: readonly LockfileComponent[]): LockfileComponent[] {
	const seen = new Set<string>();
	const out: LockfileComponent[] = [];
	for (const component of components) {
		const key = component.name + '@' + component.version;
		if (seen.has(key)) { continue; }
		seen.add(key);
		out.push(component);
	}
	return out;
}

export function findLicenseViolations(
	components: readonly LockfileComponent[],
	policy: LicensePolicy,
): LicenseViolation[] {
	const denied = (policy.denied ?? []).map(value => value.toLowerCase()).filter(Boolean);
	const allowed = (policy.allowed ?? []).map(value => value.toLowerCase()).filter(Boolean);
	const violations: LicenseViolation[] = [];

	for (const component of components) {
		if (!component.license) { continue; }
		const license = component.license.toLowerCase();
		const deniedMatch = denied.find(value => license.includes(value));
		if (deniedMatch) {
			violations.push({
				name: component.name,
				version: component.version,
				license: component.license,
				reason: 'License "' + component.license + '" matches denied policy "' + deniedMatch + '".',
				denied: true,
			});
			continue;
		}
		if (allowed.length > 0 && !allowed.some(value => license.includes(value))) {
			violations.push({
				name: component.name,
				version: component.version,
				license: component.license,
				reason: 'License "' + component.license + '" is not in the allowed list.',
				denied: false,
			});
		}
	}

	return violations;
}

export function buildCycloneDx(
	components: readonly LockfileComponent[],
	options: CycloneDxOptions,
): Record<string, unknown> {
	return {
		bomFormat: 'CycloneDX',
		specVersion: '1.5',
		serialNumber: 'urn:uuid:' + randomUUID(),
		version: 1,
		metadata: {
			timestamp: options.timestamp ?? new Date().toISOString(),
			tools: [{ vendor: 'Ollama Code Review', name: 'ollama-code-review', version: '7.2.0' }],
			component: {
				type: 'application',
				name: options.name,
				version: options.version,
				'bom-ref': options.name + '@' + options.version,
			},
		},
		components: components.map(component => {
			const purlName = component.name.startsWith('@')
				? '%40' + component.name.slice(1)
				: component.name;
			return {
				type: 'library',
				name: component.name,
				version: component.version,
				'bom-ref': component.name + '@' + component.version,
				purl: 'pkg:npm/' + purlName + '@' + component.version,
				...(component.license ? { licenses: [{ license: licenseEntry(component.license) }] } : {}),
				...(component.dev ? { scope: 'optional' } : {}),
			};
		}),
	};
}

function licenseEntry(license: string): Record<string, string> {
	const trimmed = license.trim();
	if (/^[A-Za-z0-9.+-]+$/.test(trimmed)) {
		return { id: trimmed };
	}
	return { name: trimmed };
}
