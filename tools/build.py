"""raw/ と .cache/ から data/ を作る。
data/index.json 目次 ／ data/u-<年>.json 各年の課 ／ data/years.json ／ data/exams.json ／ data/texts/<id>-<n>.json 本文 ／ data/gloss.json 中英韓の逆引き ／ data/toc.json 光村の目次"""
import json,os,glob,re,collections,jm
from course_spec import UNITS,Y
from texts_spec import T
from dictfull import rec
import lessons
from lessons import dump
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); C=R+'/tools/.cache/'
E,F=jm.get(); HJ=json.load(open(C+'hanja_words.json')); TR=json.load(open(C+'trad.json'))
G={}
for p in sorted(glob.glob(R+'/raw/gloss/g*.tsv')):
    for l in open(p,encoding='utf-8'):
        a=l.rstrip('\n').split('\t')
        if len(a)>=2 and a[0].isdigit(): G[int(a[0])]=(a[1].strip(),a[2].strip() if len(a)>2 else '')
TITLE={'buntai':('文体練習 六つの短編','練習用の書き下ろし'),'kokyo':('故郷','魯迅／井上紅梅 訳'),'inaba':('因幡の白うさぎ（古事記物語より）','鈴木三重吉'),'ame':('〔雨ニモマケズ〕','宮沢賢治'),'takasebune':('高瀬舟','森鴎外'),'haguruma':('歯車','芥川龍之介'),'gon':('ごんぎつね（ごん狐）','新美南吉'),'denden':('デンデンムシノ カナシミ','新美南吉')}
def pr(i):
    r=rec(E[i]); w=(r[1] or r[2])[0]; return r,w
def entry(i):
    r,w=pr(i); en='；'.join(s[1] for s in r[3][:3])[:150]; pos=r[3][0][0]; z,k=G.get(i,('',''))
    return [w,r[2][0] if r[2] else '',pos,en,z,k,r[4]]
os.makedirs(R+'/data/texts',exist_ok=True)
for f in glob.glob(R+'/data/texts/*.json'): os.remove(f)
texts=[]; used=collections.Counter()
use={}
for u in UNITS:
    if u['text']: use.setdefault(u['text'],u['id'])
for id in T:
    p=C+f't_{id}.json'
    if not os.path.exists(p): continue
    d=json.load(open(p)); parts=[]
    for n,x in enumerate(d['parts']):
        ids=set(); chars=0
        for q in x['p']:
            if q and q[2]:
                for t in q[2]:
                    s=t if isinstance(t,str) else t[0]
                    if not isinstance(t,str): ids.add(t[1]); used[t[1]]+=1
                    chars+=len(re.sub(r'\{([^{}:;]+)[:;][^{}]+\}',r'\1',s))
        dump(f'texts/{id}-{n}.json',{'p':x['p'],'v':{i:entry(i) for i in sorted(ids)}}); parts.append([x['t'],chars])
    ti,au=TITLE.get(id,(d['title'],d['author']))
    texts.append(dict(id=id,title=ti,author=au,g=T[id][1],n=d['n'],parts=parts,card=d['card'],base=d['base'],by=d['by'],unit=use.get(id,'')))
import subprocess
subprocess.run(['node', R+'/tools/readings.mjs'], check=True)
dump('gloss.json',[[i,*entry(i)[:2],*G[i]] for i,_ in used.most_common() if i in G],True)
r=lessons.run(texts); idx,miss,years,ex=r['idx'],r['miss'],r['years'],r['ex']
if os.path.exists(SRC+'/web/mitsumura.json'): # 光村の目次。元の資料が無ければ今の data/toc.json を残す
    m=json.load(open(SRC+'/web/mitsumura.json')); toc={}
    for k,y in zip(['s1','s2','s3','s4','s5','s6','c1','c2','c3'],['e1','e2','e3','e4','e5','e6','j1','j2','j3']):
        o=[]
        for v,mo,goal,t in m[k]:
            if mo=='付録' or '「たいせつ」' in t or t.startswith('全ての'): 
                if not t in('いなばの 白うさぎ','わらしべちょうじゃ','手ぶくろを買いに'): continue
            key=[mo,goal]
            if o and o[-1][0]==key[0] and o[-1][1]==goal: o[-1][2].append(t)
            else: o.append([mo,goal,[t]])
        toc[y]=o
    dump('toc.json',toc)
print('課',len(idx),'缺',len(miss),'年',len(years),'考試',len(ex),'文',len(texts),'釋義',len(G),'使用詞',len(used),'有中文',sum(1 for i in used if i in G))
print('文本檔',sum(os.path.getsize(f) for f in glob.glob(R+'/data/texts/*.json'))//1024,'KB',len(glob.glob(R+'/data/texts/*.json')),'最大',max(os.path.getsize(f) for f in glob.glob(R+'/data/texts/*.json'))//1024)
