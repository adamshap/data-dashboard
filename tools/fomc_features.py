"""EconHeatmap policy guidance rules and deterministic sentence selection.

Derived from the minutes policy rules and original six-reader packet builder.
Only information in the individual document enters these features.
"""
from __future__ import annotations
import re
from functools import lru_cache
from dataclasses import dataclass
@lru_cache(maxsize=None)
def regex(p):return re.compile(p,re.I)
def has(p,s):return bool(regex(p).search(s))
def sentences(text):
    t=re.sub(r"(?i)\b(U\.S|U\.K|Mr|Mrs|Dr|Ms|St|Inc|etc|e\.g|i\.e)\.(?= )",r"\1@DOT@",text)
    return [s.replace('@DOT@','.').strip() for s in re.split(r'(?<=[.?!])\s+(?=[A-Z0-9"(])',t) if s.strip()]
def clean(s):
    t=' '.join(s.lower().translate(str.maketrans("’–‑‐−","'----")).split())
    t=re.sub(r'\b(?:target (?:range|level) for the |target for the |target )?(?:federal )?funds rate(?: target(?: range)?)?\b|target range(?: for (?:the )?funds)?|policy rate|federal funds target','rate',t)
    return t
@dataclass(frozen=True)
class Hit:
    topic:str
    sign:int
    strength:float
    rule:str
    source:str
    sentence:int
    text:str

