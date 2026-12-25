export function sources(dir?: string, out?: string[]): string[];
export function collect(): { keys: Map<string, string>; loose: string[] };
export function dictionary(): Record<string, string>;
export function verify(dict: Record<string, string>): { keys: Map<string, string>; loose: string[]; todo: [string, string][]; wrong: string[]; extra: string[] };
