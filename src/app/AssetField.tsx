import { useEffect, useState } from 'react';
import { t, texts } from '@/i18n';
import type { FileValue } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import type { Asset } from './db';
import { chooseFiles, extOf } from './desk';
import { assetUrl, saveAsset, useLibrary } from './library';
import { Maker, type MakerKind } from './makers/Maker';
import { readFiles } from './read';
import { toastError } from './toast';

export function AssetImage({ asset }: { asset: { id: string; bytes: Uint8Array; mime: string; name?: string } }) {
  const [url, set] = useState('');
  useEffect(() => {
    let live = true;
    assetUrl(asset).then((u) => live && set(u), () => {});
    return () => {
      live = false;
    };
  }, [asset.id, asset.bytes]); // eslint-disable-line
  return url ? <img src={url} alt={asset.name ?? ''} draggable={false} /> : null;
}

/** Файл с диска в библиотеку */
export async function importAsset(f: { name: string; bytes: Uint8Array }, type: Asset['type']): Promise<Asset> {
  const name = f.name.replace(/\.[^.]+$/, '');
  if (extOf(f.name) === 'pdf') {
    const { View } = await import('@/worker/views');
    const v = await View.open({ name: f.name, bytes: f.bytes });
    const { width, height } = v.pages[0];
    v.close();
    return saveAsset({ type, name, bytes: f.bytes, mime: 'application/pdf', width, height });
  }
  const r = await call('showable', [f.bytes]);
  const k = 180 / Math.max(r.width, r.height);
  return saveAsset({ type, name, bytes: r.bytes, mime: r.mime, width: r.width * k, height: r.height * k });
}

const MAKE: Partial<Record<Asset['type'], { kind: MakerKind; label: string }>> = texts({
  stamp: { kind: 'stamp', label: 'Создать печать' },
  signature: { kind: 'signature', label: 'Создать подпись' },
});

export function AssetField({ value, onValue, types }: { value?: FileValue; onValue: (v: FileValue | undefined) => void; types: Asset['type'][] }) {
  const list = useLibrary((s) => s.list).filter((a) => types.includes(a.type));
  const [maker, setMaker] = useState<MakerKind | null>(null);
  const pick = (a: Asset) => onValue({ id: a.id, name: a.name, bytes: a.bytes });
  return (
    <>
      <div className="assets" role="radiogroup" aria-label={t('Из библиотеки')}>
        {list.map((a) => (
          <button key={a.id} type="button" className="asset" role="radio" aria-checked={value?.id === a.id} aria-label={a.name} data-tip={a.name} onClick={() => pick(a)}>
            <AssetImage asset={a} />
          </button>
        ))}
        {types.map((t) => MAKE[t]).filter((x) => !!x).map((m) => (
          <button key={m.kind} type="button" className="asset add" onClick={() => setMaker(m.kind)}>
            <Icon name={m.kind === 'stamp' ? 'stamp' : 'signature'} />
            {m.label}
          </button>
        ))}
        <button type="button" className="asset add" onClick={async () => {
          const [f] = await readFiles(await chooseFiles('image/*,.pdf,.heic', false));
          if (f) await importAsset(f, types.includes('image') ? 'image' : types[0]).then(pick, toastError);
        }}>
          <Icon name="upload" />{t('Из файла')}</button>
      </div>
      {maker && <Maker kind={maker} onClose={() => setMaker(null)} onDone={(a) => { setMaker(null); pick(a); }} />}
    </>
  );
}
