import assert from 'node:assert/strict';
import test from 'node:test';

import {
  attachNetlifyDomain, createNetlifySite, deployNetlifyZip, exchangeNetlifyCode, getNetlifyDeploy, getNetlifySite,
  listNetlifyTeams, netlifyAuthUrl, netlifyDomainInstructions, normalizeDomain, verifyNetlifySite
} from '../src/hosting.mjs';

const api = 'https://api.netlify.com/api/v1';
const redirectUri = 'https://factory.example.com/hosting/callback';
const siteId = 'site-123';
const deployId = 'deploy-123';
const siteName = 'client-site';
const siteUrl = `https://${siteName}.netlify.app`;
const permalink = `https://${deployId}--${siteName}.netlify.app`;
const custom = 'client.example.com';
const site = { id: siteId, name: siteName, account_slug: 'client-team', published_deploy: { id: deployId } };
const accessToken = 'mock-client-token';
const marker = 'fb8c48e4-e9ff-427c-871e-c60e89974210';

function htmlResponse(body, markerValue = marker) {
  return new Response(`<html><head><meta name="factory-deploy" content="${markerValue}"></head><body>${body}</body></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

test('uses server-side OAuth authorization code exchange with the exact redirect URI', async () => {
  const clientId = 'public-app';
  const clientSecret = 'private-app-secret';
  const state = 'state+with=/reserved';
  const url = new URL(netlifyAuthUrl({ clientId, redirectUri, state }));
  assert.equal(url.origin + url.pathname, 'https://app.netlify.com/authorize');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state
  });

  const result = await exchangeNetlifyCode({ clientId, clientSecret, redirectUri, code: 'abc+def', fetchImpl: async (url, request) => {
    assert.equal(url, 'https://api.netlify.com/oauth/token');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.deepEqual(Object.fromEntries(request.body), {
      grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code: 'abc+def'
    });
    return Response.json({ access_token: accessToken, token_type: 'bearer', expires_in: 3600, private: 'ignore' });
  } });
  assert.deepEqual(result, { accessToken, tokenType: 'Bearer', expiresIn: 3600 });
});

test('lists client teams and creates a site directly in the selected team', async () => {
  const calls = [];
  const fetchImpl = async (url, request) => {
    calls.push(url);
    assert.equal(request.headers.Authorization, `Bearer ${accessToken}`);
    if (request.method === 'GET') {
      return Response.json([{ id: 'team-1', slug: 'client-team', name: 'Client Team', billing_email: 'private@example.com' }]);
    }
    assert.equal(request.method, 'POST');
    assert.deepEqual(JSON.parse(request.body), { name: siteName });
    return Response.json(site, { status: 201 });
  };

  assert.deepEqual(await listNetlifyTeams({ accessToken, fetchImpl }), [
    { id: 'team-1', slug: 'client-team', name: 'Client Team', role: null }
  ]);
  const created = await createNetlifySite({ accountSlug: 'client-team', name: siteName, accessToken, fetchImpl });
  assert.equal(created.id, siteId);
  assert.equal(created.accountSlug, 'client-team');
  assert.equal(created.url, siteUrl);
  assert.equal(created.adminUrl, `https://app.netlify.com/projects/${siteName}`);
  assert.deepEqual(calls, [`${api}/accounts`, `${api}/client-team/sites`]);
  await assert.rejects(createNetlifySite({ accountSlug: '../sites', name: siteName, accessToken, fetchImpl }), /slug is invalid/);
  assert.equal(calls.length, 2);
});

test('uploads raw ZIP bytes and looks up the site-scoped deploy status', async () => {
  const zip = new Uint8Array([80, 75, 3, 4]);
  let requests = 0;
  const fetchImpl = async (url, request) => {
    requests++;
    if (request.method === 'POST') {
      assert.equal(url, `${api}/sites/${siteId}/deploys`);
      assert.equal(request.headers['Content-Type'], 'application/zip');
      assert.deepEqual(request.body, zip);
      return Response.json({ id: deployId, state: 'processing' }, { status: 201 });
    }
    assert.equal(url, `${api}/sites/${siteId}/deploys/${deployId}`);
    return Response.json({ id: deployId, state: 'ready', deploy_ssl_url: permalink });
  };
  assert.deepEqual(await deployNetlifyZip({ siteId, accessToken, zip, fetchImpl }), {
    id: deployId, state: 'processing', url: null, error: null
  });
  assert.deepEqual(await getNetlifyDeploy({ siteId, deployId, accessToken, fetchImpl }), {
    id: deployId, state: 'ready', url: permalink, error: null
  });
  await assert.rejects(deployNetlifyZip({ siteId, accessToken, zip: 'bad', fetchImpl }), /ZIP file is required/);
  assert.equal(requests, 2);
});

