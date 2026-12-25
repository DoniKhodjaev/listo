"""Готовит шрифт для окна установщика: python desktop/installer/fonts.py (нужны fonttools и brotli).

Окну нужны обычные файлы TTF, а на сайте лежит Inter с переменной толщиной, поделённый на алфавиты.
Скрипт берёт из него латиницу и кириллицу, выбирает две толщины и ставит буквы чуть теснее, как на сайте:
своей настройки для расстояния между буквами у окна нет. Заодно печатает контуры букв для слова Listo.
Готовые файлы лежат в fonts/, запускать его при сборке не нужно.
"""
import io
import sys
from pathlib import Path

from fontTools import subset
from fontTools.merge import Merger
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).parent
SITE = HERE.parent.parent / 'public' / 'fonts' / 'ui'
CHARS = ''.join(map(chr, range(0x20, 0x7F))) + ''.join(map(chr, range(0xA0, 0x100))) + ''.join(map(chr, range(0x400, 0x460))) + '–—‘’“”„…•№ҐґӘәҢңӨөҮүҚқҒғҺһІіЇї'
FAMILY = 'Listo Text'
TRACKING = -0.012


def cut(name, chars, wght, opsz):
    font = TTFont(SITE / name)
    font = instantiateVariableFont(font, {'wght': wght, 'opsz': opsz}, inplace=False)
    have = set(font.getBestCmap())
    opts = subset.Options(layout_features=['kern', 'mark', 'mkmk', 'ccmp', 'locl', 'calt', 'tnum'], name_IDs=['*'], notdef_outline=True, glyph_names=False, hinting=False)
    s = subset.Subsetter(opts)
    s.populate(unicodes=[ord(c) for c in chars if ord(c) in have])
    s.subset(font)
    return font


def text(style, wght, weight_class):
    latin = cut('inter-latin.woff2', CHARS, wght, 16)
    taken = set(latin.getBestCmap())
    parts = [latin]
    for name in ('inter-cyrillic.woff2', 'inter-cyrillic-ext.woff2'):
        rest = ''.join(c for c in CHARS if ord(c) not in taken)
        part = cut(name, rest, wght, 16)
        taken |= set(part.getBestCmap())
        parts.append(part)
    files = []
    for p in parts:
        for tag in ('STAT', 'MVAR', 'HVAR', 'avar'):
            if tag in p:
                del p[tag]
        b = io.BytesIO()
        p.flavor = None
        p.save(b)
        b.seek(0)
        files.append(b)
    font = Merger().merge(files)
    upm = font['head'].unitsPerEm
    step = round(TRACKING * upm)
    for g, (w, lsb) in list(font['hmtx'].metrics.items()):
        if w:
            font['hmtx'].metrics[g] = (w + step, lsb)
    names = font['name']
    copyright_ = next((n.toUnicode() for n in TTFont(SITE / 'inter-latin.woff2')['name'].names if n.nameID == 0), '')
    names.names = []
    for i, value in {0: copyright_, 1: FAMILY if style == 'Regular' else f'{FAMILY} {style}', 2: 'Regular', 3: f'{FAMILY} {style}, from Inter', 4: f'{FAMILY} {style}', 5: 'Version 1.0', 6: f'{FAMILY.replace(" ", "")}-{style}', 13: 'SIL Open Font License 1.1', 14: 'https://openfontlicense.org', 16: FAMILY, 17: style}.items():
        names.setName(value, i, 3, 1, 0x409)
    font['OS/2'].usWeightClass = weight_class
    font['OS/2'].fsSelection = 0x40
    font['head'].macStyle = 0
    out = HERE / 'fonts' / f'ListoText-{style}.ttf'
    font.save(out)
    print(out.name, out.stat().st_size, len(font.getBestCmap()), file=sys.stderr)


def word(wght, tracking):
    """Контуры L, i, s, t в долях кегля, базовая линия в нуле, ось вниз. Последнюю букву рисует само окно."""
    font = instantiateVariableFont(TTFont(SITE / 'inter-latin.woff2'), {'wght': wght, 'opsz': 32}, inplace=False)
    upm = font['head'].unitsPerEm
    glyphs, cmap, hmtx = font.getGlyphSet(), font.getBestCmap(), font['hmtx']
    x = 0
    for c in 'List':
        g = cmap[ord(c)]
        pen = SVGPathPen(glyphs, ntos=lambda v: f'{v:.4f}'.rstrip('0').rstrip('.'))
        glyphs[g].draw(TransformPen(pen, (1 / upm, 0, 0, -1 / upm, x, 0)))
        print(c, f'{x:.4f}', pen.getCommands())
        x += hmtx[g][0] / upm + tracking
    g = cmap[ord('o')]
    gl = font['glyf'][g]
    print('o', f'{x:.4f}', 'box', [round(v / upm, 4) for v in (gl.xMin, gl.yMin, gl.xMax, gl.yMax)], 'advance', round(hmtx[g][0] / upm, 4))


if __name__ == '__main__':
    text('Regular', 400, 400)
    text('Semibold', 560, 600)
    word(740, -0.03)