# Signs are relative to tighter (+) or easier (-) future policy.
UP=r'\b(?:(?:raise|raising|increase|increasing|higher|increases?|rise|hikes?|increased|increasing|raising|firming|tightening) (?:in |of |to )?(?:the |its |a |a higher |the policy )?rates?|rates? (?:increases?|hikes?|rise|to rise|would rise|liftoff|should rise)|rates? (?:would |may |might |could |will |to )?(?:need to )?(?:be )?(?:raised|increased|higher)|policy (?:firming|tightening)|tighten(?:ing)? (?:of |the |of the )?(?:stance of )?(?:monetary )?policy|(?:additional|more|further|some|continued|gradual) (?:monetary |policy )?(?:firming|tightening|restraint)|(?:remov\w*|withdraw\w*|reduc\w*) (?:of )?(?:the |some |monetary |policy )*(?:accommodation|stimulus)|accommodation (?:can|could|would|should|might|will) be (?:withdrawn|removed)|liftoff|move (?:the )?rate (?:up|higher)|move (?:promptly )?to (?:a )?(?:more )?restrictive)\b'
DOWN=r'\b(?:(?:lower|lowering|lowered|cut|cuts|cutting|reduce|reducing|reduction|reductions|decrease|decreasing|decline|declines) (?:in |of |to )?(?:the |its |a )?rates?|rate (?:cuts?|reductions?|decreases?)|rates? (?:would |may |might |could |will |to )?(?:need to )?(?:be )?(?:lowered|reduced|lower|cut)|policy easing|eas(?:e|ing) (?:of |the |of the )?(?:stance of )?(?:monetary )?policy|(?:additional|further|more|greater|increased) (?:monetary |policy )?(?:easing|stimulus|accommodation)|(?:less restrictive|more accommodative) (?:monetary |stance of )?(?:policy|stance)|(?:reduce|remov\w*|lessen|reduc\w* of|dial back|eas\w*) (?:the )?(?:degree of |amount of |policy )?(?:policy )?(?:restrictiveness|restriction|restraint)|moving (?:gradually )?toward (?:a )?(?:more )?neutral (?:policy )?stance)\b'
BALUP=r'\b(?:taper\w*|(?:slow\w*|reduc\w*|moderat\w*|end\w*|conclu\w*|decreas\w*|phas\w* out|stop\w*) (?:in |of )?(?:the |its |their |a )?(?:pace of |amount of |current |monthly |federal reserve.s |committee.s |net |further )*(?:asset purchases|purchases of (?:assets|agency|securities|treasury)|purchases|reinvestments?|balance sheet|(?:securities )?holdings)|(?:begin|start|accelerate|continue|commence|initiate|earlier|faster|continued|ongoing|maintain).{0,38}(?:runoff|balance sheet (?:reduction|normalization)|reducing .{0,25}holdings)|(?:sell|sales? of) (?:agency |treasury |longer-term )?(?:assets|securities|mbs)|(?:asset )?purchases (?:could|would|might|should|will) (?:be reduced|end|slow))\b'
BALDN=r'\b(?:(?:further|increase\w*|additional|expand\w*|resum\w*|accelerat\w*|maintain\w*|continu\w*|extend\w*|initiat\w*|more|undertak\w*) (?:in |of )?(?:the |its |their |a )?(?:pace of |amount of |size of |current |monthly |net |federal reserve.s |committee.s |longer-term |large-scale |agency |treasury )*(?:asset purchases|purchases of (?:assets|agency|securities|treasury)|purchases|reinvestment|balance sheet|(?:securities )?holdings)|(?:slow\w*|end\w*|stop\w*|conclu\w*|ceas\w*|reduc\w*|delay\w*|defer\w*).{0,25}(?:runoff|pace of (?:balance sheet (?:reduction|decline)|decline in .{0,25}holdings))|quantitative easing)\b'
FORWARD=r'\b(?:further|additional|yet more|another|one more|ongoing|eventual\w*|over time|would|might|will|may|should|sooner|faster|slower|earlier|later|next|coming|this year|by year|year.end|this calendar|upcoming|ahead|near.term|future|project\w*|outlook|soon|going forward|at some point|prepared|if|would need|likely|appropriate to|expect\w*|anticipat\w*|continue\w*|path of|timing of|pace of|gradual\w*|as early as|could|possible|necessity|need for|room for|warrant\w*|can be|until)\b'
HISTORY=r'\b(?:effect\w* of|impact of|response to|reflecting|since|already|cumulative|undertaken|recent|last year.s|previous|past|earlier|following|to date|equivalent of|result of|amid|had (?:been|decided|voted|taken))\b.{0,35}$'
NEG=r'\b(?:not|no|never|oppose\w*|doubt\w*|unnecessary|against|resist\w*|avoid\w*|delay\w*|too early|premature|pause in|risks? (?:from|of)|consequences of|concern\w* (?:about|that)|caution\w* (?:about|that)|unlikely|no longer|less need for|reluctant to|stop\w*|defer\w*|no need for|little support for|refrain from|wait (?:before|to))\b(?: [\w-]+){0,6}\s*$'
POSTNEG=r'^.{0,40}\b(?:not (?:be |prove )?(?:necessary|warranted|appropriate|needed|advisable|prudent|justified|required)|unnecessary|unwarranted|premature|inappropriate|too (?:quickly|soon|much)|could (?:unduly|pose|risk|lead to the risk|add to the risk)|would be a mistake)\b'
# Screen irrelevant mentions before assigning a sign.
SKIP=r'\b(?:foreign central bank\w*|monetary policy abroad|other central banks|staff (?:forecast|project\w*|assessment)|market participants|futures (?:prices|rates)|market.implied|technical adjustment|discount rate|exchange rate|fiscal policy|federal funds futures|open market desk|money market operations|administered rates|reverse repurchase|market pricing|market expectations|market.based expectations)\b'
ACT=r'\b(?:decid\w* (?:today )?to|at (?:this|today.s|the current|the last) meeting|at their (?:previous|last) meeting|today.s action|at the meeting|at this time|at the present meeting|proposal (?:to|for)|voted (?:to|for)|at its (?:previous|last) meeting|today (?:raised|lowered|voted|we)|agreed to (?:raise|lower|reduce|increase)|we (?:raised|lowered|decided))\b'
OTHER=r'\b(?:current conditions|credit|lending|financial|labor market|supply|demand|banking|resource|liquidity) (?:conditions|standards|constraints|markets|pressures|growth|availability)\b'
def broad(t):
    if has(r'\ball but (?:one|two)|almost all (?:participants|members)|vast majority',t):return 1.
    if has(r'\b(?:those who|a few of those|these participants|these members|those participants|of these participants|in one view)\b',t):return .5
    if has(r'^(?:some |several |a few |a number (?:of them )?)(?:commented|argued|remarked|thought|noted|opined|added|pointed|observed|indicated|saw|favored|believed)',t):return .5
    if has(r'\b(?:a single|only one|one|a couple of|one other|an individual|another) (?:of the )?(?:participant|member|members|participants|policymaker)\b',t):return .25
    if has(r'\b(?:a few|few|small number of|a minority of|some|several|a handful of|a small number of|other|various) (?:of )?(?:the |these |those |other )?(?:participants|members|policymakers)\b|\bin one view\b',t):return .5
    if has(r'\b(?:a majority of|many|a number of|a substantial number of|a significant number of|numerous) (?:the |these |those )?(?:participants|members|policymakers)\b',t):return .75
    return 1.0
