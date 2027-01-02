"""raw/units・raw/years・raw/exams から data/u-<年>.json・years.json・exams.json・index.json を作る。
課の文章だけ直したときはこれで足りる（標準ライブラリだけ。青空文庫や辞書は要らない）。
本文・注音・語釈を作り直すときは build_texts.py → build.py。"""
import json,os,glob,re
from course_spec import UNITS,Y,NEAR,unit_of
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def dump(p,o,lines=False):
    with open(R+'/data/'+p,'w',encoding='utf-8') as f:
        if lines: f.write('[\n'+',\n'.join(json.dumps(x,ensure_ascii=False,separators=(',',':')) for x in o)+'\n]\n')
        else: json.dump(o,f,ensure_ascii=False,separators=(',',':'))
def run(texts=None):
    if texts is None: texts=json.load(open(R+'/data/index.json',encoding='utf-8'))['texts']
    texts = [t for t in texts if not t.get('supplement')]
    ids = {t['id'] for t in texts}; use = unit_of(); assert set(use)|set(NEAR) <= ids, (set(use)|set(NEAR)) - ids
    assert not set(use)&set(NEAR) and set(NEAR.values()) <= {u['id'] for u in UNITS}
    for t in texts:
        t['unit'] = use.get(t['id'], ''); t.pop('near', 0)
        if t['id'] in NEAR: t['near'] = NEAR[t['id']]
    grades = {u['id']: g for y, _, g in Y for u in UNITS if u['y'] == y}
    readings = json.load(open(R+'/raw/reading/catalog.json', encoding='utf-8'))
    for r in readings:
        assert r['id'] not in ids and r['unit'] in grades and r['q'] and r['hint'], r
        ids.add(r['id'])
        d = json.load(open(f"{R}/data/texts/{r['id']}-0.json", encoding='utf-8'))
        n = sum(len(re.sub(r'\{([^{}:;]+)[:;][^{}]+\}', r'\1', t if isinstance(t,str) else t[0]))
                for p in d['p'] if p for t in p[2])
        texts.append(dict(r, g=grades[r['unit']], n=n, parts=[['',n]], supplement=True))
    assert {u['id'] for u in UNITS if u['mode']=='guide'} <= {t['unit'] for t in readings}
    idx=[]; miss=[]
    for y,name,g in Y:
        L=[]
        for u in UNITS:
            if u['y']!=y: continue
            p=f"{R}/raw/units/{u['id']}.json"
            if not os.path.exists(p): miss.append(u['id']); continue
            o=json.load(open(p,encoding='utf-8')); L.append(o); idx.append({**u,'meate':o['meate']['ja'],'hours':o['hours'],'lead':o['lead'],'nw':len(o.get('words',[])),'nt':len(o.get('test',[]))})
        dump(f'u-{y}.json',L,True)
    order={u['id']:i for i,u in enumerate(UNITS)}
    years=[json.load(open(p,encoding='utf-8')) for p in sorted(glob.glob(R+'/raw/years/*.json'))]; yo={y:i for i,(y,_,_) in enumerate(Y)}; years.sort(key=lambda o:yo[o['id']]); dump('years.json',years,True)
    ex=[json.load(open(p,encoding='utf-8')) for p in sorted(glob.glob(R+'/raw/exams/*.json'))]; ex.sort(key=lambda o:(yo[o['y']],o['id'])); dump('exams.json',ex,True)
    dump('index.json',{'years':[{'id':y,'name':n,'g':g} for y,n,g in Y],'units':idx,'texts':texts,'exams':[{k:o[k] for k in('id','y','title','kind','min','total')} for o in ex]})
    return dict(idx=idx,miss=miss,years=years,ex=ex)
if __name__=='__main__':
    r=run(); print('課',len(r['idx']),'缺',len(r['miss']),'年',len(r['years']),'考試',len(r['ex']))
