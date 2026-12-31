import { escape, external, images, Problem } from './model.mjs';
import { renderSite } from './render.mjs';

const utf8 = new TextEncoder();
const extensions = { 'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp' };

async function selectedAssets(content, rows) {
  const selections = content.assets ?? [];
  if (!Array.isArray(selections) || selections.length > 4) {
    throw new Problem(400,'Select up to one logo and three photos for the website.');
  }
  const assets = [];
  const approvedFiles = new FormData();
  for (const selection of selections) {
    const { number, alt = '' } = selection ?? {};
    if (!Number.isInteger(number) || number < 1 || number > 4 || assets.some(asset => asset.number === number)
      || typeof alt !== 'string' || alt.length > 180) {
      throw new Problem(400,'Check the image selections and descriptions for this version.');
    }
    const row = rows.find(file => file.number === number);
    if (!row) throw new Problem(409,'A selected image is missing from the submission. Review the draft images.');
    const { kind, mime } = row;
    if (!Object.hasOwn(extensions,mime) || !['logo','photos'].includes(kind) || !row.bytes) {
      throw new Problem(409,'A selected image is unavailable in a supported format. Review the draft images.');
    }
    const bytes = row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes);
    if (!bytes.length) throw new Problem(409,'A selected image has no file data. Review the draft images.');
    if (kind === 'photos' && !alt.trim()) throw new Problem(400,'Describe each selected photo for visitors using screen readers.');
    const path = 'assets/' + (kind === 'logo' ? 'logo' : 'photo') + '-' + number + '.' + extensions[mime];
    approvedFiles.append(kind,new File([bytes],path,{ type:mime }));
    assets.push({ number,kind,alt:alt.trim(),path,mime,bytes });
  }
  approvedFiles.set('rights','yes');
  await images(approvedFiles);
  if (content.heroAsset != null && content.heroAsset !== '' &&
    !assets.some(asset => asset.kind === 'photos' && asset.number === content.heroAsset)) {
    throw new Problem(400,'Choose a selected photo for the main image.');
  }
  return assets;
}

function releaseHtml(content, assets, releaseId) {
  const logo = assets.find(asset => asset.kind === 'logo');
  const hero = assets.find(asset => asset.number === content.heroAsset);
  const photos = assets.filter(asset => asset.kind === 'photos' && asset !== hero);
  const image = (asset, attributes) => '<img src="' + asset.path + '" alt="' + escape(asset.alt) + '" ' + attributes + '>';
  let html = renderSite({ ...content,image:'' },{ demo:false });
  if (releaseId) {
    html = html.replace('<meta name="description"',() => '<meta name="7d-release" content="' + escape(releaseId) + '"><meta name="description"');
  }
  if (logo) {
    html = html.replace('<header><div class="wrap"><a href="#top">',
      () => '<header><div class="wrap"><a class="brand" href="#top">' + image(logo,'decoding="async"'));
  }
  if (hero) {
    html = html.replace('<div class="hero-inner">','<div class="hero-inner with-image">')
      .replace('</div></div></div></section>',
        () => '</div>' + image(hero,'width="800" height="600" decoding="async"') + '</div></div></section>');
  }
  if (photos.length) {
    const gallery = '<section class="block"><h2>Photos</h2><div class="photo-gallery">' +
      photos.map(asset => image(asset,'width="800" height="600" loading="lazy" decoding="async"')).join('') + '</div></section>';
    html = html.replace('<section class="block" id="contact">',() => gallery + '<section class="block" id="contact">');
  }
  if (logo || photos.length) {
    html = html.replace('</style>',
      '.brand{display:inline-flex;align-items:center;gap:.6rem}.brand img{max-width:5rem;max-height:2.5rem;object-fit:contain}.photo-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem}.photo-gallery img{width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;border-radius:.75rem}</style>');
  }
  return html;
}

