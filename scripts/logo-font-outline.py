#!/usr/bin/env python
"""
把 logo 环上的 LAK 文字，从「依赖系统字体渲染」改成「矢量轮廓」

── 为什么必须这么做 ─────────────────────────────────────────────────
原版用 <textPath> + font-family 渲染 LAK。问题：
  1. 字体不随文件走 —— 同一个 logo 在 MetaMask / 交易所 / 浏览器里可能显示成**不同字形**
  2. 要「古朴」就得靠字体，而字体在别人机器上不一定有
转成路径后：字形是画出来的，**任何环境逐像素一致**，且放大不糊（比转成图片更好）。

── 字形来源 ─────────────────────────────────────────────────────────
本机 C:\\Windows\\Fonts\\simkai.ttf（楷体，KaiTi）。楷体笔画带手写味，
比默认衬线更接近「古朴」。换字体只需改 FONT 常量。

── 用法 ─────────────────────────────────────────────────────────────
  python scripts/logo-font-outline.py            # 原地改写 assets/img/lak-logo.svg
  python scripts/logo-font-outline.py --font C:\\Windows\\Fonts\\simfang.ttf
  python scripts/logo-font-outline.py --size 23 --radius 206

⚠️ 依赖 fontTools（本次实测 4.65.0）。缺了就 pip install fonttools。
⚠️ 这是**第二步**：先跑 node scripts/apply-logo-tweaks.js（改八卦/太极/去域名），
   再跑本脚本。顺序反了锚点找不到，脚本会直接报错退出。
"""
import sys

sys.exit(
    "retired: the official LAK logo is assets/img/lak-logo.svg "
    "(same mark as assets/brand/ and listing-assets/). "
    "This script rewrites the old eye mark and must not be run."
)

import argparse
import math
import os
import re

try:
    from fontTools.ttLib import TTFont
    from fontTools.pens.svgPathPen import SVGPathPen
except ImportError:
    sys.exit("缺少 fontTools。请先执行：pip install fonttools")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SVG = os.path.join(ROOT, "assets", "img", "lak-logo.svg")

CFG = {
    "font": r"C:\Windows\Fonts\simkai.ttf",
    "size": 23,          # 字号（px）
    "radius": 206,       # 环字基线半径（原版在 ~200-208）
    "cx": 256,
    "cy": 256,
    "text": "LAK",
}

# 环字所在角度（SVG 极坐标：0°=右、-90°=正上）。
# 与 apply-logo-tweaks.js 里太极的角度（正上/60°/…）**错开 30°**，两者交替成一圈：
#   太极  -90° / -30° / 30° / 90° / 150° / 210°
#   LAK   -60° /   0° / 60° / 120° / 180° / 240°
RING_ANGLES = [-60, 0, 60, 120, 180, 240]


def build_outline(font_path, size, radius, word, cx, cy):
    font = TTFont(font_path, fontNumber=0)
    upm = font["head"].unitsPerEm
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    k = size / upm
    hor = font["hmtx"]

    def glyph(ch):
        """返回 (SVG path d, 前进宽度)。找不到字形就返回 None"""
        code = ord(ch)
        if code not in cmap:
            return None
        name = cmap[code]
        pen = SVGPathPen(gs)
        gs[name].draw(pen)
        return pen.getCommands(), hor[name][0]

    # 先取出 "LAK" 三个字形，之后在 RING_ANGLES 的每个角度上复用
    items = []
    total = 0.0
    for ch in word:
        g = glyph(ch)
        if not g:
            print(f"  ⚠️ 字体里没有 '{ch}'，跳过")
            continue
        items.append((g[0], g[1]))
        total += g[1]
    if not total:
        sys.exit("❌ 一个字形都没取到")

    word_px = total * k
    span_deg = math.degrees(word_px / radius)

    out = [
        "  <!-- 环字 LAK ×6：与 6 个太极交替排成一圈",
        "       矢量轮廓，由 scripts/logo-font-outline.py 从楷体抽取，不依赖任何系统字体 -->",
        '  <g fill="url(#gold)">',
    ]
    for base in RING_ANGLES:
        walked = 0.0
        for d, adv in items:
            center_px = (walked + adv / 2.0) * k
            # 以 base 为中心左右展开；rot = θ + 90 让字的「上」朝外（与真硬币一致）
            theta = base - span_deg / 2.0 + math.degrees(center_px / radius)
            a = math.radians(theta)
            x = cx + math.cos(a) * radius
            y = cy + math.sin(a) * radius
            # ⚠️ y 轴翻转：字体坐标 y 向上，SVG y 向下 → scale(k,-k)
            out.append(
                f'    <path d="{d}" transform="translate({x:.2f} {y:.2f}) '
                f'rotate({theta + 90:.3f}) scale({k:.6f} {-k:.6f}) '
                f'translate({-adv / 2.0:.1f} 0)"/>'
            )
            walked += adv
    out.append("  </g>")
    return "\n".join(out), len(items) * len(RING_ANGLES)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--font")
    ap.add_argument("--size", type=float)
    ap.add_argument("--radius", type=float)
    args = ap.parse_args()

    cfg = dict(CFG)
    if args.font:
        cfg["font"] = args.font
    if args.size:
        cfg["size"] = args.size
    if args.radius:
        cfg["radius"] = args.radius

    if not os.path.exists(cfg["font"]):
        sys.exit(f"找不到字体文件：{cfg['font']}")

    if not os.path.exists(SVG):
        sys.exit(f"找不到 logo：{SVG}")
    svg = open(SVG, encoding="utf-8").read()

    print(f"字体   : {cfg['font']}")
    print(f"字号   : {cfg['size']}   半径: {cfg['radius']}")

    block, n = build_outline(cfg["font"], cfg["size"], cfg["radius"], cfg["text"], cfg["cx"], cfg["cy"])
    print(f"字形   : 共放置 {n} 个")

    # 替换掉含 #arcTop 的整个 <text>...</text>
    pat = re.compile(r"[ \t]*<text[^>]*>\s*<textPath[^>]*#arcTop[\s\S]*?</textPath>\s*</text>\s*")
    if not pat.search(svg):
        sys.exit("❌ 找不到环字的 <text> 块（锚点未命中）。是否忘了先跑 apply-logo-tweaks.js？")
    svg = pat.sub(block + "\n\n", svg, count=1)

    open(SVG, "w", encoding="utf-8").write(svg)
    print(f"已写入 : {SVG}")
    print(f"大小   : {len(svg.encode('utf-8')) / 1024:.1f} KB")
    print(f"自检   : 残留 <textPath> = {svg.count('<textPath')}   矢量环字 path 数 = {svg.count('scale(')}")


if __name__ == "__main__":
    main()
