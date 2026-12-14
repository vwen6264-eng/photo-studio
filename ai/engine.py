#!/usr/bin/env python3
"""
Photo Studio v2.0 本地 ONNX AI 与无损图片工具引擎（纯 onnxruntime + Pillow + numpy，零 PyTorch）
子命令：
  status                                  检查已安装的本地模型状态
  rembg <src> <dst>                       使用 u2net.onnx 标准版抠图去背景（输出透明 PNG）
  compress <src> <dst> [fmt] [quality]    无损另存压缩 / 转格式 (webp/jpg/png)
  trim <src> <dst>                        自动裁切白边 / 透明边
  ocr-file <src>                          单图 PP-OCRv4 识字
  ocr-index <vault_root> <data_dir> [max] 增量批量 OCR 索引写入 ocr-index.json
  clip-index <vault_root> <data_dir> [max] 增量批量计算 CLIP 视觉向量写入 clip-embeddings.npz
  clip-search <vault_root> <data_dir> <query> [top_k]   中英文自然语言语义搜图
  image-search <vault_root> <data_dir> <img_path> [top_k] 外部图片以图搜图（优先 CLIP，回退 dHash）
"""
import sys, os, json, hashlib, pathlib
import numpy as np
from PIL import Image, ImageChops

BASE = pathlib.Path(__file__).resolve().parent.parent
MODELS = pathlib.Path(r'D:\软件\photo studio\models') if pathlib.Path(r'D:\软件\photo studio\models').exists() else (BASE / 'models')
U2NET_PATH = MODELS / 'u2net.onnx'
CLIP_DIR = MODELS / 'clip'
PICS = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'}
TYPES = PICS | {'.ai', '.eps', '.pdf', '.psd', '.tif', '.tiff'}
SKIP = {'workbench', '.photo-studio', '.workbuddy', 'mainframe-landing', 'node_modules', '.git'}

def find_vision_onnx():
    for name in ('vision_q.onnx', 'vision.onnx', 'model_quantized.onnx', 'model.onnx'):
        p = CLIP_DIR / name
        if p.exists() and p.stat().st_size > 1_000_000:
            return p
    return None

def find_text_onnx():
    p = CLIP_DIR / 'text.onnx'
    return p if p.exists() and p.stat().st_size > 1_000_000 else None

def iter_assets(vault_root, data_dir):
    root = pathlib.Path(vault_root)
    previews = root / data_dir / 'previews'
    items = []
    for f in sorted(root.rglob('*')):
        if not f.is_file(): continue
        parts = f.relative_to(root).parts
        if any(p.startswith('.') or p in SKIP for p in parts): continue
        ext = f.suffix.lower()
        if ext not in TYPES: continue
        rel = f.relative_to(root).as_posix()
        src = f if ext in PICS else previews / (hashlib.sha256(rel.encode()).hexdigest() + '.jpg')
        if src.exists():
            items.append((rel, src))
    return items

def load_rgb(path):
    with Image.open(path) as im:
        if im.mode in ('RGBA', 'LA', 'P'):
            im = im.convert('RGBA')
            bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
            bg.alpha_composite(im)
            return bg.convert('RGB')
        return im.convert('RGB')

def cmd_status():
    v = find_vision_onnx()
    t = find_text_onnx()
    tok = CLIP_DIR / 'tokenizer.json'
    has_ocr = False
    try:
        import rapidocr_onnxruntime  # noqa
        has_ocr = True
    except Exception:
        pass
    print(json.dumps({
        'u2net': U2NET_PATH.exists(),
        'ocr': has_ocr,
        'clip_vision': bool(v),
        'clip_text': bool(t and tok.exists()),
        'models_dir': str(MODELS)
    }, ensure_ascii=False))

def cmd_rembg(src, dst):
    import onnxruntime as ort
    if not U2NET_PATH.exists():
        raise RuntimeError('未找到 u2net.onnx 模型')
    orig = Image.open(src).convert('RGBA')
    w, h = orig.size
    rgb = load_rgb(src).resize((320, 320), Image.LANCZOS)
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    arr = ((arr - mean) / std).transpose(2, 0, 1)[None, ...]
    sess = ort.InferenceSession(str(U2NET_PATH), providers=['CPUExecutionProvider'])
    inp_name = sess.get_inputs()[0].name
    out = sess.run(None, {inp_name: arr})[0][0, 0]
    mn, mx = float(out.min()), float(out.max())
    norm = (out - mn) / (mx - mn + 1e-8)
    mask = Image.fromarray((norm * 255).astype(np.uint8)).resize((w, h), Image.LANCZOS)
    res = orig.copy()
    res.putalpha(mask)
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    res.save(dst, format='PNG')
    print(json.dumps({'ok': True, 'dst': str(dst)}))

