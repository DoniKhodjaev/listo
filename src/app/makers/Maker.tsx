import type { Asset } from '../db';
import { SignatureMaker } from './SignatureMaker';
import { StampMaker } from './StampMaker';
import { CleanMaker } from './CleanMaker';

export type MakerKind = 'stamp' | 'signature' | 'clean';

/** Мастерская: печати, подписи и вырезки из фотографий */
export function Maker({ kind, onClose, onDone, edit }: { kind: MakerKind; onClose: () => void; onDone: (a: Asset) => void; edit?: Asset }) {
  if (kind === 'stamp') return <StampMaker onClose={onClose} onDone={onDone} edit={edit} />;
  if (kind === 'signature') return <SignatureMaker onClose={onClose} onDone={onDone} />;
  return <CleanMaker onClose={onClose} onDone={onDone} />;
}
