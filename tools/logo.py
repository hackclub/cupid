#!/usr/bin/env python3
"""Cupid's logo: the pixel-art tile in web/shared/logo.png (16x16) and the
word "Cupid" in pixel letters (LETTERS below). This script writes both, as
SVGs of square pixels, wherever they're used:

  platform/app/components/SiteLogo.vue            the site's header (Nuxt)
  platform/public/favicon.svg                     the site's tab icon (and the PNGs below)
  platform/public/favicon-32.png, apple-touch-icon.png
  platform/app/editor/components/EditorBrand.vue  the editor's top bar and loading screen
  web/player/player.html                          the player's loading screen and tab icon

In those files the logo sits between markers, which say what goes there and
how many screen pixels each of its pixels gets:

  <!--logo:mark 3 class="brand-mark"--> ... <!--/logo:mark-->
  <!--logo:word 3 class="brand-name"--> ... <!--/logo:word-->
  <!--logo:ribbon 2 class="brand-ribbon"--> ... <!--/logo:ribbon-->   (HACK CLUB on a red ribbon)

Pixel art stays sharp only at whole-number sizes, so the scale is a whole
number. Run this after changing logo.png or the letters:

  python3 tools/logo.py
"""

import re
import struct
import sys
import zlib
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
LOGO_PNG = ROOT / 'web' / 'shared' / 'logo.png'

# The word: white letters that turn pale pink halfway down (a gloss, like the
# tile's light top), a dark pink outline around them, and a dark shadow one
# pixel below, like the tile's.
WORD = 'Cupid'
WORD_FILL, WORD_FILL_LOW, WORD_OUTLINE, WORD_SHADOW = '#ffffff', '#ffcde1', '#b5124f', '#160a2e'

# Pixel letters, 13 rows each: 10 rows up to the baseline and 3 below it.
# With its outline the word is 12 pixels tall to the baseline, two less than
# the tile, so it sits centred on the tile with a pixel to spare above and
# below. Both are drawn at the same scale.
BASELINE = 10
LETTERS = {
    'C': ['..#####..', '.#######.', '###...###', '###......', '###......', '###......', '###......',
          '###...###', '.#######.', '..#####..', '.........', '.........', '.........'],
    'u': ['.........', '.........', '.........', '###...###', '###...###', '###...###', '###...###',
          '###...###', '.########', '..#######', '.........', '.........', '.........'],
    'p': ['.........', '.........', '.........', '#######..', '########.', '###...###', '###...###',
          '###...###', '########.', '#######..', '###......', '###......', '###......'],
    'i': ['###', '###', '...', '###', '###', '###', '###', '###', '###', '###', '...', '...', '...'],
    'd': ['......###', '......###', '......###', '..#######', '.########', '###...###', '###...###',
          '###...###', '.########', '..#######', '.........', '.........', '.........'],
}
LETTER_GAP = 2  # columns between letters

# "HACK CLUB" in small pixel capitals, 5 rows tall, on a ribbon in Hack
# Club's red that goes over the tile and the word: Hack Club's brand asks for
# its name on the programs' logos. RIBBON_WIDTH fits the site's header, where
# the ribbon, the tile and the word are all drawn at 2x, so that its notched
# ends stick out a little on both sides.
HC_TEXT = 'HACK CLUB'
RIBBON_WIDTH = 72
RIBBON_FILL, RIBBON_EDGE, RIBBON_TEXT = '#ec3750', '#8f1d2c', '#ffffff'
CAPS = {
    'H': ['#.#', '#.#', '###', '#.#', '#.#'],
    'A': ['.#.', '#.#', '###', '#.#', '#.#'],
    'C': ['.##', '#..', '#..', '#..', '.##'],
    'K': ['#.#', '#.#', '##.', '#.#', '#.#'],
    'L': ['#..', '#..', '#..', '#..', '###'],
    'U': ['#.#', '#.#', '#.#', '#.#', '###'],
    'B': ['##.', '#.#', '##.', '#.#', '##.'],
    ' ': ['.', '.', '.', '.', '.'],
}

# ---------------------------------------------------------------------------
# PNG in and out (8-bit, not interlaced: what pixel-art tools save)


