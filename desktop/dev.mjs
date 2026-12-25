// Программа с живой перезагрузкой: страницу отдаёт сервер Vite, изменения видны сразу.
// После двойного дефиса можно назвать файл: npm run desktop:dev -- договор.pdf
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const server = await (await createServer()).listen();
const url = `${server.resolvedUrls.local[0]}app.html`;
spawn(createRequire(import.meta.url)('electron'), ['.', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, OTTISK_URL: url } }).on('exit', (code) => process.exit(code ?? 0));
