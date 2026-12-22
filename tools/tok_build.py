"""mecab-ipadic → ブラウザ用の小さな分かち書き辞書 dict/tok.json（gzip→base64）"""
import glob,collections,gzip,base64,json,re,struct,os
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
D=SRC+'/npmp/seed/package/lib/dict/'; R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
hira=lambda s:''.join(chr(ord(c)-0x60) if 'ァ'<=c<='ヶ' else c for c in s)
G=collections.defaultdict(list); n=0; seen=set()
def rd(f):
    b=open(f,'rb').read()
    for e in ('utf-8','euc_jp'):
        try: return b.decode(e)
        except Exception: pass
    return b.decode('euc_jis_2004','replace')
for f in sorted(glob.glob(D+'*.csv')):
    if 'Noun.org' in f: continue
    for l in rd(f).splitlines():
        a=l.split(',')
        if len(a)<12 or not a[0]: continue
        s,L,Rr,c,p1,p2,p3,p4,ct,cf,base,yomi=a[:12]
        if 'place' in f and (len(s)>4 or p3!='地域'): continue
        if ('name' in f or 'place' in f) and not re.search('[一-龯]',s): continue
        if re.search(r'[０-９Ａ-Ｚａ-ｚ]',s) and len(s)>2: continue
        k=(s,L,Rr,yomi)
        if k in seen: continue
        seen.add(k)
        pos={'名詞':'n','動詞':'v','形容詞':'a','副詞':'d','助詞':'p','助動詞':'x','連体詞':'t','接続詞':'c','感動詞':'i','接頭詞':'h','記号':'s'}.get(p1,'o')
        if p2=='固有名詞': pos='N'
        G[(int(L),int(Rr),pos)].append((s,int(c),'' if hira(yomi)==hira(s) or yomi=='*' else hira(yomi),base if base!=s and base!='*' else '')); n+=1
o=[]
for (L,r,p),v in sorted(G.items()):
    o.append(f'\x01{L},{r},{p}')
    for s,c,y,b in sorted(v):
        if b:
            i=0
            while i<min(len(s),len(b)) and s[i]==b[i]: i+=1
            b=chr(48+len(s)-i)+b[i:]
        o.append('\t'.join([s,str(c),y,b]).rstrip('\t'))
unk=[]
for l in rd(D+'unk.def').splitlines():
    a=l.split(','); 
    if len(a)>5: unk.append([a[0],int(a[1]),int(a[2]),int(a[3]),{'名詞':'n','記号':'s','感動詞':'i'}.get(a[4],'o')])
m=rd(D+'matrix.def').splitlines(); N,_=map(int,m[0].split()); mat=[0]*(N*N)
for l in m[1:]:
    x=l.split()
    if len(x)==3: mat[int(x[0])*N+int(x[1])]=int(x[2])
def pk(b): return base64.b64encode(gzip.compress(b,9)).decode()
lex='\n'.join(o).encode(); 
# 行ごとの差分にすると圧縮が効く
json.dump({'lex':pk(lex),'unk':unk},open(R+'/dict/tok-lex.json','w'),ensure_ascii=False)
json.dump({'n':N,'m':pk(struct.pack(f'<{N*N}h',*mat))},open(R+'/dict/tok-mat.json','w'))
print(n,len(lex)//1024,'KB raw',[os.path.getsize(R+'/dict/'+f)//1024 for f in('tok-lex.json','tok-mat.json')],unk[:3])
