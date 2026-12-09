# Renders the plugin icon at the sizes the market and the OS want.
# Source of truth is icon.svg; everything under assets/ is generated.
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Output dir is overridable because the host may not let a child process write
# into the plugin folder directly; the caller copies the files in afterwards.
ASSETS = os.environ.get('ICON_OUT') or os.path.join(ROOT, 'assets')
os.makedirs(ASSETS, exist_ok=True)

BG = [(47, 158, 143), (63, 111, 216)]  # #2f9e8f -> #3f6fd8, top-left to bottom-right
WHITE = (255, 255, 255)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def render(size):
    ss = 4  # supersample, then shrink: the only antialiasing available here
    n = size * ss
    img = Image.new('RGBA', (n, n), (0, 0, 0, 0))

    grad = Image.new('RGB', (n, n))
    px = grad.load()
    for y in range(n):
        for x in range(n):
            px[x, y] = lerp(BG[0], BG[1], (x + y) / (2 * (n - 1)))
    grad = grad.convert('RGBA')

    mask = Image.new('L', (n, n), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, n - 1, n - 1], radius=round(n * 16 / 64), fill=255)
    img.paste(grad, (0, 0), mask)

    d = ImageDraw.Draw(img)
    # three text lines, from 14/64, each 2.4/64 wide
    w = max(1, round(n * 2.4 / 64))
    for y, x1 in ((23, 38), (32, 50), (41, 32)):
        d.line([(n * 14 / 64, n * y / 64), (n * x1 / 64, n * y / 64)], fill=WHITE, width=w)
    # two accent dots
    for cx, cy in ((46, 23), (38, 41)):
        r = n * 3.6 / 64
        d.ellipse([n * cx / 64 - r, n * cy / 64 - r, n * cx / 64 + r, n * cy / 64 + r], fill=WHITE)

    return img.resize((size, size), Image.LANCZOS)


for size, name in ((180, 'icon-180.png'), (120, 'icon-120.png'), (64, 'icon-64.png')):
    render(size).save(os.path.join(ASSETS, name))
    print(name, size)
