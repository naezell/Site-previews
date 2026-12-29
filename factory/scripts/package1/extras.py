"""Optional materials supplied and cleared by the business owner."""
from html import escape
from pathlib import Path
from shutil import copyfile
from urllib.parse import urlsplit

def extras(job,site,source):
    parts=[]
    if job.get('photos'):
        figures=[]
        for key in ('before','after'):
            photo=job['photos'][key]
            asset=source.parent/photo['file']
            if asset.suffix.lower() not in ('.jpg','.webp','.png','.jpeg') or asset.parent!=source.parent:
                raise ValueError('Provide a local photo alongside the source file')
            filename='project-'+key+asset.suffix
            copyfile(asset,site/filename)
            figures.append(f'<figure><img loading="lazy" src="{filename}" alt="{escape(photo["alt"])}"><figcaption>{key.title()}</figcaption></figure>')
        parts.append('<div class="p1-grid">'+''.join(figures)+'</div>')
    if job.get('testimonial'):
        item=job['testimonial']
        parts.append(f'<blockquote>“{escape(item["quote"])}”<br>— {escape(item["credit"])}</blockquote>')
    for label,url in job.get('social',{}).items():
        parsed=urlsplit(url)
        if parsed.scheme!='https' or not parsed.hostname:
            raise ValueError('Use an HTTPS profile link')
        parts.append(f'<a href="{escape(url)}">{escape(label)}</a>')
    return '<div class="p1-more">'+''.join(parts)+'</div>' if parts else ''
