r"""
Read (OCR on this PC) every document of the given types that has not been read yet, so tools\extract_doc_fields.py
and Auto-verify can use the text. Read-only on the Doctors Master folder; results go to database\ocr_cache.

  python tools\read_documents.py [--workers 3]
"""
import concurrent.futures as cf, os, sqlite3, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_database as bd  # noqa: E402
import bulk_split as bs  # noqa: E402
import extract_doc_fields as ex  # noqa: E402

FAILED = os.path.join(bd.ROOT, 'reports', 'read_documents_failed.csv')
EXT = ('pdf', 'jpg', 'jpeg', 'png', 'jfif', 'tif', 'tiff', 'bmp')


def main(workers):
    con = sqlite3.connect(bd.DB)
    rows = con.execute('SELECT rel_path, sha256, ext FROM attachments WHERE doc_type IN (%s)' % ','.join('?' * len(ex.TYPES)), list(ex.TYPES)).fetchall()
    con.close()
    failed = set(l.split(',')[0] for l in open(FAILED, encoding='utf-8')) if os.path.exists(FAILED) else set()
    todo = {}
    for rel, sha, ext in rows:
        if sha and (ext or '').lower() in EXT and sha not in failed and not os.path.exists(os.path.join(bs.OCR_CACHE, sha + '.json')):
            todo.setdefault(sha, rel)
    print('%d documents to read' % len(todo), flush=True)
    import threading
    lock = threading.Lock()
    t0, done = time.time(), [0]

    def job(item):
        sha, rel = item
        why = ''
        try:
            j = bs.ocr(os.path.join(bs.FILES, *rel.split('/')), sha, timeout=180)   # some PDFs make the Windows reader hang
            if not os.path.exists(os.path.join(bs.OCR_CACHE, sha + '.json')):
                why = j.get('error') or 'no readable text'
        except Exception as e:   # noqa: BLE001
            why = 'timed out' if 'timed out' in str(e) else str(e)[:120]
        if why:
            with lock:
                with open(FAILED, 'a', encoding='utf-8') as fh:
                    fh.write('%s,%s,"%s"\n' % (sha, why.replace(',', ' '), rel))
        done[0] += 1
        if done[0] % 25 == 0:
            el = time.time() - t0
            print('[%s] %d/%d read, about %d min left' % (time.strftime('%H:%M'), done[0], len(todo), (len(todo) - done[0]) * el / done[0] / 60), flush=True)

    with cf.ThreadPoolExecutor(workers) as pool:
        list(pool.map(job, todo.items()))
    print('done', flush=True)


if __name__ == '__main__':
    a = sys.argv[1:]
    main(int(a[a.index('--workers') + 1]) if '--workers' in a else 3)