def denies_move(before, after):
    """A rejected move is not evidence for either direction.

    Inspect only the context of this hit, so a later affirmative alternative
    still counts. Preserve conditional timing such as 'not until inflation ...'.
    """
    before = re.split(r'[,;]|\b(?:but|whereas|instead|although|however)\b', before)[-1]
    after = re.split(r'[,;]|\b(?:but|whereas|instead|although|however)\b', after)[0]
    if has(r'\b(?:until|not only)\b', before) or has(r'\b(?:until|before)\b', after):
        return False
    if has(r"\b(?:won't|wouldn't|shouldn't|couldn't|don't|doesn't|didn't|can't|cannot) "
           r"(?:(?:be |have to |need to |want to |plan to |intend to |support |favor |anticipate |expect )(?:a |an |any )?)?$", before):
        return True
    negative = r"(?:isn't|aren't|wasn't|weren't|(?:is|are|was|were) not|not)"
    baseline = r"(?:(?:our|the|my|anyone's|anybody's|their|his|her|a) )?(?:base ?case|baseline|central expectation|most likely (?:case|outcome|next move))"
    if (has(r"\b"+negative+" "+baseline+r"\b.{0,105}$", before)
            or has(r"^\s+(?:(?:next|this) (?:year|month|quarter) )?"+negative+" "+baseline+r"\b", after)):
        return True
    if has(r"\b(?:(?:do|does|did|would|will|could) not|don't|doesn't|didn't|wouldn't|won't|couldn't|no longer) "
           r"(?:see|think|expect|anticipate|project|foresee|envision|plan|favor|intend|support|believe|predict|want)"
           r"(?: (?:that|we|the|they|it|will|would|to|be|likely|next|move|a|an|any|further|additional|another|need|for|appropriate|committee|fed|should|going|there|are|is)){0,14}\s*$", before):
        return True
    if has(r"\b(?:not a single|no) (?:person|participant|member|participants|members|one) "
           r"(?:(?:on|of) the committee )?(?:wrote down|expressed|called for|support\w*|favor\w*|expect\w*|anticipat\w*|project\w*|want\w*)\b.{0,65}$", before):
        return True
    return has(r"^\s+(?:isn't|aren't|is not|are not|would not be|won't be|will not be|wouldn't be|is unlikely to be) "
               r"(?:likely|expected|anticipated|projected|appropriate|on the table|our expectation)\b", after)