function ownerGuide(content, options) {
  const oneLine = value => String(value ?? '').replace(/\s+/g,' ').trim();
  const name = oneLine(content.name);
  const domain = oneLine(options.domain);
  const liveUrl = external(options.liveUrl);
  return [
    'Website guide for ' + name,
    '',
    ...(liveUrl ? ['Live website  ' + liveUrl] : []),
    ...(domain ? ['Website domain  ' + domain] : []),
    ...(content.location ? ['Service area  ' + oneLine(content.location)] : []),
    ...(content.phone ? ['Public phone  ' + oneLine(content.phone)] : []),
    ...(content.email ? ['Public email  ' + oneLine(content.email)] : []),
    '',
    'Open and review your website',
    'Unzip this download. Open website/index.html in your browser. Review the business details, services and photos on a phone and a computer. Try the phone and email links with a device that has those apps set up.',
    '',
    'Publish with Netlify',
    'Sign in to your own Netlify account and open https://app.netlify.com/drop. Drag in the extracted website folder. Open the assigned site address and confirm the page and images load. To update an existing site, upload the website folder on that site’s Deploys page.',
    '',
    'Use another hosting service',
    'Upload the contents of the website folder to the public root of any static web host. Keep index.html at the root and keep the assets folder alongside it when included. Use the secure HTTPS address provided by the host.',
    '',
    'Connect and manage your domain',
    (domain ? 'Add ' + domain + ' as a custom domain in your hosting account.' : 'Add the domain you own as a custom domain in your hosting account.'),
    'Follow the DNS instructions shown by your host and verify the HTTPS address after DNS updates. Keep the domain in an account you control. Track its renewal date and preserve the DNS records you use for email.',
    '',
    'Make future updates',
    'Keep a backup of this download. Edit the page copy in index.html using a text editor or give the website folder to a web professional. Keep image paths with their corresponding files. Open the updated page to check it before publishing the folder again.',
    '',
    'Get help',
    'Reply to your delivery contact at 7D Business Solutions if you need help with your website files or want to discuss ongoing updates.'
  ].join('\n') + '\n';
}

const crcTable = Uint32Array.from({ length:256 },(_,value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[index]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipFiles(files) {
  const entries = files.map(({ path,bytes,crc }) => ({ name:utf8.encode(path),bytes,crc }));
  const directoryOffset = entries.reduce((sum,{name,bytes}) => sum + 30 + name.length + bytes.length,0);
  const directorySize = entries.reduce((sum,{name}) => sum + 46 + name.length,0);
  const output = new Uint8Array(directoryOffset + directorySize + 22);
  const view = new DataView(output.buffer);
  const u16 = (offset,value) => view.setUint16(offset,value,true);
  const u32 = (offset,value) => view.setUint32(offset,value,true);
  let local = 0;
  let central = directoryOffset;
  for (const { name,bytes,crc } of entries) {
    // ZIP local header and central directory record. Files are stored with a fixed DOS date of 1980-01-01.
    u32(local,0x04034b50);
    u16(local + 4,20);
    u16(local + 6,0x0800);
    u16(local + 12,0x0021);
    u32(local + 14,crc);
    u32(local + 18,bytes.length);
    u32(local + 22,bytes.length);
    u16(local + 26,name.length);
    output.set(name,local + 30);
    output.set(bytes,local + 30 + name.length);

    u32(central,0x02014b50);
    u16(central + 4,20);
    u16(central + 6,20);
    u16(central + 8,0x0800);
    u16(central + 14,0x0021);
    u32(central + 16,crc);
    u32(central + 20,bytes.length);
    u32(central + 24,bytes.length);
    u16(central + 28,name.length);
    u32(central + 42,local);
    output.set(name,central + 46);

    local += 30 + name.length + bytes.length;
    central += 46 + name.length;
  }
  u32(central,0x06054b50);
  u16(central + 8,entries.length);
  u16(central + 10,entries.length);
  u32(central + 12,directorySize);
  u32(central + 16,directoryOffset);
  return output;
}

export async function prepareSite(content, rows = [], { releaseId } = {}) {
  const assets = await selectedAssets(content,rows);
  return { html:releaseHtml(content,assets,releaseId),assets };
}

export async function buildPackage(content, rows = [], options = {}) {
  const { html,assets } = await prepareSite(content,rows,options);
  const guide = ownerGuide(content,options);
  const entry = (path,bytes) => ({ path,bytes,crc:crc32(bytes) });
  const siteFiles = [entry('index.html',utf8.encode(html)),...assets.map(({ path,bytes }) => entry(path,bytes))];
  const deliveryFiles = [
    entry('WEBSITE-GUIDE.txt',utf8.encode(guide)),
    ...siteFiles.map(file => ({ ...file,path:'website/' + file.path }))
  ];
  return {
    zip:zipFiles(deliveryFiles),
    siteZip:zipFiles(siteFiles),
    html,
    guide,
    files:siteFiles.map(file => file.path)
  };
}
