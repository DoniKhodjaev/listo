/// <reference types="vite/client" />
declare const __APP_VERSION__: string;
/** Где выложен сайт. Пусто, если при сборке его не назвали. */
declare const __SITE_URL__: string;
declare module 'heic-to/csp' {
  export { heicTo, isHeic } from 'heic-to';
}
