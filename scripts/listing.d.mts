export interface StorePage { short: string; text: string[]; features: string[]; captions: string[]; terms: string[] }
export const PICTURES: string[];
export function table(csv: string): string[][];
export function fill(csv: string, pages: Record<string, StorePage>): { csv: string; missing: string[] };
