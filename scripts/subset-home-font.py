"""Regenerate the optional mobile Inter face with fonttools 4.69.1 and brotli 1.2.1.

Run from the repository root after npm ci. This is not a build dependency.
The original Inter license is in public/fonts/inter-license.txt.
"""

from fontTools.subset import main
from fontTools.ttLib import TTFont

source = "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"
target = "app/inter-home.woff2"
core = (
    "U+0020-007E,U+00A0,U+00A9,U+00AE,U+00B7,U+00D7,U+2010-2027,"
    "U+2030-203A,U+20AC,U+2122,U+2190-2199,U+2212,U+FEFF"
)
main([
    source,
    "--unicodes=" + core,
    "--layout-features=kern,liga,calt,rlig,locl,ccmp,mark,mkmk,clig",
    "--flavor=woff2",
    "--output-file=" + target,
])

# If the underlying font changes, sync the remaining ranges with app/fonts.ts.
extra = set(TTFont(source).getBestCmap()) - set(TTFont(target).getBestCmap()) - {0}
ranges = []
for code in sorted(extra):
    if ranges and ranges[-1][1] + 1 == code:
        ranges[-1][1] = code
    else:
        ranges.append([code, code])
print(",".join(f"U+{a:04X}" if a == b else f"U+{a:04X}-{b:04X}" for a, b in ranges))