def cmd_compress(src, dst, fmt='webp', quality=85):
    im = Image.open(src)
    ext_map = {'.jpg': 'JPEG', '.jpeg': 'JPEG', '.png': 'PNG', '.webp': 'WEBP', '.avif': 'AVIF'}
    fmt_u = ext_map.get(pathlib.Path(src).suffix.lower(), 'JPEG') if fmt == 'same' else fmt.upper()
    if fmt_u in ('JPG', 'JPEG'):
        im = load_rgb(src)
        fmt_u = 'JPEG'
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    save_kw = {'optimize': True}
    if fmt_u in ('JPEG', 'WEBP', 'AVIF'):
        save_kw['quality'] = int(quality)
    try:
        im.save(dst, format=fmt_u, **save_kw)
    except Exception:
        # Fallback if AVIF plugin is missing in Pillow
        if fmt_u == 'AVIF':
            dst = str(pathlib.Path(dst).with_suffix('.webp'))
            im.save(dst, format='WEBP', quality=int(quality), optimize=True)
        else:
            raise
    print(json.dumps({'ok': True, 'dst': str(dst), 'size': pathlib.Path(dst).stat().st_size}))

def cmd_resize(src, dst, mode='longside', val='1200'):
    im = Image.open(src)
    w, h = im.size
    v = float(val)
    if mode == 'percent':
        scale = max(0.05, min(4.0, v / 100.0))
        nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
    else:
        long_side = max(w, h)
        scale = min(4.0, max(16.0, v) / max(1, long_side))
        nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
    out = im.resize((nw, nh), Image.LANCZOS)
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    ext = pathlib.Path(dst).suffix.lower()
    if ext in ('.jpg', '.jpeg') and out.mode not in ('RGB', 'L'):
        out = out.convert('RGB')
    out.save(dst, quality=92, optimize=True) if ext in ('.jpg', '.jpeg', '.webp') else out.save(dst)
    print(json.dumps({'ok': True, 'dst': str(dst), 'width': nw, 'height': nh, 'size': pathlib.Path(dst).stat().st_size}))

def cmd_transform(src, dst, opts_json):
    opts = json.loads(opts_json)
    im = Image.open(src)
    w, h = im.size
    crop = opts.get('crop')
    if crop and len(crop) == 4:
        x0 = max(0, min(w - 1, round(crop[0] * w)))
        y0 = max(0, min(h - 1, round(crop[1] * h)))
        x1 = max(x0 + 1, min(w, round((crop[0] + crop[2]) * w)))
        y1 = max(y0 + 1, min(h, round((crop[1] + crop[3]) * h)))
        im = im.crop((x0, y0, x1, y1))
    rot = int(opts.get('rotate', 0)) % 360
    if rot:
        im = im.rotate(-rot, expand=True)
    if opts.get('flipH'):
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    if opts.get('flipV'):
        im = im.transpose(Image.FLIP_TOP_BOTTOM)
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    ext = pathlib.Path(dst).suffix.lower()
    if ext in ('.jpg', '.jpeg') and im.mode not in ('RGB', 'L'):
        im = im.convert('RGB')
    im.save(dst, quality=92, optimize=True) if ext in ('.jpg', '.jpeg', '.webp') else im.save(dst)
    print(json.dumps({'ok': True, 'dst': str(dst), 'width': im.size[0], 'height': im.size[1], 'size': pathlib.Path(dst).stat().st_size}))

def cmd_trim(src, dst):
    im = Image.open(src)
    if im.mode in ('RGBA', 'LA'):
        bbox = im.getchannel('A').getbbox()
    else:
        rgb = im.convert('RGB')
        bg = Image.new('RGB', rgb.size, rgb.getpixel((0, 0)))
        diff = ImageChops.difference(rgb, bg)
        bbox = diff.point(lambda p: 255 if p > 18 else 0).getbbox()
    cropped = im.crop(bbox) if bbox else im
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    cropped.save(dst)
    print(json.dumps({'ok': True, 'dst': str(dst), 'size': list(cropped.size)}))

def get_ocr():
    from rapidocr_onnxruntime import RapidOCR
    return RapidOCR()

