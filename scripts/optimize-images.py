"""產生不放大的 WebP 衍生圖；保留原圖，使用來源雜湊確保快取版本正確。"""
from pathlib import Path
from io import BytesIO
import argparse
import base64
import hashlib
import json
import re
try:
    from PIL import Image, ImageOps
except ImportError:
    raise SystemExit('圖片檢查與建圖需要 Pillow，請將 PYTHON 設為已安裝 Pillow 的 Python 3 執行檔。')

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--check', action='store_true', help='只解碼清單內的衍生圖與分享圖，不建立或改寫檔案')
if parser.parse_args().check:
    manifest = json.loads((ROOT / 'content/image-manifest.json').read_text())
    social = json.loads((ROOT / 'content/work-social-images.json').read_text())
    variants = [item for info in manifest.values() for item in info['variants']]
    # Image.open 只讀標頭，必須 load 才會看見壓縮資料損毀。
    for item in [*variants, *social.values()]:
        target = ROOT / item['src'].lstrip('/')
        try:
            with Image.open(target) as image:
                image.load()
                if image.size != (item['width'], item['height']):
                    raise SystemExit(f'{target} 圖片尺寸與清單不符')
        except OSError as error:
            raise SystemExit(f'{target} 無法解碼：{error}')
    print(f'圖片解碼及尺寸通過：{len(variants)} 張衍生圖、{len(social)} 張分享圖。')
    raise SystemExit

OUTPUT = ROOT / 'images/responsive'
OUTPUT.mkdir(parents=True, exist_ok=True)
catalog = json.loads((ROOT / 'content/gallery.json').read_text())
# 檔案索引只用路徑；保留作品資料中的原始版本網址供頁面及分享圖追溯。
posters = {video['poster'].split('?')[0] for group in catalog for work in group['works'] for video in work.get('videos', [])}
# 從服務與城市頁的選款編號取得需要微型圖的作品。
pick_ids = {code for directory in ('services', 'cities')
            for page in (ROOT / directory).rglob('index.html')
            for codes in re.findall(r'data-work-picks="([^"]+)"', page.read_text())
            for code in codes.split()}
# 聯絡頁獨立使用 F002，即使日後精選卡換款，也要保留其預覽。
pick_ids.add('F002')
# 花架快速捲動時需要逐款預覽，與精選卡共用同款圖片，不另列作品編號。
pick_ids.update(work['id'] for group in catalog if group['id'] == 'opening-stands' for work in group['works'])
picks = {work['photos'][0]['src'].split('?')[0] for group in catalog for work in group['works'] if work['id'] in pick_ids}
manifest = {}
for source in sorted((ROOT / 'images').rglob('*')):
    if not source.is_file() or source.suffix.lower() not in {'.jpg', '.jpeg', '.webp', '.png'}:
        continue
    if any(part in {'responsive', 'social', 'favicon_io'} for part in source.relative_to(ROOT).parts):
        continue
    original = source.read_bytes()
    # 編碼參數納入 key；日後調整畫質不會覆用舊快取。
    digest = hashlib.sha256(original + b'webp-q84-lanczos-v1').hexdigest()[:12]
    with Image.open(source) as raw:
        image = ImageOps.exif_transpose(raw).convert('RGB')
        width, height = image.size
        variants = []
        for size in sorted({w for w in [320, 360, 480, 640, 960, 1280, 1600, min(width, 1600)] if w <= width}):
            target = OUTPUT / f'{source.stem}-{digest}-{size}w.webp'
            resized = image.resize((size, round(height * size / width)), Image.Resampling.LANCZOS)
            if not target.exists():
                resized.save(target, 'WEBP', quality=84, method=6, icc_profile=raw.info.get('icc_profile', b''))
            variants.append({'src': '/' + str(target.relative_to(ROOT)), 'width': size, 'height': resized.height, 'bytes': target.stat().st_size})
        url = '/' + str(source.relative_to(ROOT))
        manifest[url] = {'width': width, 'height': height, 'originalBytes': len(original), 'sourceSha256': hashlib.sha256(original).hexdigest(), 'variants': variants}
        # 影片封面及選款照片共用微型預覽的編碼方式，避免新增手機首屏請求。
        if url in posters or url in picks:
            image.thumbnail((64, 64), Image.Resampling.LANCZOS)
            buffer = BytesIO()
            image.save(buffer, 'WEBP', quality=50, method=6)
            preview = base64.b64encode(buffer.getvalue()).decode('ascii')
            if url in posters:
                manifest[url]['posterPreview'] = preview
            if url in picks:
                manifest[url]['pickPreview'] = preview

(ROOT / 'content/image-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'sources': len(manifest), 'variants': sum(len(v['variants']) for v in manifest.values()), 'note': '原圖未修改；衍生圖按需下載，不代表單頁傳輸量。'}, ensure_ascii=False))

# 通訊工具取得獨立作品頁的 JPEG 分享圖；只轉檔及縮小，不裁切花束或放大低解析照片。
social_output = ROOT / 'images/social'
social_output.mkdir(parents=True, exist_ok=True)
work_social = {}
for group in catalog:
    for work in group['works']:
        source = ROOT / work['photos'][0]['src'].split('?')[0].lstrip('/')
        digest = hashlib.sha256(source.read_bytes() + b'jpeg-q88-max1200-v1').hexdigest()[:12]
        target = social_output / f"work-{work['id'].lower()}-{digest}.jpg"
        with Image.open(source) as raw:
            image = ImageOps.exif_transpose(raw).convert('RGB')
            image.thumbnail((1200, 1200), Image.Resampling.LANCZOS)
            if not target.exists():
                image.save(target, 'JPEG', quality=88, optimize=True)
            work_social[work['id']] = {'src': '/' + str(target.relative_to(ROOT)), 'width': image.width, 'height': image.height, 'source': work['photos'][0]['src']}
(ROOT / 'content/work-social-images.json').write_text(json.dumps(work_social, ensure_ascii=False, indent=2) + '\n')
print(f'作品分享 JPEG 完成：{len(work_social)} 件。')
