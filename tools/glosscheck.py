import sys,re,json
import os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from check import SIMP
n=sys.argv[1]; R=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),'raw/gloss/')
I=[l.rstrip('\n').split('\t') for l in open(f'{R}in-{n}.tsv.in',encoding='utf-8')]; ids={a[0]:a for a in I}; got={}; bad=[]
import glob
for f in sorted(glob.glob(f'{R}g{n}-*.tsv')):
    for k,l in enumerate(open(f,encoding='utf-8'),1):
        a=l.rstrip('\n').split('\t')
        if a==['']: continue
        if len(a)!=3: bad.append(f'{f[-9:]}:{k} 欄數 {len(a)}: {l[:50]}'); continue
        if a[0] not in ids: bad.append(f'{f[-9:]}:{k} 編號不在清單 {a[0]}'); continue
        if a[0] in got: bad.append(f'{f[-9:]}:{k} 重複 {a[0]}')
        got[a[0]]=a
        s=[c for c in a[1] if c in SIMP]
        if s: bad.append(f'{f[-9:]}:{k} 簡體字 {"".join(s)}')
        if not a[1] or re.search('[ぁ-ゖァ-ヺ]',a[1]): bad.append(f'{f[-9:]}:{k} 中文空白或含假名: {a[1]}')
        if len(a[1])>40: bad.append(f'{f[-9:]}:{k} 太長')
        if a[2] and not re.search('[가-힣]',a[2]): bad.append(f'{f[-9:]}:{k} 韓文欄沒有韓文: {a[2]}')
miss=[i for i in ids if i not in got]
print('\n'.join(bad[:40])); print(f'完成 {len(got)}/{len(ids)}，問題 {len(bad)}，未寫 {len(miss)}', [ids[i][1] for i in miss[:12]])