def emit(txt,origin,j,rejected=None):
    t=clean(txt)
    if has(SKIP,t) or has(r'\b(?:investors|foreign economies|other economies|financial markets would|priced in|market perception|banks anticipated|someone|not on a preset course|policy tightening abroad|other countries)\b',t):return []
    strength=broad(t) if origin=='minutes' else 1.0
    hits=[]
    def vote(k,sign,w,rule):
        if w>0:hits.append(Hit(k,sign,w,rule,origin,j,txt))
    # Before explicit public targets, directive asymmetries describe the next move.
    if has(r'reserve restraint (?:would|might) be acceptable|bias (?:toward|in favor)|asymmetr\w* (?:toward|in the direction)|tilted (?:in the direction of|toward)',t):
        if not has(r'(?:slightly|somewhat) (?:greater|lesser) or (?:slightly|somewhat) (?:greater|lesser)|no bias|without a bias|remove .{0,10}bias',t):
            if has(r'greater reserve restraint would|(?:bias|tilted|asymmetr\w*) (?:toward|in favor of|in the direction of) (?:greater |additional |more |further )?(?:firm|tight|restraint)',t):vote('rates',1,.5*strength,'directive')
            if has(r'lesser reserve restraint would|(?:bias|tilted|asymmetr\w*) (?:toward|in favor of|in the direction of) (?:less |additional |more |further )?(?:eas|accommodation)',t):vote('rates',-1,.5*strength,'directive')
    if not has(r'possibility|conditioned|was (?:still )?restrictive|continued to be restrictive|restrictive stance (?:could|might)|eventually lower|was currently restrictive',t) and has(r'\b(?:continu\w*|further|remain\w*|maintain\w*|hold\w*|stay\w*|keep\w*|for some time|longer)\b',t):
        if has(r'\b(?:maintain\w*|remain\w*|stay\w*|hold\w*|keep\w*|continu\w*).{0,51}\b(?:restrictive|restraint|elevated rate|rate elevated)\b',t) and not has(r'less restrictive|no longer|too restrictive|too long|risks? of|overly restrictive|how long|could unduly|if (?:the )?economy|at this meeting|adverse effects|uncertain|option|negative effect',t):
            vote('rates',1,.5*strength,'retaining restraint')
        if has(r'(?:exceptionally low|near.zero|highly accommodative|very low levels of the rate|maintain this target range until)',t) and has(r'extended|considerable|until|warrant|for some time|at least|through',t):
            vote('rates',-1,.5*strength,'extended accommodation')
    if has(r'\b(?:no participants|none of the participants|no members|none of the members)\b',t):
        return hits
    if not has(FORWARD,t):return hits
    if has(r'\b(?:timing (?:and pace )?of (?:the )?(?:first |initial )?|around the time of|once (?:the committee|it) begins|when the committee eventually|after (?:the time of )?(?:the |an )?(?:first |initial )?(?:increase|hike|liftoff)|date of liftoff|before (?:it |the committee )?start\w*|at the appropriate time|when appropriate|how soon|market reaction|ability to|technical factors)\b',t) and not has(r'would .{0,25}warrant|as soon as|appropriate (?:at|by|in) the|faster than|earlier than|earlier start',t):return hits
    for clause in re.split(r'; |, (?:but |whereas |while |and (?:anticipates|expects) |although )| and (?=anticipates |expects |participants |planned )',t):
        if not has(FORWARD,clause) and len(clause)<len(t) and not has(r'pace|sooner|later|additional|timing',clause):continue
        for topic,sg,pattern in [('rates',1,UP),('rates',-1,DOWN),('assets',1,BALUP),('assets',-1,BALDN)]:
            for m in regex(pattern).finditer(clause):
                prev=clause[:m.start()];post=clause[m.end():]
                if denies_move(prev,post):
                    if rejected is not None and topic == 'rates':
                        rejected.append((j,sg))
                    continue
                if has(r'\b(?:adverse effects|at this juncture|in the past|previously announced|views on the extent|how much further|what extent|whether it|whether to|could prove counterproductive|appeared to be working|put in place|under way in|effectiveness of|already in place|tightening to date|they had supported|over the previous|that had been)\b',clause):continue
                if topic=='assets' and has(r'continue (?:the process of )?reducing|maintain (?:the |its )?pace of .{0,35}decline|ongoing runoff|continued runoff|(?:rate|funds rate) (?:is |was )?reduced',clause):continue
                if has(r'\b(?:the risks of|reasons for|as a result of|understanding of|observed that slowing|slowing in the pace of|they (?:had|have) supported)\b.{0,38}$',prev):continue
                if has(r'\b(?:cannot|did not|does not|do not|should not|would not) (?:necessarily )?(?:imply|amount|mean|signal|suggest|rule out|interpret)',clause):continue
                if has(r'^ (?:of (?:unemployment|employment|growth|inflation|interest|return|change|increase|productivity|job)|in (?:the )?(?:labor|housing|credit|financial|lending|oil|bank|supply|resource|international|job|auto|product)|on (?:growth|demand|economic|aggregate|activity)|was (?:appropriate|under way|viewed as|unlikely)|actions? implemented|implemented|approved|adopted|that (?:occurred|took)|last year|earlier this|(?:to its elb )?had|typically|would not be triggered|seemed unlikely|would be unlikely|as an unlikely)',post):continue
                if has(r'\b(?:reversal of|pace of|approach to|need to wait before|appropriateness of|careful consideration before|reduce the need for|the time of|first|implementation of|uncertainty about|in light of|despite|prior to|concerns? about the impact of|consequences of|inappropriate expectations of|following|conditions for beginning|separate from|before|absent|without|if there were|against|ongoing monetary|assess the need for)\b.{0,24}$',prev) and not has('earlier|faster|sooner|slower|slow the|slowing|gradual|continued|further pace|warrant|appropriate to|expect',prev):continue
                if has(r'(?:basis points?|percentage point).{0,22}(?:to |at |because|in light|was |as |given|in order|today|for |at this)',post[:50])and not has('next|upcoming|future|another|further|earlier than',clause):continue
                if has(r'\b(?:earlier action|risks? around|risks? related to|maximum employment would|had been|would not be|were unlikely|should not infer|if the committee were|could not be ruled out|with regard to the size of|differed with regard|would depend on|hypothetical|we had|views? on (?:when|whether)|discussed the timing)\b',clause)and not has('going forward|in the future|likely appropriate|further .{0,12}increases would',clause):continue
                if has(HISTORY,prev) or has(r'^ (?:last|earlier|over the past|in the past|so far|to date|that (?:had|took)|since|already|of (?:lending|bank|credit|financial|housing|mortgage))',post):continue
                if has(r'(?:mortgage|interest|tax|exchange|money market|other|loan|unemployment|participation|inflation|growth|savings|wage|foreign|lending|natural) $',prev):continue
                if has(r'\b(?:cumulative|past year|already undertaken|to date|resulted in|effects? of the|impact of the|after the committee|timing of any|in determining the extent|in determining how|in considering the extent)\b',clause):continue
                if has(ACT,clause) and not has(r'ongoing increases|additional (?:firming|easing)|further (?:increases|reductions|tightening)|at (?:a |the )?future meeting|after this meeting',clause):continue
                if topic=='assets'and not has(r'asset|treasury|securities|balance sheet|reinvest|runoff|taper|mbs|purchases by the committee',clause):continue
                if has(r'pace of (?:a )?decline in|pace of (?:reduction|runoff)|pace of (?:economic|output)',post[:40])and topic=='rates':continue
                if has(r'credit|lending|financial conditions',m[0])or (topic=='rates'and has(r'^(?:further|more|continued) tightening$',m[0])and has(OTHER,clause)and not has('monetary|policy|rate ',clause)):continue
                if has(r'^(?:withdraw|remov|reduc)\w* .*accommodation',m[0])and has(r'purchases|taper',clause):continue
                if has(r'not (?:be )?interpreted|should not be taken|not on a preset|cannot rule out|neither|did not mean|not a signal|premature to (?:say|tell)|not (?:foreclos|rule out)|not necessarily',clause):continue
                if has(NEG,prev)or has(POSTNEG,post)or has(r"\b(?:don't|won't|didn't|doesn't|wouldn't) (?:see|anticipate|expect) (?:a |an |the |any )?$",prev)or has(r'\b(?:did not expect|do not expect|would be premature|not expect|no longer anticipated|not appropriate|no need|not yet (?:be )?(?:appropriate|ready)|does not expect|do not (?:anticipate|see)|unlikely to be appropriate)\b.{0,100}$',prev):
                    if has('until|before',post):vote(topic,sg,.25*strength,'threshold')
                    continue
                if has(r'\b(?:may|might|if|could|scenario\w*|possibility|prepared|when|unless|conditional|consideration|possibl[ey]|a case for|risk of|will depend|should inflation|would be willing|would consider)\b',clause) and not has(r'baseline|modal outlook|if .{0,58}(?:as (?:expected|projected)|in line with|confirm\w*|as anticipated)|would (?:probably|likely) be appropriate (?:this|at|over)',clause):
                    w=.5;rule='conditional'
                elif has(r'\bmay\b|might|\bcould\b|\bif\b|possibility|a case for|room for|open to|possible|prospect of|prepared to|would be willing|risk of|premature|should (?:be )?the|appropriate to consider|discussion of|willingness|would consider|warrant consideration',clause)and not has(r'baseline|likely|expect\w*|anticipat\w*|if .{0,51}(?:evolve\w*|as (?:expected|projected)|outlook)|if .{0,28}confirm\w*',clause):
                    w=.5; rule='conditional'
                elif has(r'appropriate|expect\w*|anticipat\w*|call\w* for|project\w*|base(line)?|will|warrant\w*|likely|necessar\w*|need\w*|support\w*|should|require\w*|judged|favor\w*|prefer\w*|intend\w*|envision\w*|agreed|plans? (to|for)|prepared|time has come',clause):w=1;rule='path'
                else:continue
                vote(topic,sg,w*strength,rule)
    return hits


