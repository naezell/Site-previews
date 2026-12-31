import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { buildPackage, prepareSite } from '../src/package.mjs';

const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDCoAAAAASUVORK5CYII=','base64'));
const copy = {
  name:'Elm & Oak', headline:'Tree care in Austin', location:'Austin, Texas',
  intro:'Pruning and tree removal with an experienced local crew.', services:'Pruning\nTree removal',
  phone:'512-555-0123', email:'hello@elmoak.example', hours:'Monday–Friday', style:'studio',
  image:'https://demo.example/stock-photo.jpg', imageAlt:'Demo image', instructions:'Private intake notes'
};
const rows = [
  { number:1,kind:'logo',mime:'image/png',bytes:Array.from(png) },
  { number:2,kind:'photos',mime:'image/png',bytes:png },
  { number:3,kind:'photos',mime:'image/png',bytes:png.buffer },
  { number:4,kind:'photos',mime:'image/png',bytes:png }
];

function unzip(bytes) {
  const zip = Buffer.from(bytes);
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end),0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let central = zip.readUInt32LE(end + 16);
  assert.equal(central + zip.readUInt32LE(end + 12),end);
  const files = new Map();
  for (let index = 0; index < count; index++) {
    assert.equal(zip.readUInt32LE(central),0x02014b50);
    const nameLength = zip.readUInt16LE(central + 28);
    const name = zip.toString('utf8',central + 46,central + 46 + nameLength);
    const local = zip.readUInt32LE(central + 42);
    assert.equal(zip.readUInt32LE(local),0x04034b50);
    assert.equal(zip.readUInt16LE(local + 8),0);
    assert.equal(zip.readUInt16LE(local + 26),nameLength);
    assert.equal(zip.toString('utf8',local + 30,local + 30 + nameLength),name);
    const size = zip.readUInt32LE(central + 24);
    assert.equal(zip.readUInt32LE(local + 22),size);
    const dataStart = local + 30 + nameLength;
    const contents = zip.subarray(dataStart,dataStart + size);
    assert.equal(zip.readUInt32LE(central + 16),crc32(contents));
    assert.equal(zip.readUInt32LE(local + 14),crc32(contents));
    files.set(name,contents);
    central += 46 + nameLength;
  }
  assert.equal(central,end);
  return files;
}

test('client and host ZIPs contain the same finished site and only selected photos',async () => {
  const options = { releaseId:'approved-version-1',domain:'elmoak.example',liveUrl:'https://elmoak.example/' };
  const content = { ...copy,assets:[{ number:1 },{ number:2,alt:'Oak & elm canopy' },{ number:3,alt:'Tree trimming' }],heroAsset:2 };
  const result = await buildPackage(content,rows,options);
  const site = unzip(result.siteZip);
  const delivery = unzip(result.zip);
  assert.deepEqual(result.files,['index.html','assets/logo-1.png','assets/photo-2.png','assets/photo-3.png']);
  assert.deepEqual([...site.keys()],result.files);
  assert.deepEqual([...delivery.keys()],['WEBSITE-GUIDE.txt',...result.files.map(path => 'website/' + path)]);
  for (const [path,contents] of site) {
    assert.deepEqual(delivery.get('website/' + path),contents);
    if (path.startsWith('assets/')) assert.deepEqual(new Uint8Array(contents),png);
  }
  assert.equal(site.get('index.html').toString(),result.html);
  assert.equal(delivery.get('WEBSITE-GUIDE.txt').toString(),result.guide);
  assert.match(result.html,/<meta name="7d-release" content="approved-version-1">/);
  assert.match(result.html,/<a class="brand" href="#top"><img src="assets\/logo-1.png" alt=""/);
  assert.match(result.html,/<div class="hero-inner with-image">.*src="assets\/photo-2.png" alt="Oak &amp; elm canopy"/);
  assert.match(result.html,/<div class="photo-gallery"><img src="assets\/photo-3.png" alt="Tree trimming"/);
  assert.match(result.html,/href="tel:5125550123"/);
  assert.match(result.html,/href="mailto:hello@elmoak.example"/);
  assert.doesNotMatch(result.html,/noindex|Design Now|\/admin\/|\/design\/|\/showcase\/|demo\.example|Private intake notes|photo-4\.png|<script/i);
  assert.match(result.guide,/Website guide for Elm & Oak/);
  assert.match(result.guide,/https:\/\/elmoak\.example\//);
  assert.match(result.guide,/https:\/\/app\.netlify\.com\/drop/);
  assert.match(result.guide,/website\/index\.html/);
  assert.doesNotMatch(result.guide,/Private intake notes/);
  assert.deepEqual((await buildPackage(content,rows,options)).zip,result.zip);
  const preview = await prepareSite(content,rows,options);
  assert.equal(preview.html,result.html);
  assert.deepEqual(preview.assets.map(asset => [asset.path,asset.mime]),[
    ['assets/logo-1.png','image/png'],['assets/photo-2.png','image/png'],['assets/photo-3.png','image/png']
  ]);
});

test('older drafts open without assets and unselected uploads stay private',async () => {
  const { html,files,guide } = await buildPackage(copy,rows);
  assert.deepEqual(files,['index.html']);
  assert.doesNotMatch(html,/<img\b|stock-photo\.jpg|Design Now|noindex/);
  assert.doesNotMatch(guide,/undefined|Live website/);
});

test('malformed, missing or inaccessible selections block packaging',async () => {
  await assert.rejects(buildPackage({ ...copy,assets:[{ number:2 }] },rows),/Describe each selected photo/);
  await assert.rejects(buildPackage({ ...copy,assets:[{ number:1 },{ number:1 }] },rows),/Check the image selections/);
  await assert.rejects(buildPackage({ ...copy,assets:[{ number:1 }] },[]),/selected image is missing/);
  await assert.rejects(buildPackage({ ...copy,assets:[{ number:1 }],heroAsset:1 },rows),/selected photo for the main image/);
  await assert.rejects(buildPackage({ ...copy,assets:[{ number:1 }] },[{ ...rows[0],bytes:[] }]),/no file data/);
  await assert.rejects(buildPackage({ ...copy,assets:[{ number:1 }] },[{ ...rows[0],bytes:[1,2,3] }]),/Upload a PNG, JPEG, or WebP image/);
});
