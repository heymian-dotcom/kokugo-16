"""貼文読解・辞書検索用の全辞書。dict/k-XX.json（見出し→番号）と dict/e-XX.json（記録）"""
import json,collections,os,jm,re
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); E,F=jm.get()
NK,NE=31,61
def h(s):
    x=0x811c9dc5
    b=s.encode('utf-16-le')
    for i in range(0,len(b),2): x=((x^(b[i]|b[i+1]<<8))*0x01000193)&0xffffffff
    return x
acc=collections.defaultdict(dict)
for l in open(SRC+'/accents.txt',encoding='utf-8'):
    a=l.rstrip('\n').split('\t')
    if len(a)==3: acc[a[0]][a[1] or a[0]]=a[2].split(',')[0]
def rec(e):
    k=[x[0] for x in e['k'] if x[2]!='o'][:4] or [x[0] for x in e['k']][:2]; r=[x[0] for x in e['r']][:3]; se=[]
    for s in e['s'][:7]: se.append([''.join(s['p'][:3]) if len(s['p'])<2 else ' '.join(s['p'][:4]),'; '.join(s['g'][:5])[:170],' '.join(s['m'])]+([s['i'][:90]] if s['i'] else []))
    p=''
    for w in (k+r): 
        p=acc.get(w,{}).get(r[0]) if r else ''
        if p: break
    p=re.sub(r'\D','',p or '')
    # 品詞が前の語義と同じなら空に
    last=None
    for s in se:
        if s[0]==last: s[0]=''
        else: last=s[0]
    return [e['id'],k,r,se,int(p) if p else -1,round(e['p'],1)]
if __name__=='__main__':
    os.makedirs(R+'/dict',exist_ok=True); ids=sorted(E); bk=[[] for _ in range(NE)]; at={}
    for i in ids: b=i%NE; at[i]=(b,len(bk[b])); bk[b].append(rec(E[i]))
    ix=[collections.defaultdict(list) for _ in range(NK)]
    for f,l in F.items():
        l=sorted(set(l),key=lambda i:-E[i]['p']); ix[h(f[:2])%NK][f]=l
    def dump(p,o): 
        with open(p,'w') as f: json.dump(o,f,ensure_ascii=False,separators=(',',':'))
    tot=0
    for n,b in enumerate(bk): dump(f'{R}/dict/e-{n}.json',b)
    for n,x in enumerate(ix): dump(f'{R}/dict/k-{n}.json',x)
    import glob; z=[os.path.getsize(f) for f in glob.glob(R+'/dict/*.json')]; print(len(z),sum(z)//1024,'KB max',max(z)//1024,'min',min(z)//1024)
    # 英文 → 日文の逆引き（よく使う語だけ）
    en=collections.defaultdict(list)
    for e in E.values():
        if e['p']<1.5: continue
        for n,s in enumerate(e['s'][:4]):
            for k,g in enumerate(s['g'][:4]):
                w=re.sub(r'\s*\(.*?\)\s*','',g).lower().strip(); w=re.sub(r'^(to|a|an|the) ','',w)
                if 1<len(w)<=22 and w.count(' ')<=2: en[w].append((n+k*.5-e['p'],e['id']))
    out={}
    for w,l in en.items():
        ids=[]
        for _,i in sorted(l):
            if i not in ids: ids.append(i)
        out[w]=ids[:7]
    dump(R+'/data/eng.json',out); print('英',len(out),os.path.getsize(R+'/data/eng.json')//1024,'KB')