# Compute maxima instead of giving more votes to a verbose discussion.
TOPICS=('rates','assets')
def best(hits):
    return {(k,sg):max((x.strength for x in hits if (x.topic,x.sign)==(k,sg)),default=0.)
            for k in TOPICS for sg in (1,-1)}
def stance(b):
    # Prioritize a directional signal in expected rates over the balance sheet.
    if max(b['rates',1],b['rates',-1])>0:
        return 2*(b['rates',1]-b['rates',-1])
    return 1.5*(b['assets',1]-b['assets',-1])

def weight(txt,k,f):
    t=txt.lower()
    def has(rx):return int(bool(re.search(rx,t)))
    tool=has(r'policy (?:stance|rate|path|firming|easing|action|tightening|accommodation)|(?:stance|easing|tightening|firming|course) of (?:monetary )?policy|funds rate|target range|monetary policy|reserve (?:pressure|conditions|restraint)|rate (?:cut|increase|hike|reduction)|\brates?\b.{0,8}(?:higher|lower|move)|purchases|balance sheet|runoff|taper|liftoff|forward guidance|intermeeting|directive|accommodation|restrictive')
    move=has(r'hikes?|rais(?:e|ing)|\bcuts?\b|tighten|firmer|firming|further|additional|lower|reduce|eas(?:e|ing)|increase|decline|decrease|restraint|accommodat|pace|hold|maintain|unchanged|higher|balance of risks|reduction|restrictive|expansion|lesser|bias|asymmetr|symmetr')
    future=has(r'\b(?:would|might|could|likely|may|should|soon|sooner|slower|faster|prepare\w*|next|coming|continue\w*|expect\w*|anticipat\w*|warrant\w*|further|additional|outlook|later|time|eventual\w*|ahead|future|if|until|gradual\w*|pace|patient|intermeeting)\b')
    breadth=has(r'participants?|members?|committee|colleagues|fomc')
    alt=has(r'(?:few|couple|many|some|others|minority|number of|several|majority|most|all|various|other) (?:of (?:the )?)?(?:members|participants|them|us)|preferred|preference|could have|would have|close call|argued|alternative|favored|disagree')
    timing=has(r'next|upcoming|longer than|later this|earlier|faster|quicker|near term|near-term|at some point|in the future|sooner|over time|this year|by the end|this calendar|coming|gradual|patient|intermeeting|considerable time|for some time|further (?:rate|increases|reductions|policy)|ongoing increases|ready to|begin (?:to|discuss)')
    action=has(r'at this meeting|at today.s meeting|today decided|decided (?:today )?to|voted for|raised the target|lowered the target')
    noise=has(r'market participants|staff |open market desk|technical|administered rates|implementation|minimum bid|other central banks|press release|discount rate|federal reserve bank of|money markets|repo |standing facility|foreign central|exchange rate|trading desk|fine.tuning|m2 and m3')
    rate=has(r'funds rate|target range|policy rate|rate (?:increases?|hikes?|cuts?|reductions?)|policy (?:firming|easing)|(?:tighten|eas|firm)ing of (?:monetary )?policy|reserve restraint|intermeeting|remove.*accommodation|accommodation.*removed')
    val=5*tool+1.5*move+2*future+1.5*timing+1.5*rate-6*noise
    if k=='M':val+=1.2*breadth+1.5*alt+1.6*f-2*action*(1-alt)-2*(f<.44)
    if k=='C':val+=1.2*alt+1.3*has(r'likely|next|premature|too (?:soon|early)|continue to|further|time to|begin to|possib|majority|prepared to')-2*action
    if k=='S':val+=2*has(r'anticipates|expects|judges|likely|will continue|further|additional|warrant|appropriate|maintain')
    return val,tool,alt,timing,action,noise
