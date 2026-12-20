"""
Split a combined PDF into one PDF per document (on this computer only).

Pages are rendered to JPEG by tools\\pdf_pages.ps1 (Windows' own PDF renderer) and wrapped into new PDFs here,
so no PDF library has to be installed. The new files are image PDFs at about 200 dpi - right for scanned
certificates (they keep the look of the page; any text layer of the original is not carried over).
The original file is never changed.
"""
import json, os, re, struct, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES_PS = os.path.join(ROOT, 'tools', 'pdf_pages.ps1')
FULL_WIDTH = 1700      # px - about 200 dpi on an A4 page
THUMB_WIDTH = 420


def lp(p):
    p = os.path.abspath(p)
    return p if p.startswith('\\\\?\\') or os.name != 'nt' else '\\\\?\\' + p


def quick_page_count(path):
    """Cheap page count without rendering (None if the PDF hides it in compressed objects)."""
    try:
        data = open(lp(path), 'rb').read()
    except OSError:
        return None
    counts = [int(x) for x in re.findall(rb'/Type\s*/Pages\b[^>]*?/Count\s+(\d+)', data)]
    counts += [int(x) for x in re.findall(rb'/Count\s+(\d+)[^>]*?/Type\s*/Pages\b', data)]
    if counts:
        return max(counts)
    n = len(re.findall(rb'/Type\s*/Page\b(?!s)', data))
    return n or None


def render(path, out_dir, width, pages=None):
    """Render pages to out_dir/p<n>.jpg. Returns (total_pages, {n: jpg_path})."""
    args = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PAGES_PS, '-Path', path, '-OutDir', out_dir, '-Width', str(width)]
    if pages:
        args += ['-Pages', ','.join(str(p) for p in pages)]
    r = subprocess.run(args, capture_output=True, timeout=600, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    out = json.loads(r.stdout.decode('utf-8', 'replace').strip().splitlines()[-1])
    if not out.get('ok'):
        raise RuntimeError(out.get('error') or 'could not render the PDF')
    files = out.get('files') or []
    if isinstance(files, str):
        files = [files]
    got = {int(re.search(r'p(\d+)\.jpg$', f).group(1)): f for f in files}
    return int(out['total']), got


def jpeg_info(b):
    """(width, height, components) from a JPEG's SOF marker."""
    i = 2
    while i < len(b):
        if b[i] != 0xFF:
            i += 1
            continue
        m = b[i + 1]
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
            i += 2
            continue
        seg = struct.unpack('>H', b[i + 2:i + 4])[0]
        if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            h, w = struct.unpack('>HH', b[i + 5:i + 9])
            return w, h, b[i + 9]
        i += 2 + seg
    raise ValueError('not a JPEG image')


def jpegs_to_pdf(jpegs, title=''):
    """Build a PDF with one page per JPEG (page width = A4 width, height from the image)."""
    objs = []

    def add(body):
        objs.append(body)
        return len(objs)

    cat = add(None)
    pages = add(None)
    kids = []
    for b in jpegs:
        w, h, comps = jpeg_info(b)
        pw = 595.28
        ph = round(pw * h / w, 2)
        cs = '/DeviceGray' if comps == 1 else '/DeviceCMYK' if comps == 4 else '/DeviceRGB'
        img = add(b'<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace %s /BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n'
                  % (w, h, cs.encode(), len(b)) + b + b'\nendstream')
        content = b'q %.2f 0 0 %.2f 0 0 cm /Im0 Do Q' % (pw, ph)
        cnt = add(b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream')
        kids.append(add(b'<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.2f %.2f] /Resources << /XObject << /Im0 %d 0 R >> >> /Contents %d 0 R >>'
                        % (pages, pw, ph, img, cnt)))
    objs[cat - 1] = b'<< /Type /Catalog /Pages %d 0 R >>' % pages
    objs[pages - 1] = b'<< /Type /Pages /Kids [%s] /Count %d >>' % (b' '.join(b'%d 0 R' % k for k in kids), len(kids))
    t = title.encode('latin-1', 'replace').replace(b'\\', b'\\\\').replace(b'(', b'\\(').replace(b')', b'\\)')
    info = add(b'<< /Title (%s) /Producer (Doctor Master app - page split) >>' % t)
    out = bytearray(b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
    offs = []
    for i, body in enumerate(objs, 1):
        offs.append(len(out))
        out += b'%d 0 obj\n' % i + body + b'\nendobj\n'
    xref = len(out)
    out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1)
    out += b''.join(b'%010d 00000 n \n' % o for o in offs)
    out += b'trailer\n<< /Size %d /Root %d 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, cat, info, xref)
    return bytes(out)
