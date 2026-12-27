export function sources(dir?: string, out?: string[]): string[];
export function collect(): { keys: Map<string, string>; loose: string[] };
export function languages(): string[];
export function dictionary(lang?: string): Record<string, string>;
export function verify(dict: Record<string, string>, lang?: string): { keys: Map<string, string>; loose: string[]; todo: [string, string][]; wrong: string[]; extra: string[] };