def cmd_ocr_file(src):
    ocr = get_ocr()
    res, _ = ocr(str(src))
    lines = [r[1] for r in (res or []) if r and len(r) >= 2 and float(r[2]) >= 0.55]
    print(json.dumps({'ok': True, 'text': ' '.join(lines), 'lines': lines}, ensure_ascii=False))

def cmd_ocr_index(vault_root, data_dir, limit=200):
    root = pathlib.Path(vault_root)
    idx_path = root / data_dir / 'ocr-index.json'
    db = json.loads(idx_path.read_text(encoding='utf-8')) if idx_path.exists() else {}
    items = [(rel, src) for rel, src in iter_assets(vault_root, data_dir) if rel not in db]
    if not items:
        print(json.dumps({'ok': True, 'done': 0, 'total': len(db)}))
        return
    ocr = get_ocr()
    done = 0
    for rel, src in items[:int(limit)]:
        try:
            res, _ = ocr(str(src))
            lines = [r[1] for r in (res or []) if r and len(r) >= 2 and float(r[2]) >= 0.55]
            db[rel] = ' '.join(lines)
        except Exception:
            db[rel] = ''
        done += 1
        if done % 25 == 0:
            idx_path.write_text(json.dumps(db, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    idx_path.parent.mkdir(parents=True, exist_ok=True)
    idx_path.write_text(json.dumps(db, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(json.dumps({'ok': True, 'done': done, 'remaining': max(0, len(items) - done), 'total': len(db)}))

def encode_image_clip(sess, img_path):
    rgb = load_rgb(img_path).resize((224, 224), Image.BICUBIC)
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    mean = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
    std = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
    x = ((arr - mean) / std).transpose(2, 0, 1)[None, ...].astype(np.float32)
    inp_name = sess.get_inputs()[0].name
    outs = sess.run(None, {inp_name: x})
    # Pick 2D [1, 512] image embedding output
    vec = None
    for o in outs:
        if o.ndim == 2 and o.shape[-1] in (512, 768):
            vec = o[0]
            break
    if vec is None:
        vec = outs[0].reshape(-1)[:512]
    norm = np.linalg.norm(vec) + 1e-8
    return (vec / norm).astype(np.float16)

def encode_text_clip(sess, query):
    from tokenizers import Tokenizer
    tok = Tokenizer.from_file(str(CLIP_DIR / 'tokenizer.json'))
    tok.enable_truncation(max_length=128)
    enc = tok.encode(query)
    ids = np.array([enc.ids], dtype=np.int64)
    mask = np.array([enc.attention_mask], dtype=np.int64)
    feeds = {}
    for inp in sess.get_inputs():
        if 'mask' in inp.name: feeds[inp.name] = mask
        elif 'type' in inp.name: feeds[inp.name] = np.zeros_like(ids)
        else: feeds[inp.name] = ids
    outs = sess.run(None, feeds)
    vec = outs[0][0] if outs[0].ndim == 2 else outs[0][0].mean(axis=0)
    norm = np.linalg.norm(vec) + 1e-8
    return (vec / norm).astype(np.float32)

def cmd_clip_index(vault_root, data_dir, limit=300):
    import onnxruntime as ort
    vpath = find_vision_onnx()
    if not vpath: raise RuntimeError('未找到 CLIP 视觉模型')
    root = pathlib.Path(vault_root)
    npz_path = root / data_dir / 'clip-embeddings.npz'
    existing_ids, existing_vecs = [], None
    if npz_path.exists():
        d = np.load(npz_path, allow_pickle=True)
        existing_ids = list(d['ids'])
        existing_vecs = d['vecs']
    known = set(existing_ids)
    todo = [(rel, src) for rel, src in iter_assets(vault_root, data_dir) if rel not in known]
    if not todo:
        print(json.dumps({'ok': True, 'done': 0, 'total': len(existing_ids)}))
        return
    sess = ort.InferenceSession(str(vpath), providers=['CPUExecutionProvider'])
    new_ids, new_vecs = [], []
    for rel, src in todo[:int(limit)]:
        try:
            new_vecs.append(encode_image_clip(sess, src))
            new_ids.append(rel)
        except Exception:
            pass
    if new_ids:
        mat = np.stack(new_vecs, axis=0)
        all_ids = existing_ids + new_ids
        all_vecs = mat if existing_vecs is None or len(existing_vecs) == 0 else np.concatenate([existing_vecs, mat], axis=0)
        npz_path.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(npz_path, ids=np.array(all_ids, dtype=object), vecs=all_vecs)
        total = len(all_ids)
    else:
        total = len(existing_ids)
    print(json.dumps({'ok': True, 'done': len(new_ids), 'remaining': max(0, len(todo) - len(new_ids)), 'total': total}))

def cmd_clip_search(vault_root, data_dir, query, top_k=80):
    import onnxruntime as ort
    tpath = find_text_onnx()
    npz_path = pathlib.Path(vault_root) / data_dir / 'clip-embeddings.npz'
    if not tpath or not npz_path.exists():
        print(json.dumps({'ok': False, 'reason': 'no_index', 'hits': []}))
        return
    sess = ort.InferenceSession(str(tpath), providers=['CPUExecutionProvider'])
    qvec = encode_text_clip(sess, query)
    d = np.load(npz_path, allow_pickle=True)
    ids, vecs = d['ids'], d['vecs'].astype(np.float32)
    sims = vecs @ qvec
    order = np.argsort(-sims)[:int(top_k)]
    hits = [[str(ids[i]), round(float(sims[i]), 4)] for i in order if sims[i] > 0.16]
    print(json.dumps({'ok': True, 'hits': hits}, ensure_ascii=False))

def dhash_img(path):
    g = load_rgb(path).convert('L').resize((9, 8), Image.LANCZOS)
    p = list(g.getdata())
    bits = ''.join('1' if p[r*9+c] > p[r*9+c+1] else '0' for r in range(8) for c in range(8))
    return int(bits, 2)

def cmd_image_search(vault_root, data_dir, query_img, top_k=60, mode='auto'):
    root = pathlib.Path(vault_root)
    npz_path = root / data_dir / 'clip-embeddings.npz'
    vpath = find_vision_onnx()
    if mode != 'visual' and vpath and npz_path.exists():
        import onnxruntime as ort
        sess = ort.InferenceSession(str(vpath), providers=['CPUExecutionProvider'])
        qvec = encode_image_clip(sess, query_img).astype(np.float32)
        d = np.load(npz_path, allow_pickle=True)
        ids, vecs = d['ids'], d['vecs'].astype(np.float32)
        sims = vecs @ qvec
        order = np.argsort(-sims)[:int(top_k)]
        hits = [[str(ids[i]), round(float(sims[i]), 4)] for i in order]
        print(json.dumps({'ok': True, 'mode': 'clip', 'hits': hits}, ensure_ascii=False))
        return
    # 视觉构图/色彩相似检索（dHash + 主色距离）
    vis_p = root / data_dir / 'public' / 'visual-index.json'
    if not vis_p.exists(): vis_p = root / data_dir / 'visual-index.json'
    vis = json.loads(vis_p.read_text(encoding='utf-8')) if vis_p.exists() else {}
    qh = dhash_img(query_img)
    hits = []
    for rel, v in vis.items():
        dh = v.get('d')
        if not dh or dh == '0000000000000000': continue
        dist = (qh ^ int(dh, 16)).bit_count()
        hits.append([rel, round(1.0 - dist / 64.0, 4)])
    hits.sort(key=lambda x: -x[1])
    print(json.dumps({'ok': True, 'mode': 'visual', 'hits': hits[:int(top_k)]}, ensure_ascii=False))

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'status'
    try:
        if cmd == 'status': cmd_status()
        elif cmd == 'rembg': cmd_rembg(sys.argv[2], sys.argv[3])
        elif cmd == 'compress': cmd_compress(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else 'webp', sys.argv[5] if len(sys.argv) > 5 else 85)
        elif cmd == 'resize': cmd_resize(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else 'longside', sys.argv[5] if len(sys.argv) > 5 else '1200')
        elif cmd == 'transform': cmd_transform(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else '{}')
        elif cmd == 'trim': cmd_trim(sys.argv[2], sys.argv[3])
        elif cmd == 'ocr-file': cmd_ocr_file(sys.argv[2])
        elif cmd == 'ocr-index': cmd_ocr_index(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else 200)
        elif cmd == 'clip-index': cmd_clip_index(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else 300)
        elif cmd == 'clip-search': cmd_clip_search(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5] if len(sys.argv) > 5 else 80)
        elif cmd == 'image-search': cmd_image_search(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5] if len(sys.argv) > 5 else 60, sys.argv[6] if len(sys.argv) > 6 else 'auto')
        else: raise ValueError(f'Unknown command: {cmd}')
    except Exception as e:
        print(json.dumps({'ok': False, 'error': str(e)}, ensure_ascii=False))
        sys.exit(1)
