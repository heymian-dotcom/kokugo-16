"""JMdict（jamdict-data 1.5）→ 小さな辞書レコード。.cache/jm.pkl に保存"""
import sqlite3,pickle,collections,re,os,sys
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
DB=SRC+'/jam/jamdict_data-1.5/jamdict_data/jamdict.db'
C=os.path.dirname(os.path.abspath(__file__))+'/.cache/jm.pkl'
POS=[('noun (common)','名'),('noun or participle which takes the aux. verb suru','する'),('adjectival nouns or quasi-adjectives','ナ形'),("nouns which may take the genitive case particle 'no'",'の'),('pre-noun adjectival','連体'),('adjective (keiyoushi) - yoi','イ形'),('adjective (keiyoushi)','イ形'),("adverb taking the 'to'",'副ト'),('adverb','副'),('Godan','五'),('Ichidan','一'),('Kuru','カ変'),('suru verb','サ変'),('noun or verb acting prenominally','連体'),('Yodan','四'),('Nidan','二'),('irregular ru','ラ変'),('irregular nu','ナ変'),('archaic','古形'),("'ku' adjective",'ク活用'),("'shiku' adjective",'シク活用'),("'taru' adjective",'タル'),('intransitive','自'),('transitive','他'),('expressions','句'),('interjection','感'),('conjunction','接'),('particle','助'),('auxiliary verb','助動'),('auxiliary adjective','助形'),('auxiliary','助動'),('copula','だ'),('counter','助数'),('prefix','接頭'),('suffix','接尾'),('pronoun','代'),('numeric','数'),('unclassified','')]
def pos(s):
    for a,b in POS:
        if s.startswith(a) or a in s: return b
    return ''
MISC={'word usually written using kana alone':'uk','archaism':'古','obsolete term':'廃','literary or formal term':'文','poetical term':'詩','colloquialism':'口','slang':'俗','honorific':'尊','humble':'謙','polite':'丁','children':'児','derogatory':'蔑','rare term':'稀','yojijukugo':'四字','idiomatic':'慣','proverb':'諺','onomatopoeic':'擬','abbreviation':'略','familiar':'親','vulgar':'卑','dated term':'旧','historical term':'史','female term':'女','male term':'男','jocular':'戯'}
def misc(s):
    for a,b in MISC.items():
        if a in s: return b
    return ''
def build():
    c=sqlite3.connect(DB); c.text_factory=str
    g=lambda q:c.execute(q).fetchall()
    kp=collections.defaultdict(list); 
    for i,t in g('select kid,text from KJP'): kp[i].append(t)
    np=collections.defaultdict(list)
    for i,t in g('select kid,text from KNP'): np[i].append(t)
    ki=collections.defaultdict(list)
    for i,t in g('select kid,text from KJI'): ki[i].append(t)
    nr=collections.defaultdict(list)
    for i,t in g('select kid,text from KNR'): nr[i].append(t)
    E={}
    for (i,) in g('select idseq from Entry'): E[i]=dict(id=i,k=[],r=[],s=[],p=0)
    def sc(ps):
        s=0
        for p in ps:
            if p in('news1','ichi1','spec1','gai1'): s=max(s,3)
            elif p in('news2','ichi2','spec2','gai2'): s=max(s,2)
        for p in ps:
            if p.startswith('nf'): s+= (50-int(p[2:]))/50
        return s
    for id,e,t in g('select ID,idseq,text from Kanji order by ID'): E[e]['k'].append((t,round(sc(kp[id]),2),'o' if any('out' in x or 'irreg' in x.lower() for x in ki[id]) else ''))
    for id,e,t,nk in g('select ID,idseq,text,nokanji from Kana order by ID'): E[e]['r'].append((t,round(sc(np[id]),2),nr[id]))
    S={}; 
    for id,e in g('select ID,idseq from Sense order by ID'): S[id]=dict(p=[],m=[],g=[],i='',f=''); E[e]['s'].append(S[id])
    for i,t in g('select sid,text from pos'):
        x=pos(t); 
        if x and x not in S[i]['p']: S[i]['p'].append(x)
    for i,t in g('select sid,text from misc'):
        x=misc(t)
        if x: S[i]['m'].append(x)
    for i,l,t in g('select sid,lang,text from SenseGloss'):
        if l in(None,'','eng'): S[i]['g'].append(t)
    for i,t in g('select sid,text from SenseInfo'): S[i]['i']=t
    for i,t in g('select sid,text from field'): S[i]['f']=t
    F=collections.defaultdict(list)
    for e in E.values():
        last=[]
        for s in e['s']:
            if s['p']: last=s['p']
            else: s['p']=last
        e['p']=max([x[1] for x in e['k']+e['r']] or [0])
        for t,_,_ in e['k']: F[t].append(e['id'])
        for t,_,_ in e['r']: F[t].append(e['id'])
    pickle.dump((E,dict(F)),open(C,'wb')); return E,dict(F)
def get():
    return pickle.load(open(C,'rb')) if os.path.exists(C) else build()
if __name__=='__main__':
    E,F=build(); print(len(E),len(F)); 
    for w in ('下人','暮方','云う','遇う','蟋蟀'): print(w,[ (E[i]['k'][:3],E[i]['r'][:2],E[i]['p'],E[i]['s'][0]['p'],E[i]['s'][0]['g'][:3]) for i in F.get(w,[])])
    print(set(p for e in E.values() for s in e['s'] for p in s['p']))
