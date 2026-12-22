"""漢字表：data/kanji.json（常用2136）, data/hanzi.json（その他の字の音）, data/strokes-N.json（筆順）"""
import json,re,sqlite3,collections,subprocess,os,jm,unicodedata
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
import tempfile; TMP=tempfile.gettempdir()
S=SRC; R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rows=json.load(open(S+'/joyo_rows.json')); E,F=jm.get()
KY={}
for x in rows:
    x['k']=x['k'].replace('&nbsp;','').strip()[0]; o=re.sub(r'&nbsp;|[（）()、\s]','',x['old'])
    x['old']=o[0] if o and o[0]!=x['k'] else ''
    if x['old']: KY[x['k']]=x['old']
c=sqlite3.connect(jm.DB); q=lambda s:c.execute(s).fetchall()
lit={i:l for i,l in q('select ID,literal from character')}; grp={i:lit[k] for i,k in q('select ID,cid from rm_group')}
RD=collections.defaultdict(lambda:collections.defaultdict(list)); MN=collections.defaultdict(list)
for g,t,v in q('select gid,r_type,value from reading'): RD[grp[g]][t].append(v)
for g,v,l in q('select gid,value,m_lang from meaning'):
    if l in('',None,'en'): MN[grp[g]].append(v)
TRAD={**KY,'戸':'戶','内':'內','呉':'吳','産':'產','録':'錄','緑':'綠','縁':'緣','説':'說','税':'稅','脱':'脫','悦':'悅','閲':'閱','鋭':'銳','別':'別','歩':'步','黒':'黑','毎':'每','海':'海','決':'決','況':'況','飲':'飲','強':'強','収':'收','温':'溫','脳':'腦','悩':'惱','巣':'巢','届':'屆','闘':'鬥','岳':'嶽','欠':'缺','予':'預' if 0 else '予','余':'餘','弁':'辯','糸':'絲','虫':'蟲','缶':'罐','芸':'藝','着':'着','器':'器','徴':'徵','郎':'郎'}
json.dump(TRAD,open(R+'/tools/.cache/trad.json','w'),ensure_ascii=False)
txt=set(json.load(open(R+'/tools/.cache/textkanji.json'))) if os.path.exists(R+'/tools/.cache/textkanji.json') else set()
allk=[x['k'] for x in rows]; extra=sorted(k for k in txt|set(RD) if k not in set(allk) and (k in txt or (RD[k].get('ja_on') and MN.get(k))))
def trad(w): return ''.join(TRAD.get(x,x) for x in w)
def jyut(ws):
    open(TMP+'/_w','w').write('\n'.join(ws)); subprocess.run(['node',S+'/npmp/jt.mjs',TMP+'/_w',TMP+'/_j'],check=True)
    return json.load(open(TMP+'/_j'))
J=jyut(sorted({trad(k) for k in allk+extra}|set(allk+extra)))
def jy(k):
    for v in (trad(k),k):
        a=(J.get(v) or [[]])[0]
        if a: return a[:2]
    return []
VAR={'𠮟':'叱','塡':'填','剝':'剥','頰':'頬'}
def ko(k):
    k=VAR.get(k,k)
    for v in (trad(k),k):
        a=RD[v].get('korean_h')
        if a: return a[:2]
    return []
def py(k):
    k=VAR.get(k,k)
    def f(a): return [re.sub(r'5$','',x) for x in a]
    for v in (k,trad(k)):
        a=RD[v].get('pinyin')
        if a: return f(a[:2])
    return []
TONE={'a':'āáǎà','e':'ēéěè','i':'īíǐì','o':'ōóǒò','u':'ūúǔù','v':'ǖǘǚǜ'}
def tone(p):
    m=re.match(r'^([a-zü:]+)([1-4])$',p.replace('u:','v'))
    if not m: return p.replace('u:','ü')
    s,t=m.group(1),int(m.group(2))-1; i=s.find('a'); i=i if i>=0 else s.find('e'); i=i if i>=0 else (s.find('o') if 'ou' in s else max(s.rfind(v) for v in 'iouv'))
    return (s[:i]+TONE[s[i]][t]+s[i+1:]).replace('v','ü')
# 例語：よく使われる語を、既習の字だけで書けるものから
gr={x['k']:(7 if x['g']=='S' else int(x['g'])) for x in rows}
hj=collections.defaultdict(set)
for l in open(S+'/hanja.txt',encoding='utf-8'):
    if l.startswith('#') or l.count(':')<2: continue
    h,z,_=l.rstrip('\n').split(':',2)
    if len(z)>1: hj[z].add(h)
def kow(w):
    t=trad(w); a=hj.get(t) or hj.get(w); return sorted(a)[0] if a else ''