def select(body,k,n):
    ss=sentences(body)
    ranks={i:weight(s,k,(i+1)/len(ss))for i,s in enumerate(ss) if 35<=len(s)<=650}
    order=sorted(ranks,key=lambda i:-ranks[i][0])
    keep=[]
    def add(pool):
        for i in pool:
            if i not in keep and not any(ss[i]==ss[j] for j in keep):
                keep.append(i);break
    if k=='S':add([i for i in ranks if ranks[i][1] and re.search('decid|target|funds rate',ss[i],re.I)])
    add(order)
    if k=='M':
        add([i for i in order if ranks[i][1] and ranks[i][2] and not ranks[i][-1]])
        add([i for i in order if ranks[i][1] and ranks[i][3] and not ranks[i][-1]])
    if k=='C':
        add([i for i in order if i>len(ss)*.25 and ranks[i][1]])
    for _ in range(n-len(keep)):add(order)
    return [ss[i] for i in sorted(keep)]

# A speech can be about technology, supervision or market plumbing. Before
# feeding it to the minutes model, require a policy view in the speaker's
# own words. These rules do not enter the minutes fit.
SPEECH_TOOL=r'\b(?:rates?|policy|target range|restraint|restrictive|accommodation|tighten\w*|eas\w*|balance sheet|asset purchases|runoff|basis points?|liftoff)\b'
OWN = (
    r"\b(?:i (?:believe|see|favor|support|expect|prefer|would|think|anticipate|project|judge|view|foresee|am|"
    r"remain|continue|lean|will|want|find|feel|argue)|i'm|my (?:own |current )?(?:view|assessment|baseline|"
    r"outlook|judgment|forecast|preference|expectation|opinion)|to me|we (?:should|will|need|must|expect|have to|"
    r"are likely|may need|ought|can|could|might|would)|(?:fomc|committee|fed) (?:will|should|needs? to|must|"
    r"is likely to)|(?:policy|rates?|stance|tightening|easing|increase|reduction|cuts?|hikes?) (?:is |are |"
    r"will be |would be |may be )?(?:now |likely )?(?:appropriate|needed|necessary|warranted))\b"
)
NOT_OWN = (
    r"\b(?:market (?:participants?|pricing|contacts|expectations?)|markets? (?:have |are |had )?(?:interpret\w*|"
    r"expect\w*|pric\w*|anticipat\w*)|(?:people|most|many|others) (?:have |had )?(?:expected|anticipat\w*)|"
    r"interpreted|tools?|ability to|capacity to|at our disposal|have (?:the )?(?:means|power|authority)|"
    r"can always|could always|other (?:central )?banks|as a technical matter|as (?:a|the) result of|"
    r"in response to (?:a |the )?(?:rate|higher|lower)|due to (?:the |higher |lower )?(?:rate|interest rates)|"
    r"because of (?:higher|lower)|resulted in|recent monetary policy actions|rate[s]? and terms|in (?:an|"
    r"a) (?:example|scenario)|in (?:the )?event of|bar for|uncomfortable|uneasy|concern(?:ed|s)? (?:about|over)|"
    r"hesitant|reluctant|skeptic\w*|counterproductive|mistake|mistaken|resist|less need for|case against|"
    r"slow\w* the pace of rate increases|risks? (?:placing|creating)|costs? of|threat of|could trigger|"
    r"should the (?:fed|fomc|committee) (?:decide|choose)|timing of|effects? of|impact of|past increases|"
    r"we.ve (?:seen|taken)|by now|of recent|investors?|futures (?:markets?|prices?)|traders?|respondents?|"
    r"survey (?:of|participants?)|they expect|economists expect|(?:some|others) (?:argue|expect|believe|view|see)|historically|"
    r"in the past|at the time|back then|in hindsight|at that time|in retrospect|had we|i (?:had|thought|expected|"
    r"believed|supported|favored|preferred|would have)|we (?:had|were|thought|expected|decided|raised|lowered|"
    r"cut in)|would have been|back in (?:19|20)\d\d|for example|generally|typically|in theory|textbook|"
    r"hypothetical|one scenario|alternatively|less likely|unlikely|depending on|could also|either direction|"
    r"in either direction|two.sided|both directions|how (?:we|the fed) (?:use|set)|can provide|"
    r"effective lower bound|market.functioning|discount window|interest on reserves|repo facility|"
    r"other central banks?|bank of (?:england|japan)|ecb)\b"
)
NONPOLICY = (
    r"\b(?:prepayment penalt(?:y|ies)|annual percentage rates?|(?:fomc|committee|fed)'s decisions? to (?:cut|raise|lower|increase|reduce) .{0,90}\bin (?:19|20)\d\d)\b|"
    r"\b(?:tax|tariff|exchange|mortgage|unemployment|participation|vacancy|delinquency|default|savings?|growth|"
    r"productivity|inflation|longer.term|long.term|market|real estate|birth|deposit|labor force|employment|"
    r"capitalization|lending|neutral|natural|hurdle) rates?\b|\brates? of (?:inflation|growth|return|increase|"
    r"change|unemployment|employment|productivity|interest on)\b"
)
REJECT = (
    r"\b(?:not|never|no|unlikely|doubt|against|oppose|reject|premature|too early|too soon|risk(?:s|y)? (?:of|that|"
    r"allowing|placing|pushing|putting|creating)|risky to|little (?:case|reason|need|support)|unadvisable|"
    r"inadvisable|imprudent|unwise|inappropriate|cautious|caution|skeptical|harm|without (?:having to|the need to|"
    r"a need to)|before (?:we |i |considering)|too (?:restrictive|accommodative)|not yet|too late|too far|avoid|"
    r"unclear|uncertain|less likely|wouldn't|don't|doesn't|can't|isn't|shouldn't|haven't|couldn't|cannot|won't|"
    r"whether|possibility of|rather than|instead of)\b"
)
TIGHTER = (
    r"\b(?:(?:raise|raising|increases?|increasing|hikes?|hiking|lift|lifting|push up|higher) (?:in |the |our |"
    r"short.term |overnight |policy |interest )*(?:rates?|target range)|(?:interest )?rates? (?:increase[sd]?|"
    r"hikes?|to (?:rise|go up|move higher)|(?:will |should |would |may |must |might |need to |have to |to |be |"
    r"move |go |somewhat )+(?:high(?:er)?|up|raised|increased))|(?:raising|increasing|raise|"
    r"increase) (?:the )?target|tighten(?:ing)? (?:the |our |stance of |monetary )*policy|(?:more |further |"
    r"additional )(?:monetary |policy )?(?:tightening|restraint)|(?:remain|stay|keep|maintain|move to|need|become|"
    r"need to be|be) (?:a |the |our |current |in |policy |more |slightly |somewhat |moderately |sufficiently |"
    r"modestly |monetary )*restrictive|(?:a |more )?restrictive (?:monetary |policy )?(?:policy|stance) (?:is |"
    r"will be |would be )(?:now |likely )?(?:needed|appropriate|necessary|warranted)|(?:remov\w*|withdraw\w*|"
    r"reduc\w*) (?:some |of |the |policy |monetary )*accommodation)\b"
)
EASIER = (
    r"\b(?:(?:cuts?|cutting|lower|lowering|reduce|reducing|reductions?|decrease|decreasing) (?:in |the |our |"
    r"short.term |overnight |policy |interest )*rates?|(?:rate|rates) (?:cuts?|reductions?|to (?:fall|come down|"
    r"move lower)|(?:will |should |would |may |must |might |need to |have to |to |be |move |go |"
    r"somewhat )+(?:lower|down|cut|reduced|lowered))|eas(?:e|ing) (?:the |our |stance of |monetary )*policy|"
    r"(?:more |further |additional )(?:monetary |policy )?(?:easing(?! of (?:price|inflation|cost|supply|wage)\b)|accommodation)|(?:remain|stay|keep|maintain|"
    r"move to|need|become|need to be|be) (?:a |in |policy |more |somewhat |moderately |"
    r"monetary )*(?:accommodative|less restrictive)|(?:dial back|reduc\w*|remov\w*|eas\w*) (?:the |degree of |"
    r"policy )*(?:restrictiveness|restriction|restraint))\b"
)
HOLD = (
    r"\b(?:hold (?:the |interest )?rates? (?:steady|unchanged|here|at)|(?:keep|leave|maintain|hold) (?:our |the |"
    r"interest |current |monetary )*(?:rates?|policy|stance)(?: of (?:monetary )?policy)? (?:steady|unchanged|"
    r"where it is|where they are|at (?:its |their |the )?current)|(?:policy|rates?).{0,45}(?:stay on hold|"
    r"remain on hold|in a good (?:place|position)|remain unchanged)|stay on hold|maintain the current stance)\b"
)


