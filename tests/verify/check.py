# Independent re-implementation in Python (Decimal) to cross-check the TS engine.
from decimal import Decimal as D, ROUND_HALF_UP, getcontext
import math
getcontext().prec = 40
def rc(x): return int(D(x).quantize(D(1), rounding=ROUND_HALF_UP))
# 1. cycle interest
dpr = D('0.2499')/365
print("adb 1000@24.99 30d:", rc(D(100000)*dpr*30))
print("dailycomp 1000@24.99 30d:", rc(D(100000)*((1+dpr)**30-1)))
adb = (D(50000)*10+D(80000)*10+D(60000)*10)/30
print("adb txns 18%:", rc(adb*D('0.18')/365*30), "adb", rc(adb))
# 2. payoff sim simple monthly
def sim(bal, apr, pay, model='simple'):
    r = D(apr)/100/12 if model=='simple' else (1+D(apr)/100/365)**(D(365)/12)-1
    m=0; ti=0; tp=0
    while bal>0:
        m+=1; i=rc(D(bal)*r); bal+=i; p=min(pay,bal); bal-=p; ti+=i; tp+=p
    return m, ti, tp
print("5000@18 $200 simple:", sim(500000,18,20000))
print("5000@18 $200 daily:", sim(500000,18,20000,'daily'))
r=0.015; print("closed n:", -math.log(1-r*5000/200)/math.log(1+r))
print("pmt 24mo:", 5000*r/(1-(1+r)**-24))
# 4. multi-card: A $3000@29.99, B $1000@19.99, C $5000@9.99; budget $600; min = 1%+int, floor $35; simple model
def multi(cards, budget, order):
    cards=[dict(c) for c in cards]; m=0; ti=0; tp=0; paid={}
    while any(c['b']>0 for c in cards):
        m+=1; ints=[]; mins=[]
        for c in cards:
            i = rc(D(c['b'])*D(c['apr'])/100/12) if c['b']>0 else 0
            c['b']+=i; ints.append(i)
            if c['b']<=0: mins.append(0); continue
            base = rc(D(c['b']-i)*D('0.01'))+i
            mins.append(min(c['b'], max(3500, base)))
        pay=mins[:]; left=budget-sum(pay)
        for idx in order:
            if left<=0: break
            e=min(left, cards[idx]['b']-pay[idx]); pay[idx]+=e; left-=e
        for k,c in enumerate(cards):
            c['b']-=pay[k]; tp+=pay[k]; ti+=ints[k]
            if c['b']<=0 and k not in paid: paid[k]=m
    return m, ti, tp, paid
cards=[{'b':300000,'apr':'29.99'},{'b':100000,'apr':'19.99'},{'b':500000,'apr':'9.99'}]
print("avalanche:", multi(cards,60000,[0,1,2]))
print("snowball:", multi(cards,60000,[1,0,2]))
# 7. forecast savings
g=(D('1.04'))**(D(1)/12)-1; s=1000000
for k in range(3):
    s+=rc(D(s)*g); s+=50000; print("savings m",k+1,s)
