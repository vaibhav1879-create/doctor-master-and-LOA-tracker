"""Minimal .xlsx reader (standard library only): sheets -> list of rows (list of cell values)."""
import datetime, re, zipfile
import xml.etree.ElementTree as ET

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
RELNS = '{http://schemas.openxmlformats.org/package/2006/relationships}'


def _col(ref):
    n = 0
    for ch in re.match(r'[A-Z]+', ref).group(0):
        n = n * 26 + ord(ch) - 64
    return n - 1


def read_xlsx(path, sheets=None, max_rows=None):
    """Returns {sheet name: [row, ...]}. Dates stay as Excel serial numbers (use excel_date)."""
    out = {}
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        ss = []
        if 'xl/sharedStrings.xml' in names:
            for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS):
                ss.append(''.join(t.text or '' for t in si.iter('{%s}t' % NS['m'])))
        wb = ET.fromstring(z.read('xl/workbook.xml'))
        rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels')).iter(RELNS + 'Relationship')}
        for sh in wb.find('m:sheets', NS):
            name = sh.get('name')
            if sheets and name not in sheets:
                continue
            tgt = rels[sh.get('{%s}id' % NS['r'])].lstrip('/')
            tgt = tgt if tgt.startswith('xl/') else 'xl/' + tgt
            rows = []
            for _, el in ET.iterparse(z.open(tgt)):
                if el.tag != '{%s}row' % NS['m']:
                    continue
                row = []
                for c in el.findall('m:c', NS):
                    i = _col(c.get('r'))
                    t, v = c.get('t'), c.find('m:v', NS)
                    if t == 'inlineStr':
                        val = ''.join(x.text or '' for x in c.iter('{%s}t' % NS['m']))
                    elif v is None:
                        val = None
                    elif t == 's':
                        val = ss[int(v.text)]
                    elif t in ('str', 'e'):
                        val = v.text
                    elif t == 'b':
                        val = v.text == '1'
                    else:
                        f = float(v.text)
                        val = int(f) if f.is_integer() else f
                    row += [None] * (i - len(row) + 1)
                    row[i] = val
                rows.append(row)
                el.clear()
                if max_rows and len(rows) >= max_rows:
                    break
            out[name] = rows
    return out


def excel_date(v):
    """Excel serial / dd-mm-yyyy text -> 'YYYY-MM-DD' or None."""
    if v in (None, ''):
        return None
    if isinstance(v, (int, float)) and 1 < v < 80000:
        return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(v))).isoformat()
    s = str(v).strip()
    for fmt in ('%d-%m-%Y', '%d/%m/%Y', '%d.%m.%Y', '%Y-%m-%d', '%d-%b-%Y', '%d-%b-%y', '%d %b %Y', '%d %B %Y', '%d/%m/%y', '%d-%m-%y'):
        try:
            return datetime.datetime.strptime(s[:11].strip(), fmt).date().isoformat()
        except ValueError:
            pass
    return None
