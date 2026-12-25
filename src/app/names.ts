/** Одинаковые имена получают номер. taken — имена, которые уже заняты рядом. */
export function uniqueNames<T extends { name: string }>(files: T[], taken: Iterable<string> = []): T[] {
  const busy = new Set([...taken].map((n) => n.toLowerCase()));
  return files.map((f) => {
    const dot = f.name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [f.name.slice(0, dot), f.name.slice(dot)] : [f.name, ''];
    let name = f.name;
    for (let n = 2; busy.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`;
    busy.add(name.toLowerCase());
    return name === f.name ? f : { ...f, name };
  });
}
