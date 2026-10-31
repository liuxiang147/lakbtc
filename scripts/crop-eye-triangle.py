#!/usr/bin/env python
"""
从参考图 assets/img/eye-crop.jpg 里裁出「三角形 + 权势之眼」，并做高清处理。

── 为什么用 Python ──────────────────────────────────────────────────
本项目其余部分都是 node，但 node 侧**没有任何图像库**（sharp / jimp / pngjs 全无），
而系统里装好了 Python + Pillow。图形处理交给它，其余仍归 node。
⚠️ 依赖：Pillow（本次实测 12.3.0）。缺了就 pip install pillow。

── ⚠️ 一个危险的坑 ─────────────────────────────────────────────────
Windows 的 C:\\WINDOWS\\system32\\convert.exe 是**磁盘格式转换工具**，
不是 ImageMagick 的 convert。任何脚本里都不要用 `convert` 处理图片。

── 用法 ─────────────────────────────────────────────────────────────
  python scripts/crop-eye-triangle.py --grid
      生成带 10% 百分比网格的预览图（output/eye-grid.png），用来**校准**裁切范围。
      裁之前先看它 —— 凭感觉猜坐标十次错九次。

  python scripts/crop-eye-triangle.py
      按下面 CROP 比例裁切 → 放大 → 锐化 → 输出 assets/img/eye-triangle.png

  python scripts/crop-eye-triangle.py --crop 0.12,0.03,0.88,0.94
      临时覆盖裁切比例（左,上,右,下，均为 0~1 的比例），用来试不同的框

  python scripts/crop-eye-triangle.py --mask
      额外输出一张**沿三角形边缘抠空**（背景透明）的版本 assets/img/eye-triangle-cut.png
"""
import sys

sys.exit(
    "retired: the official LAK logo is assets/img/lak-logo.svg "
    "(same mark as assets/brand/ and listing-assets/). "
    "This script crops the old eye mark and must not be run."
)

import argparse
import glob
import os

try:
    from PIL import Image, ImageFilter, ImageEnhance, ImageOps, ImageDraw, ImageFont