test('attaches existing or client-purchased domains and gives DNS instructions', async () => {
  const fetchImpl = async (url, request) => {
    assert.equal(url, `${api}/sites/${siteId}`);
    if (request.method === 'PATCH') {
      assert.deepEqual(JSON.parse(request.body), { custom_domain: custom, force_ssl: true });
    }
    return Response.json({ ...site, custom_domain: custom, managed_dns: request.method === 'GET' });
  };
  const attached = await attachNetlifyDomain({ siteId, domain: `${custom.toUpperCase()}.`, accessToken, fetchImpl });
  assert.equal(attached.customDomain, custom);
  assert.equal((await getNetlifySite({ siteId, accessToken, fetchImpl })).managedDns, true);
  assert.equal(normalizeDomain('bücher.com'), 'xn--bcher-kva.com');
  for (const bad of ['https://example.com', 'localhost', '127.0.0.1', 'x.internal', 'example.com@x.com', 'client.netlify.app']) {
    assert.throws(() => normalizeDomain(bad), TypeError);
  }
  const existing = netlifyDomainInstructions({ domain: 'Coastal.co.uk', siteName });
  assert.deepEqual(existing.records, [
    { type: 'ALIAS', host: 'coastal.co.uk', value: 'apex-loadbalancer.netlify.com' },
    { type: 'A', host: 'coastal.co.uk', value: '75.2.60.5', fallback: true },
    { type: 'CNAME', host: 'www.coastal.co.uk', value: `${siteName}.netlify.app` }
  ]);
  assert.deepEqual(netlifyDomainInstructions({ domain: custom, siteName }).records, [
    { type: 'CNAME', host: custom, value: `${siteName}.netlify.app` }
  ]);
  const newDomain = netlifyDomainInstructions({ domain: 'example.com', siteName, mode: 'new', managedDns: true });
  assert.equal(newDomain.mode, 'new');
  assert.match(newDomain.steps[0], /client registers the domain/);
  assert.match(newDomain.steps.join(' '), /nameservers/);
});

test('excludes API error payloads from errors and returns the relevant status', async () => {
  const fetchImpl = async () => Response.json({ message: 'secret supplied by upstream' }, { status: 403 });
  await assert.rejects(listNetlifyTeams({ accessToken, fetchImpl }), error => {
    assert.equal(error.status, 403);
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
});

test('verifies the page marker, local images, same-site links, and anchors', async () => {
  const calls = [];
  const fetchImpl = async (url, request) => {
    calls.push(url);
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers, undefined);
    if (url === `${siteUrl}/`) {
      return htmlResponse('<main id="contact"><img src="/hero.webp"><img src="https://images.example.com/hero.jpg"><a href="#contact">Contact</a><a href="/services">Services</a><a href="mailto:owner@example.com">Email</a><a href="https://other.example.com/">External</a></main>');
    }
    if (url === `${siteUrl}/hero.webp`) return new Response('image data', { headers: { 'Content-Type': 'image/webp' } });
    if (url === `${siteUrl}/services`) return htmlResponse('services');
    assert.fail(`Unexpected fetch ${url}`);
  };
  const result = await verifyNetlifySite({ siteName, expectedText: marker, fetchImpl });
  assert.equal(result.ok, true);
  assert.deepEqual(result.checks.map(check => check.name), ['Netlify HTTPS', 'Page content', 'Images', 'Links']);
  assert.match(result.checks[2].detail, /external reference/);
  assert.deepEqual(calls, [`${siteUrl}/`, `${siteUrl}/hero.webp`, `${siteUrl}/services`]);
});

test('rejects bad content and local URLs that redirect beyond the exact Netlify host', async () => {
  const requests = [];
  const fetchImpl = async (url, request) => {
    requests.push(url);
    assert.equal(request.redirect, 'manual');
    if (url === `${siteUrl}/`) return htmlResponse('<img src="/redirected"><a href="#absent">Bad anchor</a>');
    if (url === `${siteUrl}/redirected`) return Response.redirect('https://anything-else.netlify.app/redirected');
    assert.fail(`Unexpected fetch ${url}`);
  };
  const unrelated = await verifyNetlifySite({ siteName, expectedText: 'wrong marker', fetchImpl });
  assert.equal(unrelated.ok, false);
  assert.equal(unrelated.checks.find(check => check.name === 'Page content').ok, false);
  assert.deepEqual(requests, [`${siteUrl}/`]);
  const broken = await verifyNetlifySite({ siteName, expectedText: marker, fetchImpl });
  assert.equal(broken.ok, false);
  assert.equal(broken.checks.find(check => check.name === 'Images').ok, false);
  assert.equal(broken.checks.find(check => check.name === 'Links').ok, false);
  assert.deepEqual(requests, [`${siteUrl}/`, `${siteUrl}/`, `${siteUrl}/redirected`]);
});

test('checks custom DNS and TLS without fetching the custom host or its redirect', async () => {
  const calls = [];
  const fetchImpl = async (url, request) => {
    calls.push(url);
    const target = new URL(url);
    if (url === `${api}/sites/${siteId}`) return Response.json({ ...site, custom_domain: custom });
    if (url === `${api}/sites/${siteId}/ssl`) {
      assert.equal(request.headers.Authorization, `Bearer ${accessToken}`);
      return Response.json({ state: 'issued', domains: ['*.example.com'], expires_at: '2099-12-20T00:00:00Z' });
    }
    if (url === `${siteUrl}/`) return Response.redirect(`https://${custom}/`);
    if (url === `${permalink}/`) return htmlResponse('<main>Client website</main>');
    if (target.origin === 'https://cloudflare-dns.com') {
      assert.equal(target.searchParams.get('name'), custom);
      assert.equal(request.headers.Authorization, undefined);
      if (target.searchParams.get('type') === 'CNAME') {
        return Response.json({ Status: 0, Answer: [{ name: `${custom}.`, type: 5, data: `${siteName}.netlify.app.` }] });
      }
      return Response.json({ Status: 0 });
    }
    assert.fail(`Unexpected fetch ${url}`);
  };
  const result = await verifyNetlifySite({ siteName, domain: custom, expectedText: marker, siteId, deployId, accessToken, fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.url, `https://${custom}/`);
  assert.equal(result.checks.find(check => check.name === 'Custom domain HTTPS').ok, true);
  assert.ok(calls.includes(`${permalink}/`));
  assert.equal(calls.some(url => new URL(url).hostname === custom), false);
});