def read_png(path):
    """Rows of (r, g, b, a)."""
    data = Path(path).read_bytes()
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        sys.exit(f'{path} is not a PNG')
    pos, idat, palette, alpha = 8, b'', None, b''
    while pos + 8 <= len(data):
        size, kind = struct.unpack('>I4s', data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + size]
        pos += 12 + size
        if kind == b'IHDR':
            width, height, depth, ctype, _, _, interlace = struct.unpack('>IIBBBBB', body)
        elif kind == b'PLTE':
            palette = [tuple(body[i:i + 3]) for i in range(0, len(body), 3)]
        elif kind == b'tRNS':
            alpha = body
        elif kind == b'IDAT':
            idat += body
        elif kind == b'IEND':
            break
    if depth != 8 or interlace:
        sys.exit(f'{path}: save it as an 8-bit PNG without interlacing')
    channels = {6: 4, 2: 3, 0: 1, 4: 2, 3: 1}[ctype]
    raw = zlib.decompress(idat)
    stride = width * channels
    prev = bytearray(stride)
    rows = []
    at = 0
    for _ in range(height):
        kind, line = raw[at], bytearray(raw[at + 1:at + 1 + stride])
        at += 1 + stride
        for x in range(stride):
            a = line[x - channels] if x >= channels else 0
            b = prev[x]
            c = prev[x - channels] if x >= channels else 0
            if kind == 1:
                line[x] = (line[x] + a) & 255
            elif kind == 2:
                line[x] = (line[x] + b) & 255
            elif kind == 3:
                line[x] = (line[x] + (a + b) // 2) & 255
            elif kind == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        prev = line
        row = []
        for x in range(width):
            v = line[x * channels:(x + 1) * channels]
            if ctype == 6:
                row.append(tuple(v))
            elif ctype == 2:
                row.append((*v, 255))
            elif ctype == 0:
                row.append((v[0], v[0], v[0], 255))
            elif ctype == 4:
                row.append((v[0], v[0], v[0], v[1]))
            else:
                row.append((*palette[v[0]], alpha[v[0]] if v[0] < len(alpha) else 255))
        rows.append(row)
    return rows


def write_png(path, rows):
    height, width = len(rows), len(rows[0])
    raw = b''.join(b'\x00' + bytes(c for px in row for c in px) for row in rows)

    def chunk(kind, body):
        return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body))

    Path(path).write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0))
                           + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def scaled(rows, n, pad=0):
    """Each pixel as n x n pixels, with pad transparent pixels around."""
    blank = (0, 0, 0, 0)
    out = [[px for px in row for _ in range(n)] for row in rows for _ in range(n)]
    width = len(out[0]) + 2 * pad
    return [[blank] * width for _ in range(pad)] + [[blank] * pad + row + [blank] * pad for row in out] + [[blank] * width for _ in range(pad)]


# ---------------------------------------------------------------------------
# SVGs of square pixels: one path per color, one rectangle per run of pixels


def hex_color(px):
    return '#%02x%02x%02x' % px[:3]


def svg(width, height, layers, scale, attrs=''):
    """layers: [(color, set of (x, y))], back to front."""
    paths = []
    for color, pixels in layers:
        runs = []
        for y in range(height):
            x = 0
            while x < width:
                if (x, y) in pixels:
                    start = x
                    while (x, y) in pixels:
                        x += 1
                    runs.append(f'M{start} {y}h{x - start}v1h-{x - start}z')
                else:
                    x += 1
        if runs:
            paths.append(f'<path fill="{color}" d="{"".join(runs)}"/>')
    attrs = f' {attrs.strip()}' if attrs.strip() else ''
    size = f' width="{width * scale}" height="{height * scale}"' if scale else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}"{size}'
            f' shape-rendering="crispEdges"{attrs}>{"".join(paths)}</svg>')


def mark_layers(rows):
    colors = {}
    for y, row in enumerate(rows):
        for x, px in enumerate(row):
            if px[3]:
                colors.setdefault(hex_color(px), set()).add((x, y))
    return len(rows[0]), len(rows), list(colors.items())


