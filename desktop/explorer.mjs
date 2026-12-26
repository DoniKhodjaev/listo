/**
 * Действия с файлами в меню Проводника: правая кнопка, «Listo», нужный инструмент. Включает и убирает их человек
 * в настройках. Пишем только в его собственный раздел реестра, права администратора для этого не нужны.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'HKEY_CURRENT_USER\\Software\\Classes\\SystemFileAssociations\\';
/** На каких файлах появляется меню. Те же ветки убирает программа удаления: installer.nsh */
export const PLACES = { pdf: ['.pdf'], image: ['image'], office: ['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.rtf'] };
const branch = (place, name = 'Listo') => `${BASE}${place}\\shell\\${name}`;

/** Файл для reg.exe: старые ветки прочь, новые на место. Без menu только убирает. Ottisk: прежнее имя программы, до версии 1.1. */
export function regFile(exe, brand, menu) {
  const lines = ['Windows Registry Editor Version 5.00', '', ...Object.values(PLACES).flat().flatMap((p) => ['Listo', 'Ottisk'].map((name) => `[-${branch(p, name)}]\r\n`))];
  const put = (key, values) => lines.push(`[${key}]`, ...Object.entries(values).map(([name, v]) => `${name ? `"${name}"` : '@'}="${String(v).replace(/[\0-\x1f]/g, ' ').replace(/[\\"]/g, '\\$&')}"`), '');
  for (const [kind, places] of Object.entries(PLACES)) {
    const items = (menu?.[kind] ?? []).filter((x) => /^[a-z\d-]{2,40}$/.test(x.id));
    if (!items.length) continue;
    const command = (id) => ({ '': `"${exe}" --do=${id} "%1"` });
    for (const top of places.map((p) => branch(p))) {
      // Один пункт стоит в меню сам, несколько раскрываются из пункта с названием программы
      const one = items.length === 1;
      put(top, { MUIVerb: one ? items[0].title : brand, Icon: `${exe},0`, ...(one ? {} : { SubCommands: '' }) });
      if (one) put(`${top}\\command`, command(items[0].id));
      // Проводник ставит пункты по алфавиту веток, поэтому впереди номер
      else items.forEach((x, i) => { put(`${top}\\shell\\${i + 1}-${x.id}`, { MUIVerb: x.title }); put(`${top}\\shell\\${i + 1}-${x.id}\\command`, command(x.id)); });
    }
  }
  return lines.join('\r\n');
}

const reg = (args) => new Promise((ok, no) => execFile('reg.exe', args, { windowsHide: true }, (e) => (e ? no(e) : ok())));

export class Explorer {
  constructor(folder, run = reg) {
    this.folder = folder;
    this.run = run;
  }

  on() {
    return this.run(['query', branch(PLACES.pdf[0])]).then(() => true, () => false);
  }

  async set(exe, brand, menu) {
    // У каждой записи свой файл: установленная и переносная программы могут писать одновременно, и в общий попало бы чужое меню
    const file = path.join(this.folder, `listo-menu-${randomUUID()}.reg`);
    try {
      await writeFile(file, `\ufeff${regFile(exe, brand, menu)}`, 'utf16le');
      await this.run(['import', file]);
    } finally {
      await rm(file, { force: true });
    }
  }
}
