"""python3 tools/works.py：由 data/texts、data/u-*.json 抽出純文字和用例索引，給 js/works.js 搜尋和核對引文。

data/works.json  {"t":[[課文 id,[每節純文字]]…],"u":[[古文單元 id,[每段純文字],[每段標題]]…]}
                 每節是一個字串，段落以換行分隔；空行和圖表是空段落，段落次序與 data/texts 的 p 相同，
                 js/works.js 靠它算出閱讀器的 data-l（第幾句）。
data/uses.json   一個長字串，每行「辭書形 TAB 讀音 TAB 出現次數 TAB 位置…」。位置是 36 進位的 (由頭數起第幾個字)*32+字面長度，
                 字的次序是 works.json 的 t 逐節相接，節與節之間隔一個字元。每個詞最多十二處，分散在不同作者。
修改 data/texts 或古文單元後要重新執行（build.py 之後）。
"""
import collections, glob, json, os, re
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEG = re.compile(r'\{([^{}:;]+)([:;])([^{}]+)\}')
SENT = re.compile(r'(?:[^。！？]*[。！？]+[」』）]*)|[^。！？]+$')
OWN = {'buntai'}  # 本站自己寫的練習文章：可以讀、可以核對，不當作作品用例
KEEP = 12
plain = lambda s: SEG.sub(r'\1', s)
u16 = lambda s: len(s.encode('utf-16-le')) // 2  # 瀏覽器的字數：罕用字（𠮟 等）算兩個
load = lambda f: json.load(open(os.path.join(R, 'data', f), encoding='utf-8'))
def b36(n):
    s = ''
    while n: n, d = divmod(n, 36); s = '0123456789abcdefghijklmnopqrstuvwxyz'[d] + s
    return s or '0'
def dump(f, v):
    p = os.path.join(R, 'data', f); json.dump(v, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(f, round(os.path.getsize(p) / 1e6, 2), 'MB')

book = load('index.json'); mode = {u['id']: u['mode'] for u in book['units']}; works = []; uses = collections.defaultdict(list); at = 0
for t in book['texts']:
    parts = []
    for n in range(len(t['parts'])):
        d = load(f"texts/{t['id']}-{n}.json"); P = []
        for p in d['p']:
            if not p or p[0] in ('t', 'i'): P.append(''); at += 1; continue
            toks = [(plain(x), None) if isinstance(x, str) else (plain(x[0]), x[1]) for x in p[2]]; s = ''.join(a for a, _ in toks); assert s and '\n' not in s, (t['id'], n)
            if t['id'] not in OWN and p[0] != 'h':
                S = []; q = 0
                for m in SENT.finditer(s): S.append((m.start(), m.end()))
                q = 0; k = 0
                for a, i in toks:
                    while k < len(S) - 1 and q >= S[k][1]: k += 1
                    v = i is not None and d['v'].get(str(i))
                    if v: x = S[k] if S else (0, len(s)); uses[(v[0], v[1])].append((at + u16(s[:q]), u16(a), x[1] - x[0], bool(re.search('[。！？][」』）]*$', s[x[0]:x[1]])), t['author'], t['id'], x[0] + at))
                    q += len(a)
            P.append(s); at += u16(s) + 1
        parts.append('\n'.join(P))
    works.append([t['id'], parts])
units = []
for y in book['years']:
    for u in load(f"u-{y['id']}.json"):
        if mode[u['id']] == 'koten': units.append([u['id'], ['\n'.join(plain(l) for l in s['ja']) for s in u['text']], [s['t'] for s in u['text']]])
dump('works.json', {'t': works, 'u': units})

def pick(L):
    """長度適中、句子完整的先；先每個作者一句，再每篇一句，最後才重複"""
    L = sorted(L, key=lambda o: (abs(max(o[2], 14) - 32) + (0 if o[3] else 30), o[0])); out = []; seen = set()
    for key in (lambda o: o[4], lambda o: o[5], lambda o: o[6]):
        used = {key(o) for o in out}
        for o in L:
            if len(out) >= KEEP: return out
            if key(o) in used or o[6] in seen or o[2] > 140: continue
            used.add(key(o)); seen.add(o[6]); out.append(o)
    return out or L[:1]
rows = []
for (w, r), L in uses.items(): rows.append('\t'.join([w, r if r != w else '', str(len(L)), *[b36(o[0] * 32 + min(o[1], 31)) for o in pick(L)]]))
dump('uses.json', '\n'.join(rows)); print(len(works), 'texts', len(units), 'units', len(rows), 'words', at, 'chars')
