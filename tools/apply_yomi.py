"""raw/yomi/out-*.tsv、proof-out-*.tsv → raw/yomi_fix.json：{作品: [[前後文, 前後文內的位置, 字, 讀音]]}"""
import json,glob,re,collections,os
import link
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IT=json.load(open(R+'/tools/.cache/yomi_items.json')); fix=collections.defaultdict(list); bad=[]; n=0
plain={os.path.basename(f)[:-4]:open(f,encoding='utf-8').read() for f in glob.glob(R+'/raw/plain/*.txt')}
def add(id,ctx,off,w,y):
    global n
    if not re.fullmatch('[ぁ-ゖァ-ヶー]+',y): bad.append((id,ctx,w,y,'假名')); return
    if ctx not in plain.get(id,''): bad.append((id,ctx,w,y,'不在本文')); return
    p=off
    for s,r in link.align(w,y):
        if r: fix[id].append([ctx,p,s,r]); n+=1
        p+=len(s)
for f in sorted(glob.glob(R+'/raw/yomi/out-*.tsv')):
    for l in open(f,encoding='utf-8'):
        a=l.rstrip('\n').split('\t')
        if len(a)<2 or not a[0].isdigit(): continue
        x=IT[int(a[0])]; c=x[7]; i=c.index('【'); ctx=c.replace('【','').replace('】','').strip('　'); off=i-(len(c)-len(c.lstrip('　')))
        # 前後各取 8 字，足以定位
        s=max(0,off-8); ctx2=ctx[s:off+len(x[4])+8]; add(x[0],ctx2,off-s,x[4],a[1].strip())
for f in sorted(glob.glob(R+'/raw/yomi/proof-out-*.tsv')):
    for l in open(f,encoding='utf-8'):
        a=[z.strip() for z in l.rstrip('\n').split('\t')]
        if len(a)<4: 
            if l.strip(): bad.append((l[:40],'欄數'))
            continue
        id,ctx,w,y=a[:4]
        if w not in ctx: bad.append((id,ctx,w,y,'字不在片段')); continue
        add(id,ctx,ctx.index(w),w,y)
json.dump(fix,open(R+'/raw/yomi_fix.json','w'),ensure_ascii=False,indent=0); print('改正',n,{k:len(v) for k,v in fix.items()}); print('略過',len(bad),bad[:25])