@lru_cache(maxsize=32000)
def speech_view(sentence):
    if '?' in sentence or not has(SPEECH_TOOL,sentence):
        return None
    t=clean(sentence)
    t=re.sub(r"\bi (?:also |currently |personally |still |now |strongly |firmly )+", "i ", t)
    # A negative condition on inflation is not a negation of a subsequent recommendation.
    if has(r"^(?:if |should |unless ).{1,160}, .{0,20}\b(?:i believe|i expect|we should)\b",t):
        t=re.sub(r"^[^,]+, ", "if ", t)
    if not has(OWN,t) or has(NOT_OWN,t) or has(NONPOLICY,t):
        return None
    if has(REJECT,t) or has(r"\b(?:was|were|had been|has been|last (?:year|month|week|meeting)|used to|past (?:year|decade)|in (?:19|20)\d\d we|recent (?:interest )?rate (?:cuts|reductions|increases)|(?:fomc|fed|we|committee) (?:reduced|cut|lowered|raised|increased|voted|decided|began)|the act of|when i|would have|then.policy|we have (?:raised|cut|reduced)|we.ve (?:cut|raised)|in (?:the )?absence of)\b",t):
        return None
    if has(r"\b(?:we can|we could|we would|as i will|i (?:want to|am) (?:assure|explain|discuss))\b",t) and not has(r"\b(?:will need|should|appropriate|i (?:favor|believe|prefer|expect)|my baseline|warranted|necessary)\b",t):
        return None
    if has(r"\b(?:cutting|lowering|raising|increasing) (?:the )?rate[s]? (?:may|could|would|might|can) (?:be risky|cause|lead|hurt|harm|make|create|risk)",t):
        return None
    conditional=has(r"\b(?:if|unless|could|might|may|consider|considered|in that case|possibly|potentially|depending)\b",t)
    if conditional and not has(r"\b(?:my baseline|as (?:i |we )?expect|in line with|i (?:expect|favor|believe|support|would favor|would support|anticipate)|we (?:expect|will|should|need))",t):
        return None
    # Describing today's stance is different from advocating its continuation.
    if has(r"\b(?:remains?|is|still|currently) (?:somewhat |very |moderately )?(?:restrictive|accommodative)\b",t) and not has(r"should|will|need|favor|support|necessary|warranted|appropriate|prefer|must|want",t):
        return None
    up,down=has(TIGHTER,t),has(EASIER,t)
    if has(r"\b(?:maintain|hold(?:ing)?|keep) (?:the |our |current |monetary |policy |at its |a |somewhat |modestly |slightly |sufficiently )+restrictive\b",t):
        up=True
    if up and down:
        return None
    if up or down:
        return ("rates",1 if up else -1,.5 if conditional else 1.)
    if has(HOLD,t) and not has(r"\b(?:in a good (?:position|place) to (?:raise|lower|cut|ease|tighten)|would allow|would enable)\b",t):
        return ("hold",0,1.)
    if has(r"\b(?:our |fed.s |the )?(?:balance sheet|asset purchases|runoff)\b",t):
        up,down=has(BALUP,t),has(BALDN,t)
        if up!=down and has(r"\b(?:we (?:should|will|need)|i (?:expect|favor|support|prefer|believe)|should (?:begin|start|continue|end|stop))\b",t):
            return ("assets",1 if up else -1,.5 if conditional else 1.)
    return None


def speech_excerpts(body):
    ranked=[]
    for i,s in enumerate(sentences(body)):
        if 35<=len(s)<=650 and has(SPEECH_TOOL,s):
            view=speech_view(s)
            if view:
                ranked.append((view[2],i,s))
    if not ranked:
        return select(body,"C",5)
    unique={}
    for strength,i,s in ranked:
        unique.setdefault(s,(-strength,i))
    return sorted(sorted(unique,key=unique.get)[:5],key=lambda s:unique[s][1])


def speech_signal(excerpts):
    views=[(speech_view(s),i) for i,s in enumerate(excerpts) if speech_view(s)]
    if not views:
        return None,None
    strongest=max(x[0][2] for x in views)
    top=[(v,i) for v,i in views if v[2]==strongest]
    if any(v[0]=="rates" for v,i in top):
        top=[(v,i) for v,i in top if v[0]!="assets"]
    if len({v[1] for v,i in top})>1:
        return None,None
    (topic,sign,weight),index=min(top,key=lambda x:len(excerpts[x[1]]))
    return sign*weight*(2. if topic=="rates" else 1.5),{"index":index,"topic":topic}