json.dump({w:sorted(a)[0] for w,a in hj.items()},open(R+'/tools/.cache/hanja_words.json','w'),ensure_ascii=False)
K2H=str.maketrans({chr(i):chr(i-0x60) for i in range(0x30a1,0x30f7)})
def onv(k):
    o=set()
    for v in {k,trad(k)}:
        for y in RD[v].get('ja_on',[]): o.add(y.translate(K2H).replace('-','').replace('.',''))
    for y in list(o):
        if y[-1] in 'つくちきう' and len(y)>1: o.add(y[:-1]+'っ')
    D=dict(zip('かきくけこさしすせそたちつてとはひふへほ','がぎぐげござじずぜぞだぢづでどばびぶべぼ')); P=dict(zip('はひふへほ','ぱぴぷぺぽ'))
    for y in list(o):
        if y[0] in D: o.add(D[y[0]]+y[1:])
        if y[0] in P: o.add(P[y[0]]+y[1:])
    return o
def is_on(w,r):
    r=r.translate(K2H)
    def f(i,j):
        if i==len(w): return j==len(r)
        k=w[i-1] if w[i]=='々' and i else w[i]
        return any(r.startswith(y,j) and f(i+1,j+len(y)) for y in onv(k))
    return f(0,0)
ex=collections.defaultdict(list)
for e in E.values():
    if e['p']<=0 or not e['k']: continue
    w,p,_=max(e['k'],key=lambda x:x[1]); r=max((x for x in e['r'] if not x[2] or w in x[2]),key=lambda x:x[1],default=None)
    if not r or len(w)>5 or not e['s'][0]['g'] or re.search('[０-９Ａ-Ｚ]',w): continue
    ks=[k for k in w if k in gr]
    if not ks: continue
    mg=max(gr[k] for k in ks)
    for k in set(ks): ex[k].append((e['p']<2.2,mg>gr[k],-(e['p']),w,r[0],e['s'][0]['g'][0],kow(w) if len(w)>1 and all(x in gr for x in w) and is_on(w,r[0]) else ''))
out=[]
for x in rows:
    k=x['k']; on=[];kun=[]
    for y in re.split('、|,',x['yomi']):
        y=y.strip(); sp=y.startswith('（') or y.startswith('('); y=re.sub(r'[（）()]','',y)
        if not y: continue
        (on if re.match(r'^[ァ-ヶー]',y) else kun).append(y+('*' if sp else ''))
    seen=set(); e2=[]
    for a in sorted(ex[k]):
        if a[3] in seen or a[0] and len(e2)>=4: continue
        seen.add(a[3]); e2.append([a[3],a[4],a[5][:42],a[6]])
        if len(e2)>=6: break
    out.append([k,gr[k],x['old'],x['rad'],int(re.sub(r'\D.*','',x['st']) or 0),on,kun,MN.get(k,[])[:4],jy(k),[tone(p) for p in py(k)],ko(k),e2])
out.sort(key=lambda r:r[1])
def dump(p,a): open(p,'w').write('[\n'+',\n'.join(json.dumps(x,ensure_ascii=False,separators=(',',':')) for x in a)+'\n]\n')
dump(R+'/data/kanji.json',out)
def kun(k): return [x for x in RD[k].get('ja_kun',[])][:3]
dump(R+'/data/hanzi.json',[[k,trad(k) if trad(k)!=k else '',RD[k].get('ja_on',[])[:2],kun(k),MN.get(k,[])[:2],jy(k)[:1],[tone(p) for p in py(k)[:1]],ko(k)[:1]] for k in extra])
def paths(k):
    f=f'{S}/kanjivg/kanji/{ord(k):05x}.svg'
    if not os.path.exists(f): return None
    d=re.findall(r'<path [^>]*?\bd="([^"]+)"',open(f,encoding='utf-8').read())
    return [re.sub(r'\d+\.\d+',lambda m:('%.1f'%float(m.group())).rstrip('0').rstrip('.'),p) for p in d]
miss=[]
bucket=collections.defaultdict(list)
n7=0
for r in out:
    p=paths(r[0])
    if not p: miss.append(r[0]); continue
    b=str(r[1]) if r[1]<7 else f'7{"abcd"[n7*4//1110]}'; n7+=r[1]==7
    bucket[b].append([r[0],p])
kana=[chr(i) for i in range(0x3041,0x3097)]+[chr(i) for i in range(0x30a1,0x30f7)]
bucket['kana']=[[k,paths(k)] for k in kana if paths(k)]
for b,a in bucket.items(): dump(f'{R}/data/strokes-{b}.json',a)
print(len(out),len(extra),'no stroke',miss,{b:len(a) for b,a in bucket.items()}); print(out[3]); print(out[900]); print(out[1500])
print('no jyut',[r[0] for r in out if not r[8]],'no ko',[r[0] for r in out if not r[10]],'no py',[r[0] for r in out if not r[9]],'few ex',[r[0] for r in out if len(r[11])<2])
