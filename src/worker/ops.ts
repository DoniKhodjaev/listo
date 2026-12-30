import type { OpCtx } from '@/core/env';
import type { Lang } from '@/i18n';
import * as organize from '@/core/ops/organize';
import * as decorate from '@/core/ops/decorate';
import * as optimize from '@/core/ops/optimize';
import * as security from '@/core/ops/security';
import * as officeLock from '@/core/ops/office-lock';
import * as timestamp from '@/core/ops/timestamp';
import * as text from '@/core/ops/text';
import * as convertOut from '@/core/ops/convert-out';
import * as convertIn from '@/core/ops/convert-in';
import * as forms from '@/core/ops/forms';
import * as baker from '@/core/ops/bake';
import * as stamps from '@/core/ops/stamp-maker';
import * as composer from '@/core/ops/compose';
import * as scanner from '@/core/ops/scan';
import * as translator from '@/core/ops/translate';
import * as digester from '@/core/ops/digest';
import * as requests from '@/core/ops/request';
import * as archiver from '@/core/ops/archive';
import * as imager from '@/core/ops/images';
import * as reading from '@/core/ops/reading';
import * as eyes from '@/core/ocr/net';
import * as session from './session';

/** Всё, что можно попросить у движка по имени */
export const ops = { ...organize, ...decorate, ...optimize, ...security, ...timestamp, ...officeLock, ...text, ...convertOut, ...convertIn, ...forms, ...baker, ...stamps, ...composer, ...scanner, ...translator, ...digester, ...requests, ...archiver, ...imager, ...reading, ...eyes, ...session };

export type Ops = typeof ops;
type Fn = (...a: never[]) => unknown;
export type OpName = { [K in keyof Ops]: Ops[K] extends Fn ? K : never }[keyof Ops];
type WithoutCtx<A extends unknown[]> = A extends [...infer R, OpCtx] ? R : A;
export type OpArgs<K extends OpName> = Ops[K] extends (...a: infer A) => unknown ? WithoutCtx<A> : never;
export type OpResult<K extends OpName> = Ops[K] extends (...a: never[]) => infer R ? Awaited<R> : never;

export type ToWorker =
  | { t: 'init'; base: string }
  | { t: 'call'; id: number; fn: OpName; args: unknown[]; lang?: Lang }
  | { t: 'answer'; id: number; raster?: unknown; error?: string };

export type FromWorker =
  | { t: 'progress'; id: number; done: number; label?: string }
  /** held — сколько памяти поток держит после работы: движок и файлы, до которых ещё не дошёл сборщик мусора */
  | { t: 'done'; id: number; result: unknown; held: number }
  | { t: 'fail'; id: number; name: string; message: string; code?: string; file?: string; held: number }
  | { t: 'ask'; id: number; what: 'svg'; bytes: Uint8Array };
