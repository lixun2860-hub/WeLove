"""Convert a local, validated upload to an EXIF-free browser-compatible WebP."""
import argparse
import json
import warnings
from pathlib import Path

from PIL import Image, ImageOps
import pillow_heif
from photo_metadata import extract_photo_metadata

pillow_heif.register_heif_opener()
Image.MAX_IMAGE_PIXELS = 50_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)

parser = argparse.ArgumentParser()
parser.add_argument('--input', required=True)
parser.add_argument('--output', required=True)
args = parser.parse_args()

with Image.open(Path(args.input)) as original:
    # Keep capture metadata in the authenticated JSON response, not image bytes.
    metadata = extract_photo_metadata(original)
    # All conversions re-encode pixels. No GPS/EXIF/original filename is retained.
    image = ImageOps.exif_transpose(original)
    image.thumbnail((2560, 2560), Image.Resampling.LANCZOS)
    image = image.convert('RGBA' if 'A' in image.getbands() else 'RGB')
    # A fresh pixel image also prevents implicit copying of ICC/XMP/EXIF info.
    clean = Image.new(image.mode, image.size)
    clean.paste(image)
    clean.save(Path(args.output), format='WEBP', quality=86, method=4, exif=b'', xmp=b'', icc_profile=b'')
    print(json.dumps({'width': clean.width, 'height': clean.height, 'type': 'image/webp', **metadata}))
