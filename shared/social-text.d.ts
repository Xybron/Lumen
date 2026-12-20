export function plainText(text: unknown): string;
/** Escaped HTML with each *starred* run wrapped in `tag`. */
export function richText(text: unknown, tag?: string): string;
export function titleParts(title: unknown): { lead: string; accent: string; tail: string };
export function hookLines(hook: unknown): [string, string];
export function serviceDate(value: unknown): { long: string; short: string; month: string; day: string } | null;
/** Two initials for an avatar, skipping titles such as Rev. or Dr. */
export function initials(name: unknown): string;
/** "Genesis 1:26; Psalm 145 and Numbers 13" as a list. */
export function referenceList(text: unknown, limit?: number): string[];
