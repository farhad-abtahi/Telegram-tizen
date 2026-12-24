"""Makes the .woff copies of public/fonts/*.woff2 (needed by Tizen 2.3 / 2.4). Only when the fonts change:
    pip install fonttools brotli && python3 scripts/legacy/fonts.py"""
import glob
from fontTools.ttLib import TTFont

for f in glob.glob('public/fonts/*.woff2'):
    font = TTFont(f)
    font.flavor = 'woff'
    font.save(f[:-1])
    print(f[:-1])
