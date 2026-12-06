/**
 * F-035: File-type review templates.
 *
 * Templates live in .ollama-review.yaml and let a team use different review
 * guidance for SQL migrations, React components, Terraform, etc.
 */

export interface FileTemplate {
	pattern: string;
	prompt: string;
}

export interface FileTemplateMatch {
	template: FileTemplate;
	files: string[];
}

export function extractDiffFiles(diff: string): string[] {
	const files = new Set<string>();
	for (const line of diff.split('\n')) {
		const match = line.match(/^\+\+\+ b\/(.+)$/);
		if (match) {
			files.add(match[1].trim());
		}
	}
	return [...files];
}

export function globToRegExp(pattern: string): RegExp {
	let normalized = pattern.trim().replace(/^\.\//, '');
	if (!normalized.includes('/')) {
		normalized = '**/' + normalized;
	}
	let source = '';
	for (let i = 0; i < normalized.length; i++) {
		const char = normalized[i];
		if (char === '*') {
			if (normalized[i + 1] === '*') {
				i++;
				if (normalized[i + 1] === '/') {
					i++;
					source += '(?:.*/)?';
				} else {
					source += '.*';
				}
			} else {
				source += '[^/]*';
			}
		} else if (char === '?') {
			source += '[^/]';
		} else if ('\\^$+{}()|[]'.includes(char)) {
			source += '\\' + char;
		} else {
			source += char;
		}
	}
	return new RegExp('^' + source + '$', 'i');
}

export function matchFileTemplates(
	files: readonly string[],
	templates: readonly FileTemplate[],
): FileTemplateMatch[] {
	const matches: FileTemplateMatch[] = [];
	for (const template of templates) {
		if (!template.pattern || !template.prompt.trim()) { continue; }
		let matcher: RegExp;
		try {
			matcher = globToRegExp(template.pattern);
		} catch {
			continue;
		}
		const matchedFiles = files
			.map(file => file.replace(/\\/g, '/'))
			.filter(file => matcher.test(file));
		if (matchedFiles.length > 0) {
			matches.push({ template, files: matchedFiles });
		}
	}
	return matches;
}

export function buildFileTemplateContext(diff: string, templates: readonly FileTemplate[]): string {
	const matches = matchFileTemplates(extractDiffFiles(diff), templates);
	if (matches.length === 0) { return ''; }

	const sections = matches.map(match => {
		const files = match.files.slice(0, 6).join(', ') + (match.files.length > 6 ? '…' : '');
		return [
			'### Template: `' + match.template.pattern + '`',
			'Applies to: ' + files,
			'',
			match.template.prompt.trim(),
		].join('\n');
	});

	return [
		'## File-Type Review Templates',
		'The following file-specific guidance applies to this diff. Follow it in addition to the general review profile.',
		'',
		sections.join('\n\n'),
	].join('\n');
}
