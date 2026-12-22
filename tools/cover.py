import link,aozora,sys,collections,time
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
S=SRC+'/aozora/cards/'
T='''000879/files/127_ruby_150 000879/files/92_ruby_164 000119/files/624_ruby_5668 000035/files/1567_ruby_4948 000121/files/628_ruby_649 000081/files/43754_ruby_17594 000148/files/799_ruby_6024 000074/files/424_ruby_19825 000129/files/691_ruby_15351 000129/files/2078_ruby_15898 001383/files/56642_ruby_59574 000035/files/301_ruby_5915'''.split()
E,F=link.JM(); V=collections.Counter(); 
for t in T:
    t0=time.time(); p=S+t+'/'+t.split('/')[-1]+'.txt'; h,b,f=aozora.load(p); n=m=0; miss=collections.Counter(); c=0
    for q in aozora.paras(b):
        if q['t']=='b': continue
        for s,seg,id,pos in link.words(q['runs']):
            c+=len(s)
            if pos in link.CONTENT:
                n+=1
                if id: V[id]+=1
                else: m+=1; miss[s]+=1
    print(h[0],c,'字',n,'miss',m,round(time.time()-t0,1),'s',len(V),[x for x,_ in miss.most_common(25)])
print(len(V))