def word_layers():
    rows = len(LETTERS[WORD[0]])
    columns = []
    for i, letter in enumerate(WORD):
        glyph = LETTERS[letter]
        if i:
            columns += [[False] * rows] * LETTER_GAP
        columns += [[glyph[y][x] == '#' for y in range(rows)] for x in range(len(glyph[0]))]
    # One pixel of outline all round, and one row of shadow under it.
    width, height = len(columns) + 2, rows + 3
    fill = {(x + 1, y + 1) for x, column in enumerate(columns) for y, on in enumerate(column) if on}
    outline = {(x + dx, y + dy) for x, y in fill for dx in (-1, 0, 1) for dy in (-1, 0, 1)} - fill
    # Gaps that the outline closes off (inside the C) are outline too, so the
    # shadow only falls outside the word.
    outside, todo = set(), [(x, y) for x in range(width) for y in (0, height - 1)] + [(x, y) for y in range(height) for x in (0, width - 1)]
    while todo:
        x, y = todo.pop()
        if 0 <= x < width and 0 <= y < height and (x, y) not in outside and (x, y) not in fill | outline:
            outside.add((x, y))
            todo += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    outline |= {(x, y) for x in range(width) for y in range(height)} - outside - fill
    shape = fill | outline
    shadow = {(x, y + 1) for x, y in shape} - shape
    # Rows are 1 lower than the letters' because of the outline.
    low = {(x, y) for x, y in fill if y - 1 >= BASELINE // 2}
    return width, height, [(WORD_SHADOW, shadow), (WORD_OUTLINE, outline), (WORD_FILL, fill - low), (WORD_FILL_LOW, low)]


def ribbon_layers(width=RIBBON_WIDTH):
    columns = []
    for i, letter in enumerate(HC_TEXT):
        if i:
            columns.append([False] * 5)
        glyph = CAPS[letter]
        columns += [[glyph[y][x] == '#' for y in range(5)] for x in range(len(glyph[0]))]
    # A band 9 pixels tall: a dark edge, a pixel of red, the letters, a pixel of red, the edge.
    height = 9
    band = {(x, y) for x in range(width) for y in range(height)}
    middle = height // 2
    for y in range(middle - 2, middle + 3):  # a notch in each end, like a ribbon's tail
        for k in range(2 - abs(y - middle)):
            band.discard((k, y))
            band.discard((width - 1 - k, y))
    edge = {(x, y) for x, y in band if any(q not in band for q in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))}
    left = (width - len(columns)) // 2
    text = {(x + left, y + 2) for x, column in enumerate(columns) for y, on in enumerate(column) if on}
    shadow = {(x, y + 1) for x, y in band} - band
    return width, height + 1, [(WORD_SHADOW, shadow), (RIBBON_EDGE, edge), (RIBBON_FILL, band - edge - text), (RIBBON_TEXT, text)]


# ---------------------------------------------------------------------------

MARKER = re.compile(r'(<!--logo:(mark|word|ribbon) (\d+)([^>]*?)-->)(.*?)(<!--/logo:\2-->)', re.S)
ICON_LINK = re.compile(r'<link rel="icon"[^>]*>')


def main():
    rows = read_png(LOGO_PNG)
    pieces = {'mark': mark_layers(rows), 'word': word_layers(), 'ribbon': ribbon_layers()}
    mark = pieces['mark']

    def fill_markers(text):
        def one(m):
            width, height, layers = pieces[m.group(2)]
            return m.group(1) + svg(width, height, layers, int(m.group(3)), m.group(4)) + m.group(6)
        return MARKER.sub(one, text)

    icon = svg(*mark[:2], mark[2], 0)
    # The icon as a data: address, with no > in it, so ICON_LINK finds the whole tag.
    icon_link = '<link rel="icon" href="data:image/svg+xml,' + quote(icon.replace('"', "'"), safe=" =:/'") + '">'

    for rel in ['platform/app/components/SiteLogo.vue', 'platform/app/editor/components/EditorBrand.vue', 'web/player/player.html']:
        path = ROOT / rel
        text = path.read_text()
        new = fill_markers(text)
        if rel.endswith('.html'):
            new = ICON_LINK.sub(lambda _: icon_link, new, count=1)
        if not MARKER.search(text):
            sys.exit(f'{rel} has no <!--logo:...--> markers')
        if new != text:
            path.write_text(new)
            print('wrote', rel)

    public = ROOT / 'platform' / 'public'
    (public / 'favicon.svg').write_text(icon + '\n')
    write_png(public / 'favicon-32.png', scaled(rows, 2))
    # A home-screen icon, 180 x 180: 10x with a margin, on the site's dark purple.
    big = scaled(rows, 10, pad=10)
    write_png(public / 'apple-touch-icon.png', [[px if px[3] else (28, 17, 51, 255) for px in row] for row in big])
    print('wrote platform/public/favicon.svg, favicon-32.png, apple-touch-icon.png')


if __name__ == '__main__':
    main()
