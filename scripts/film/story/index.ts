// Длинный ролик: история одного листа. Сначала он на столе, потом заперт в файле, потом с ним снова легко.
import { Group } from 'three';
import type { Film } from '../kit';
import { paper } from './paper';
import { burst } from './burst';
import { mark } from './mark';
import { tune } from './music';
import { sign } from './sign';
import { fix } from './fix';
import { scan } from './scan';
import { end } from './end';
import { night } from './night';
import { tools } from './tools';
import { stack } from './stack';
import { slab } from './slab';
import { captions, props, type Chapter, type Part } from './stage';
import { World } from './world';

const PARTS: Part[] = [paper, slab, burst, mark, sign, fix, scan, stack, tools, night, end];

export async function story(lang: 'ru' | 'en', tall: boolean): Promise<Film> {
  const size: [number, number] = tall ? [1080, 1920] : [1920, 1080];
  const world = new World(size, Number(new URLSearchParams(location.search).get('samples') ?? 96));
  const p = await props(world, lang, tall);
  const boxes: Group[] = [];
  // Части собираем по очереди: у каждой свой ящик для вещей, а world.box один
  let last: Promise<unknown> = Promise.resolve();
  return {
    size, long: PARTS.at(-1)!.to, cover: tall ? undefined : 34, music: tune,
    cues: PARTS.flatMap((x) => (x.cues?.(p) ?? []).map((c) => ({ ...c, at: c.at + x.from }))),
    scenes: PARTS.map((part) => ({
      from: part.from, to: part.to,
      async make(root) {
        root.style.background = '#000';
        const box = new Group();
        boxes.push(box);
        world.scene.add(box);
        const made: Promise<Chapter> = last.then(() => { world.box = box; return part.make(p); });
        last = made;
        const chapter = await made;
        const say = captions(root, part.say?.(p) ?? [], size);
        return async (t) => {
          if (world.canvas.parentElement !== root) root.prepend(world.canvas);
          for (const b of boxes) b.visible = b === box;
          await chapter.load?.(t);
          world.frame(t, chapter.pose);
          say(t);
        };
      },
    })),
  };
}
