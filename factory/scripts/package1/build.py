"""Compile a private, static Package 1 catalog from trusted original previews."""
import csv,json,re,shutil,sys
from pathlib import Path
from html import escape as e
from urllib.parse import quote
from guides import GUIDES
from extras import extras
from printables import card,guide

CSS=Path(__file__).with_name('panel.css').read_text()
INK=dict(zip(GUIDES,['#194934','#11485a','#194066','#2b4937','#693d2a','#283f4e','#173c50']))

def letters(name,city,contact,info):
    service,title,brief,steps,tip=info
    return f"""OWNER COPY   /   {name}
Manual drafts for customers who requested follow-up. Attach guide.pdf to the
first email. Check the signature and add your usual business footer before use.

01   /   With the guide
Subject: Your copy of {title}

Hi,

Thanks for getting in touch with {name}. I've attached our one-page guide for your next project in the {city} area. You can print it and check off each step as you go.

If you reply with your ZIP code and a short description of the job, we can start with the questions that matter for your property.

{name}
{contact}

02   /   Three days later
Subject: One thing to check before comparing estimates

Hi,

Here's a tip from our {service.lower()} checklist that can save a second round of questions.

{tip}

If two estimates cover different things, reply with the part you're unsure about. We're happy to explain what to ask.

{name}
{contact}

03   /   One week after the first note
Subject: Still planning your project in {city}?

Hi,

If you'd like an estimate, the most useful details are {brief}. A rough description is fine. Include your ZIP code and preferred timing so we can discuss availability.

Reply here when you're ready. If your plans have changed, there's no need to respond.

{name}
{contact}
"""

def build(job,out):
    src=Path(job['source'])
    s=src.read_text()
    name,city,phone,email,place,slug,industry=[job[k].strip() for k in ('name','city','phone','email','place','slug','industry')]
    if not (re.fullmatch('[a-z0-9-]+',slug) and name and city and
            re.fullmatch(r'(?:[0-9]{10})?',phone) and re.fullmatch(r'(?:Ch[\w-]{25})?',place)
            and (not email or re.fullmatch(r"[\w.+-]+@[\w.-]+\.\w+",email))):
        raise ValueError(slug)
    if 'id="p1"' in s or s.count('</main>')!=1 or 'noindex' not in s:
        raise ValueError('Expected an original, non-indexed preview: '+slug)
    site=out/'previews'/slug
    owner=out/'owner'/slug
    site.mkdir(parents=True)
    owner.mkdir(parents=True)
    for asset in (src.parent.glob('*.webp') if src.name=='index.html' else []):
        if asset.name in s:shutil.copyfile(asset,site/asset.name)
    info=GUIDES[industry]
    service,title,brief,steps,tip=info
    location=city+', TX'
    ink=INK[industry]
    number=f'({phone[:3]}) {phone[3:6]}-{phone[6:]}' if phone else ''
    contact='   /   '.join(filter(None,[number,email])) or 'Contact the business through its public listing.'
    guide(site/'guide.pdf',name,location,contact,ink,info)
    (owner/'emails.txt').write_text(letters(name,city,contact,info))
    review='https://search.google.com/local/writereview?placeid='+place if place else ''
    if review:card(owner/'review-cards.pdf',name,location,review,ink)
    desc=f'{service} in {location}. Contact {name} for an estimate or download the project checklist.'
    schema={'@context':'https://schema.org','@type':'LocalBusiness','name':name,'description':desc,
            'areaServed':location,'knowsAbout':service}
    msg=quote(f'Hi {name}, could I get an estimate? My ZIP code is _____. Project details: _____',safe='')
    def link(url,label,btn=False):
        return f'<a class="{"p1-btn" if btn else "p1-link"}" href="{e(url)}">{e(label)}</a>'
    actions=[]
    if phone:
        schema['telephone']='+1'+phone
        actions.extend([link('tel:+1'+phone,'Call '+number,True),link('sms:+1'+phone+'?body='+msg,'Text for a quote',True)])
    if email:
        schema['email']=email
        actions.append(link('mailto:'+email+'?subject=Estimate%20request&body='+msg,'Email for a quote',True))
    if not actions:
        if 'id="contact"' not in s:raise ValueError('Missing contact section')
        actions.append(link('#contact','Find the business',True))
    maps='https://www.google.com/maps/search/?api=1&query='+quote(name+' '+location,safe='')
    if place:maps+='&query_place_id='+place
    actions.append(link(maps,'View on Maps'))
    if review:actions.append(link(review,'Review on Google'))
    faq=[('What should I include in my request?',f'Start with your ZIP code and preferred timing. Helpful details include {brief}.'),
         ('Is my address in the service area?',f'For projects in or near {location}, share your neighborhood or ZIP code with {name} to confirm availability.'),
         ('How do I compare quotes?',tip)]
    details=''.join(f'<details><summary>{e(q)}</summary><p>{e(a)}</p></details>' for q,a in faq)
    panel=f"""<section id="p1" aria-label="Project planning" style="--p1-ink:{ink}"><div class="p1-grid">
    <div class="p1-cover"><small>{e(name)}</small><h2>{e(title)}</h2>
    <p>Four steps to plan your project, a tip for comparing quotes and space for notes.</p>
    <a class="p1-btn" href="guide.pdf" download>Download checklist ↓ PDF</a></div>
    <div><small>{e(location)}</small><h2>Planning a project?</h2>{details}
    <div class="p1-actions">{''.join(actions)}</div></div></div>{extras(job,site,src)}</section>"""
    s=re.sub('<title>.*?</title>',lambda _:f'<title>{e(name)} | {e(service)} in {e(location)}</title>',s,count=1,flags=re.S|re.I)
    s=re.sub(r'<meta\s+name=["\x27]description["\x27][^>]*>','',s,flags=re.I)
    data=json.dumps(schema,ensure_ascii=False).replace('<',r'\u003c')
    s=s.replace('</head>',f'<meta name="description" content="{e(desc)}"><script type="application/ld+json">{data}</script><style>{CSS}</style></head>')
    marker=re.search(r'<section[^>]{0,140}id="(?:contact|quote)"',s)
    pos=marker.start() if marker else s.index('</main>')
    s=s[:pos]+panel+s[pos:]
    # Keep the original hero eager and defer subsequent images.
    images=list(re.finditer(r'<img\b[^>]*>',s,flags=re.I))
    for image in reversed(images[1:]):
        if 'loading=' not in image.group().lower():
            pos=image.start()+4
            s=s[:pos]+' loading="lazy" decoding="async"'+s[pos:]
    (site/'index.html').write_text(s)
    return [name,location,industry,slug,number,email,review]

