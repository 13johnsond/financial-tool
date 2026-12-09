from decimal import Decimal as D, ROUND_HALF_UP, getcontext
import math
getcontext().prec=40
def rc(x): return int(D(x).quantize(D(1), rounding=ROUND_HALF_UP))
def mr(apr): return D(apr)/100/12
# 1 transfer
def fixed(bal, pay, rate_for):
    m=ti=tp=0
    while bal>0:
        m+=1; i=rc(D(bal)*rate_for(m)); bal+=i; p=min(pay,bal); bal-=p; ti+=i; tp+=p
        if m==18: print("  balance at month 18:", bal)
    return m,ti,tp
print("stay:", fixed(500000,30000,lambda m: mr(24)))
fee=max(500, rc(D(500000)*D('0.03'))); print("fee",fee)
print("transfer:", fixed(500000+fee,30000,lambda m: D(0) if m<=18 else mr(24)))
print("clear in 18:", math.ceil((500000+fee)/18))
# pay $250 so a balance remains
print("transfer@250:", fixed(500000+fee,25000,lambda m: D(0) if m<=18 else mr(24)))
# 2 promo multi avalanche dynamic
def multi(cards,budget):
    cards=[dict(c) for c in cards]; m=ti=0; paid={}
    while any(c['b']>0 for c in cards):
        m+=1; ints=[]; mins=[]
        rates=[D(0) if (c.get('pm') and m<=c['pm']) else mr(c['apr']) for c in cards]
        for k,c in enumerate(cards):
            i=rc(D(c['b'])*rates[k]) if c['b']>0 else 0; c['b']+=i; ints.append(i)
            mins.append(0 if c['b']<=0 else min(c['b'],max(3500,rc(D(c['b']-i)*D('0.01'))+i)))
        pay=mins[:]; left=budget-sum(pay)
        order=sorted(range(len(cards)), key=lambda k:(-rates[k], -D(cards[k]['apr'])))
        for k in order:
            if left<=0: break
            e=min(left,cards[k]['b']-pay[k]); pay[k]+=e; left-=e
        for k,c in enumerate(cards):
            c['b']-=pay[k]; ti+=ints[k]
            if c['b']<=0 and k not in paid: paid[k]=m
    return m,ti,paid
print("promo multi:", multi([{'b':300000,'apr':'29.99','pm':6},{'b':200000,'apr':'19.99'}],40000))
# 3 goals
r=(D('1.045'))**(D(1)/12)-1; n=24; g=(1+r)**n
P=(D(1000000)-D(100000)*g)*r/(g-1); print("goal P exact:", P)
def bal(p):
    b=100000
    for _ in range(n): b+=rc(D(b)*r)+p
    return b
p=int(P.to_integral_value(rounding='ROUND_CEILING'))
while bal(p)<1000000: p+=1
print("goal P cents:", p, bal(p), bal(p-1))
