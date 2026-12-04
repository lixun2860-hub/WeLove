"""Create local-only contact sheets and browser-ready copies; never modify originals."""
from pathlib import Path
from PIL import Image, ImageOps, ImageDraw
import pillow_heif
import json
import re
import sys

pillow_heif.register_heif_opener()
SOURCE = Path(r"C:\Users\86135\Pictures")
ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / ".qa"
OUTPUT = ROOT / "assets" / "photos"


def catalog():
    return sorted(p for p in SOURCE.iterdir() if p.suffix.lower() in {".heic", ".jpg", ".jpeg", ".png"})


def contact_sheets():
    QA.mkdir(exist_ok=True)
    files = catalog()
    sampled = sorted(set(files[::3] + files[-18:]))
    mapping = {str(i): p.name for i, p in enumerate(sampled)}
    (QA / "photo-index.json").write_text(json.dumps(mapping, ensure_ascii=False, indent=2), encoding="utf-8")
    cols, rows, cell_w, cell_h = 7, 5, 208, 230
    for page_start in range(0, len(sampled), cols * rows):
        sheet = Image.new("RGB", (cols * cell_w, rows * cell_h), "#f5f3ed")
        draw = ImageDraw.Draw(sheet)
        for local, path in enumerate(sampled[page_start:page_start + cols * rows]):
            idx = page_start + local
            x, y = (local % cols) * cell_w, (local // cols) * cell_h
            try:
                with Image.open(path) as raw:
                    im = ImageOps.exif_transpose(raw).convert("RGB")
                    im.thumbnail((198, 198))
                    sheet.paste(im, (x + (cell_w - im.width) // 2, y + (198 - im.height) // 2))
                    draw.text((x + 6, y + 201), f"{idx}: {path.name[0:10]}", fill="#202020")
                    draw.text((x + 6, y + 215), path.stem[-8:], fill="#202020")
            except Exception as exc:
                draw.text((x + 6, y + 201), f"{idx}: ERROR {type(exc).__name__}", fill="red")
        out = QA / f"contact-{page_start // (cols * rows) + 1}.jpg"
        sheet.save(out, quality=88)
        print(out, flush=True)


def export(selection):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    mapping = json.loads((QA / "photo-index.json").read_text(encoding="utf-8"))
    manifest = []
    for number, (index, title, category) in enumerate(selection, 1):
        filename = mapping[str(index)]
        original = SOURCE / filename
        with Image.open(original) as raw:
            image = ImageOps.exif_transpose(raw).convert("RGB")
            image.thumbnail((1920, 1920), Image.Resampling.LANCZOS)
            # Copy into a fresh image so no source EXIF or GPS can be retained.
            clean = Image.new("RGB", image.size)
            clean.paste(image)
            target = OUTPUT / f"photo-{number:02}.webp"
            clean.save(target, "WEBP", quality=84, method=6)
            thumbnail = clean.copy()
            thumbnail.thumbnail((720, 720), Image.Resampling.LANCZOS)
            thumb_target = OUTPUT / f"photo-{number:02}-thumb.webp"
            thumbnail.save(thumb_target, "WEBP", quality=78, method=6)
            date_parts = re.match(r"(\d{4})_(\d{2})_(\d{2})", filename)
            date = "-".join(date_parts.groups()) if date_parts else ""
            manifest.append({"id": f"photo-{number:02}", "src": f"assets/photos/{target.name}", "thumbnail": f"assets/photos/{thumb_target.name}", "title": title, "date": date, "category": category, "width": clean.width, "height": clean.height})
    (OUTPUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    if "--export" in sys.argv:
        export(json.loads((QA / "selection.json").read_text(encoding="utf-8")))
    else:
        contact_sheets()