def main(jobs,out):
    out.mkdir(parents=True,exist_ok=False)
    rows=sorted(build(j,out) for j in jobs)
    with (out/'coverage.csv').open('w',newline='',encoding='utf-8-sig') as f:
        w=csv.writer(f)
        w.writerow(['Business','Market','Category','Folder','Phone','Email','Google review (confirm before printing)'])
        w.writerows(rows)
    entries=[]
    for name,location,industry,slug,phone,email,review in rows:
        links=[('Site','previews/'+slug+'/index.html'),('Guide','previews/'+slug+'/guide.pdf'),('Emails','owner/'+slug+'/emails.txt')]
        if review:links.append(('Cards','owner/'+slug+'/review-cards.pdf'))
        buttons=''.join(f'<a href="{url}">{label}</a>' for label,url in links)
        entries.append(f'<article><b>{e(name)}</b><br>{e(location)} · {e(GUIDES[industry][0])}<div>{buttons}</div></article>')
    (out/'index.html').write_text("""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>7D | Package 1</title>
<style>body{max-width:1120px;margin:5% auto;padding:0 5%;font:16px/1.6 system-ui;background:#f5f5ee;color:#153932}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));gap:14px}article,input{background:white;border:1px solid #d4ded5;border-radius:14px;padding:18px}article div{margin-top:10px}input{font:inherit;width:100%;box-sizing:border-box;margin:10px 0 24px}a{color:#14624e;margin-right:14px;display:inline-block;padding:8px 0}h1{font: bold 40px Georgia}</style>
<body><b>7D BUSINESS SOLUTIONS &nbsp; / &nbsp; PRIVATE REVIEW</b><h1>Package 1 · """+str(len(rows))+""" previews</h1>
<p>Search by business, city or service. Confirm each Google listing before printing cards. Check text capability, contact information, image permissions and service details with the owner before launch. Keep this catalog and the owner folder private.</p>
<input type="search" aria-label="Filter previews" placeholder="Search by name, market or service"><main>"""+''.join(entries)+"""</main>
<script>document.querySelector('input').oninput=function(){for(const a of document.querySelectorAll('article'))a.hidden=!a.textContent.toLowerCase().includes(this.value.trim().toLowerCase())}</script></body></html>""")

if __name__=='__main__':
    main(json.loads(Path(sys.argv[1]).read_text()),Path(sys.argv[2]))