except ImportError:
    sys.exit("缺少 Pillow。请先执行：pip install pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "img")
PREVIEW_DIR = os.path.join(ROOT, "output")


def default_src():
    """
    🔴 优先用**高清原图**：loog/ 里那张（约 1080x749 / 1.3 MB）。
    assets/img/eye-crop.jpg 只是它的一个 440x319 局部截图 ——
    拿它放大等于把糊放大，越放越糊，永远得不到"高清"。没有原图才退回它。
    """
    hi = sorted(glob.glob(os.path.join(ROOT, "loog", "*.png")))
    if hi:
        return hi[0]
    return os.path.join(ROOT, "assets", "img", "eye-crop.jpg")


# ── 裁切比例（左, 上, 右, 下），0~1。用 --grid 校准后改这里 ──────────────
CROP = (0.24, 0.15, 0.66, 0.72)

# ── 输出尺寸：目标高度（宽按比例）。放大用 LANCZOS，插值质量最高 ────────
TARGET_H = 1024

# ── 增强强度（1.0 = 不变）─────────────────────────────────────────────
SHARPEN_RADIUS = 2.0      # 反锐化掩模半径
SHARPEN_PERCENT = 160     # 锐化强度 %
SHARPEN_THRESHOLD = 2     # 忽略的噪声阈值（避免把 JPEG 噪点一起放大）
CONTRAST = 1.14           # 对比度
COLOR = 1.06              # 饱和度（铜版画的暖褐色调略微提一点）


def load_source(path):
    if not os.path.exists(path):
        sys.exit(f"找不到源图：{path}")
    im = Image.open(path)
    return im.convert("RGB")


def make_grid_preview(im):
    """在图上叠 10% 网格与百分比标注，用来读坐标"""
    # 只在放大后不超 ~1500px 时才 2× —— 太大反而看不清网格标签
    scale = 2 if im.width * 2 <= 1500 else 1
    big = im.resize((im.width * scale, im.height * scale), Image.Resampling.NEAREST)
    d = ImageDraw.Draw(big)
    try:
        font = ImageFont.truetype("arial.ttf", 16)
    except Exception:
        font = ImageFont.load_default()

    for i in range(1, 10):
        x = int(big.width * i / 10)
        y = int(big.height * i / 10)
        d.line([(x, 0), (x, big.height)], fill=(255, 0, 0), width=1)
        d.line([(0, y), (big.width, y)], fill=(255, 0, 0), width=1)
        d.text((x + 3, 3), str(i * 10), fill=(255, 60, 60), font=font)
        d.text((3, y + 3), str(i * 10), fill=(255, 60, 60), font=font)

    # 四边再加 5% 细刻度，便于读半格
    for i in range(1, 20, 2):
        x = int(big.width * i / 20)
        y = int(big.height * i / 20)
        d.line([(x, 0), (x, 14)], fill=(0, 200, 255), width=1)
        d.line([(0, y), (14, y)], fill=(0, 200, 255), width=1)

    os.makedirs(PREVIEW_DIR, exist_ok=True)
    out = os.path.join(PREVIEW_DIR, "eye-grid.png")
    big.save(out)
    print(f"网格预览已输出 : {out}")
    print(f"  源图尺寸     : {im.width} x {im.height}")
    print("  红字 = 百分比，青刻度 = 5% 半格。读好后改脚本里的 CROP 或用 --crop 试。")


def enhance(im):
    """裁切 → 放大 → 去噪 → 锐化 → 调色。顺序不能乱：
    必须先放大再锐化，否则锐化出来的细节会被后续插值糊掉。"""
    w, h = im.size
    l, t, r, b = CROP
    box = (int(w * l), int(h * t), int(w * r), int(h * b))
    crop = im.crop(box)

    # 放大：LANCZOS 在"照片/插画放大"上比 BICUBIC 更锐、比 NEAREST 平滑
    scale = TARGET_H / crop.height
    new_size = (max(1, int(crop.width * scale)), TARGET_H)
    up = crop.resize(new_size, Image.Resampling.LANCZOS)

    # 先去噪（锐化会把噪点一起放大，故顺序不能反）
    den = up.filter(ImageFilter.MedianFilter(size=3))
    den = Image.blend(up, den, 0.35)

    # 反锐化掩模：这是"看起来变高清"最有效的一步
    sharp = den.filter(
        ImageFilter.UnsharpMask(
            radius=SHARPEN_RADIUS, percent=SHARPEN_PERCENT, threshold=SHARPEN_THRESHOLD
        )
    )

    # 自动色阶 + 对比度/饱和度微调
    out = ImageOps.autocontrast(sharp, cutoff=1)
    out = ImageEnhance.Contrast(out).enhance(CONTRAST)
    out = ImageEnhance.Color(out).enhance(COLOR)
    return crop, out


def cut_triangle(im):
    """
    沿三角形边缘抠空，背景透明。
    ⚠️ 这是**近似**：按三角形顶点连线做多边形蒙版，不是逐像素描边。
       铜版画的边缘本来就有排线毛刺，硬抠会留下锯齿 —— 故留一点内缩。
    """
    w, h = im.size
    # 顶点比例按 --grid 校准后的经验值：上顶点居中，底边两角贴近下缘
    apex = (0.50, 0.035)
    left = (0.125, 0.945)
    right = (0.875, 0.945)
    inset = 0.012  # 向内收一点，避免把外框排线一起留下

    def p(pt):
        x = pt[0] + (inset if pt[0] < 0.5 else -inset)
        y = min(0.999, pt[1] - inset)
        return (x * w, y * h)

    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).polygon([p(apex), p(left), p(right)], fill=255)

    out = im.convert("RGBA")
    out.putalpha(mask)
    return out


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("--grid", action="store_true", help="输出带百分比网格的校准预览")
    ap.add_argument("--crop", help="覆盖裁切比例，格式 左,上,右,下")
    ap.add_argument("--src", help="指定源图（默认自动用 loog/ 里的高清原图）")
    ap.add_argument("--mask", action="store_true", help="额外输出三角形抠空（透明背景）版")
    args = ap.parse_args()

    global CROP
    if args.crop:
        parts = [float(x) for x in args.crop.split(",")]
        if len(parts) != 4:
            sys.exit("--crop 需要 4 个数字：左,上,右,下")
        CROP = tuple(parts)

    src = args.src or default_src()
    im = load_source(src)
    print(f"源图 : {src}")
    print(f"       {im.width} x {im.height}")

    if args.grid:
        make_grid_preview(im)
        return

    crop, out = enhance(im)
    dst = os.path.join(OUT_DIR, "eye-triangle.png")
    out.save(dst)
    print(f"裁切框 : {CROP}  →  源图内像素 {crop.size[0]}x{crop.size[1]}")
    print(f"输出   : {dst}")
    print(f"         放大到 {out.size[0]} x {out.size[1]}（LANCZOS）")
    print(f"         锐化 radius={SHARPEN_RADIUS} percent={SHARPEN_PERCENT} threshold={SHARPEN_THRESHOLD}")
    print(f"         文件 {os.path.getsize(dst)/1024:.1f} KB")

    if args.mask:
        cut = cut_triangle(out)
        dst2 = os.path.join(OUT_DIR, "eye-triangle-cut.png")
        cut.save(dst2)
        print(f"抠空版 : {dst2}  {os.path.getsize(dst2)/1024:.1f} KB")


if __name__ == "__main__":
    main()
