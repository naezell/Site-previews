const api = 'https://api.netlify.com/api/v1';
const apexIp = '75.2.60.5';
const apexTarget = 'apex-loadbalancer.netlify.com';
const dnsEndpoint = 'https://cloudflare-dns.com/dns-query';
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const identifier = /^[a-z0-9][a-z0-9_-]{0,127}$/i;
const maxHtmlBytes = 512 * 1024;
const maxAssetChecks = 12;

export class NetlifyError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'NetlifyError';
    this.status = status;
  }
}

function required(value, description) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${description} is required.`);
  return value;
}

function segment(value, description) {
  if (!identifier.test(required(value, description))) throw new TypeError(`${description} is invalid.`);
  return value;
}

function siteHost(name) {
  if (!label.test(required(name, 'Netlify site name'))) {
    throw new TypeError('Enter a Netlify site name using lowercase letters, numbers, and hyphens.');
  }
  return `${name}.netlify.app`;
}

function exactRedirectUri(value) {
  const uri = required(value, 'Netlify OAuth redirect URI');
  const url = new URL(uri);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.hash) {
    throw new TypeError('Netlify OAuth requires an HTTPS redirect URI.');
  }
  return uri;
}

export function netlifyAuthUrl({ clientId, redirectUri, state }) {
  const url = new URL('https://app.netlify.com/authorize');
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: required(clientId, 'Netlify OAuth client ID'),
    redirect_uri: exactRedirectUri(redirectUri),
    state: required(state, 'Netlify OAuth state')
  });
  return url.href;
}

async function netlifyJson(url, init, fetchImpl, operation) {
  let response;
  try {
    response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new NetlifyError(`Netlify could not be reached while ${operation}.`);
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    const guidance = {
      401: 'Reconnect the client’s Netlify account.',
      403: 'Confirm that the client’s Netlify login can manage this team or site.',
      409: 'Check for an existing project or domain with that name.',
      422: 'Review the name, domain, and project settings in Netlify.',
      429: 'Wait before retrying.'
    }[response.status];
    throw new NetlifyError(`Netlify returned HTTP ${response.status} while ${operation}.${guidance ? ` ${guidance}` : ''}`, response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new NetlifyError(`Netlify returned an unreadable response while ${operation}.`);
  }
}

export async function exchangeNetlifyCode({ clientId, clientSecret, redirectUri, code, fetchImpl = fetch }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: required(clientId, 'Netlify OAuth client ID'),
    client_secret: required(clientSecret, 'Netlify OAuth client secret'),
    redirect_uri: exactRedirectUri(redirectUri),
    code: required(code, 'Netlify authorization code')
  });
  const data = await netlifyJson('https://api.netlify.com/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body
  }, fetchImpl, 'connecting the client’s account');
  if (!data?.access_token || typeof data.access_token !== 'string' ||
      (data.token_type && String(data.token_type).toLowerCase() !== 'bearer')) {
    throw new NetlifyError('Netlify did not return a valid account access token.');
  }
  return {
    accessToken: data.access_token,
    tokenType: 'Bearer',
    expiresIn: Number(data.expires_in) > 0 ? Number(data.expires_in) : null
  };
}

function netlifyApi(path, { accessToken, fetchImpl = fetch }, operation, { method = 'GET', body, type } = {}) {
  const headers = { Authorization: `Bearer ${required(accessToken, 'Netlify access token')}`, Accept: 'application/json' };
  if (type) headers['Content-Type'] = type;
  return netlifyJson(`${api}${path}`, { method, headers, body }, fetchImpl, operation);
}

export async function listNetlifyTeams(options) {
  const teams = await netlifyApi('/accounts', options, 'listing the client’s teams');
  if (!Array.isArray(teams)) throw new NetlifyError('Netlify did not return a list of teams.');
  return teams.filter(team => identifier.test(team?.slug || '') && typeof team.id === 'string').map(team => ({
    id: team.id, slug: team.slug, name: team.name || team.slug, role: team.role || null
  }));
}

function sitePath(siteId) {
  return `/sites/${segment(siteId, 'Netlify site ID')}`;
}

function normalizeSite(data, fallbackAccountSlug = null) {
  if (!data?.id || typeof data.id !== 'string' || !label.test(data.name || '')) {
    throw new NetlifyError('Netlify did not return a valid site.');
  }
  return {
    id: data.id,
    name: data.name,
    accountSlug: data.account_slug || fallbackAccountSlug,
    url: `https://${siteHost(data.name)}`,
    adminUrl: `https://app.netlify.com/projects/${data.name}`,
    customDomain: data.custom_domain || null,
    domainAliases: Array.isArray(data.domain_aliases) ? data.domain_aliases : [],
    managedDns: data.managed_dns === true,
    publishedDeployId: data.published_deploy?.id || null
  };
}

export async function createNetlifySite({ accountSlug, name, ...options }) {
  const slug = segment(accountSlug, 'Netlify account slug');
  if (name) siteHost(name);
  const data = await netlifyApi(`/${slug}/sites`, options, 'creating the project in the selected team', {
    method: 'POST', body: JSON.stringify(name ? { name } : {}), type: 'application/json'
  });
  const site = normalizeSite(data, slug);
  if (site.accountSlug !== slug) throw new NetlifyError('The new Netlify project did not match the selected team.');
  return site;
}

export async function getNetlifySite({ siteId, ...options }) {
  return normalizeSite(await netlifyApi(sitePath(siteId), options, 'reading the project'));
}

function normalizeDeploy(data) {
  if (!data?.id || typeof data.id !== 'string' || typeof data.state !== 'string') {
    throw new NetlifyError('Netlify did not return a valid deploy.');
  }
  const url = [data.deploy_ssl_url, data.ssl_url, data.url].find(value => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port &&
        parsed.hostname.endsWith('.netlify.app') && label.test(parsed.hostname.slice(0, -'.netlify.app'.length));
    } catch {
      return false;
    }
  });
  return { id: data.id, state: data.state, url: url || null, error: typeof data.error_message === 'string' ? data.error_message : null };
}

export async function deployNetlifyZip({ siteId, zip, ...options }) {
  const bytes = zip instanceof Blob ? zip.size : zip?.byteLength;
  if (!(zip instanceof Blob || zip instanceof ArrayBuffer || ArrayBuffer.isView(zip)) || !bytes) {
    throw new TypeError('A ZIP file is required to deploy the site.');
  }
  return normalizeDeploy(await netlifyApi(`${sitePath(siteId)}/deploys`, options, 'uploading the production ZIP', {
    method: 'POST', body: zip, type: 'application/zip'
  }));
}

export async function getNetlifyDeploy({ siteId, deployId, ...options }) {
  const id = segment(deployId, 'Netlify deploy ID');
  return normalizeDeploy(await netlifyApi(`${sitePath(siteId)}/deploys/${id}`, options, 'checking deploy status'));
}

export function normalizeDomain(value) {
  const raw = required(value, 'Custom domain').trim();
  if (/[\s/\\@:#?%\[\]]/.test(raw)) throw new TypeError('Enter a domain name without a URL scheme, port, or path.');
  const hostname = new URL(`https://${raw}`).hostname.replace(/\.$/, '');
  const labels = hostname.split('.');
  const tld = labels.at(-1);
  const reserved = ['local', 'localhost', 'internal', 'test', 'invalid', 'example', 'onion', 'arpa'];
  if (hostname.length > 253 || labels.length < 2 || labels.some(part => !label.test(part)) ||
      !/^[a-z]/.test(tld) || reserved.includes(tld) || /(?:^|\.)netlify\.(?:app|com)$/.test(hostname)) {
    throw new TypeError('Enter a publicly registered custom domain, such as example.com.');
  }
  return hostname;
}

export async function attachNetlifyDomain({ siteId, domain, ...options }) {
  const customDomain = normalizeDomain(domain);
  const data = await netlifyApi(sitePath(siteId), options, 'connecting the custom domain', {
    method: 'PATCH', body: JSON.stringify({ custom_domain: customDomain, force_ssl: true }), type: 'application/json'
  });
  const site = normalizeSite(data);
  if (site.customDomain !== customDomain) throw new NetlifyError('Netlify did not confirm the requested custom domain.');
  return site;
}

function apexFor(host) {
  const parts = host.split('.');
  // Recognize common country-code registration patterns. Netlify’s DNS panel provides the account-specific records.
  const secondLevel = new Set(['ac', 'co', 'com', 'edu', 'gov', 'net', 'org']);
  const suffixLabels = parts.at(-1).length === 2 && secondLevel.has(parts.at(-2)) ? 2 : 1;
  return parts.slice(-(suffixLabels + 1)).join('.');
}

export function netlifyDomainInstructions({ domain, siteName, mode = 'existing', managedDns = false }) {
  const host = normalizeDomain(domain);
  const target = siteHost(siteName);
  const apex = apexFor(host);
  const apexOrWww = apex === host || `www.${apex}` === host;
  const records = apexOrWww ? [
    { type: 'ALIAS', host: apex, value: apexTarget },
    { type: 'A', host: apex, value: apexIp, fallback: true },
    { type: 'CNAME', host: `www.${apex}`, value: target }
  ] : [{ type: 'CNAME', host, value: target }];
  const steps = [];
  if (mode === 'new') steps.push('The client registers the domain in their own Netlify team or with a registrar they control.');
  steps.push('Open the project’s Domain management page and check Pending DNS verification for the DNS values for this project.');
  if (managedDns) {
    steps.push('Use Netlify DNS and confirm the registrar delegates the domain to the nameservers listed in the client’s Netlify dashboard.');
  } else {
    steps.push('At the client’s DNS provider, apply the records shown by Netlify. Use the Netlify values for High-Performance Edge projects.');
    if (apexOrWww) steps.push('Use an ALIAS, ANAME, or flattened CNAME for the root domain. Use the A record if your provider offers none of those options.');
    steps.push('Keep the domain’s existing email records and allow time for the web DNS records to propagate.');
  }
  steps.push('Netlify requests a TLS certificate automatically after DNS is correct. Check HTTPS in Domain management after provisioning.');
  return { domain: host, mode, records: managedDns ? [] : records, steps };
}

async function publicDns(name, type, fetchImpl, signal) {
  const query = `${dnsEndpoint}?${new URLSearchParams({ name, type })}`;
  const response = await fetchImpl(query, {
    headers: { Accept: 'application/dns-json' }, redirect: 'error', signal
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('The public DNS resolver is unavailable.');
  }
  const data = await response.json();
  return data.Status === 0 && Array.isArray(data.Answer) ? data.Answer : [];
}

function dnsName(value) {
  return String(value || '').toLowerCase().replace(/\.$/, '');
}

async function checkCustomDns(domain, host, managedDns, fetchImpl, signal) {
  const record = (entry, type, value) => entry.type === type && dnsName(entry.name) === domain &&
    dnsName(entry.data) === value;
  const [aliases, addresses] = await Promise.all([
    publicDns(domain, 'CNAME', fetchImpl, signal), publicDns(domain, 'A', fetchImpl, signal)
  ]);
  if (aliases.some(item => record(item, 5, host) || record(item, 5, apexTarget)) ||
      addresses.some(item => record(item, 1, apexIp))) return true;
  if (!managedDns) return false;
  const netlifyAddresses = new Set((await publicDns(host, 'A', fetchImpl, signal))
    .filter(item => item.type === 1).map(item => item.data));
  return addresses.some(item => item.type === 1 && dnsName(item.name) === domain && netlifyAddresses.has(item.data));
}

function coversDomain(pattern, domain) {
  const name = dnsName(pattern);
  return name === domain || (name.startsWith('*.') && name.slice(2) === domain.split('.').slice(1).join('.'));
}

async function checkCustomDomain({ site, domain, host, accessToken, fetchImpl, signal }) {
  const association = site?.customDomain === domain || site?.domainAliases.includes(domain);
  if (!association || !accessToken) {
    return [
      { name: 'Custom domain DNS', ok: false, detail: 'Netlify has yet to confirm this domain on the selected project.' },
      { name: 'Custom domain HTTPS', ok: false, detail: 'Check the custom domain in the client’s Netlify project.' }
    ];
  }
  const checks = await Promise.allSettled([
    checkCustomDns(domain, host, site.managedDns, fetchImpl, signal),
    netlifyApi(`${sitePath(site.id)}/ssl`, { accessToken, fetchImpl }, 'checking the custom-domain certificate')
  ]);
  const [dns, certificate] = checks;
  const dnsOk = dns.status === 'fulfilled' && dns.value;
  const tls = certificate.status === 'fulfilled' ? certificate.value : null;
  const tlsOk = tls?.state === 'issued' && Date.parse(tls.expires_at) > Date.now() &&
    Array.isArray(tls.domains) && tls.domains.some(name => coversDomain(name, domain));
  return [
    { name: 'Custom domain DNS', ok: dnsOk, detail: dnsOk ? 'Public DNS points to Netlify.' : 'Public DNS has yet to show the expected Netlify records. Check Pending DNS verification in Netlify.' },
    { name: 'Custom domain HTTPS', ok: Boolean(tlsOk), detail: tlsOk ? 'Netlify reports an issued, unexpired certificate covering this domain.' : 'Netlify has yet to report an active certificate for this domain.' }
  ];
}

async function readHtml(response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let length = 0;
  let html = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return html + decoder.decode();
      length += value.byteLength;
      if (length > maxHtmlBytes) throw new Error('The page exceeds the verification size limit.');
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function htmlValue(value) {
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (matched, entity) => {
    if (entity[0] !== '#') return entities[entity.toLowerCase()];
    const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : matched;
  });
}

function inspectHtml(html) {
  const ids = new Set();
  const images = new Set();
  const links = new Set();
  let hasBody = false;
  const markup = html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const element of markup.matchAll(/<([a-z][\w:-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const tag = element[1].toLowerCase();
    const attrs = new Map();
    for (const [, key, double, single, bare] of element[2].matchAll(/\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const name = key.toLowerCase();
      if (!attrs.has(name)) attrs.set(name, htmlValue(double ?? single ?? bare ?? ''));
    }
    if (attrs.has('id')) ids.add(attrs.get('id'));
    if (tag === 'a' && attrs.has('name')) ids.add(attrs.get('name'));
    if (tag === 'body') hasBody = true;
    if (tag === 'a' && attrs.has('href')) links.add(attrs.get('href').trim());
    if (tag === 'img' && attrs.has('src')) images.add(attrs.get('src').trim());
    if ((tag === 'img' || tag === 'source') && attrs.has('srcset')) {
      for (const entry of attrs.get('srcset').split(',')) images.add(entry.trim().split(/\s+/)[0]);
    }
  }
  return { hasBody, ids, images, links };
}

function safelyParseUrl(value, base) {
  try { return new URL(value, base); } catch { return null; }
}

function sameNetlifyOrigin(url, origin) {
  return url?.origin === origin && !url.username && !url.password;
}

function getDeployHost(deployId, siteName) {
  const deployLabel = `${deployId}--${siteName}`;
  return label.test(deployId || '') && label.test(deployLabel) ? `${deployLabel}.netlify.app` : null;
}

async function manualPageRequest(url, fetchImpl, signal) {
  let current = url;
  for (let redirects = 0; redirects <= 2; redirects++) {
    const response = await fetchImpl(current.href, { method: 'GET', redirect: 'manual', signal });
    if (response.status < 300 || response.status >= 400) return { response, url: current };
    const next = safelyParseUrl(response.headers.get('Location') || '', current);
    await response.body?.cancel();
    if (!sameNetlifyOrigin(next, url.origin)) return { redirect: next, url: current };
    current = next;
  }
  return { url: current };
}

async function fetchInternalAsset(url, image, fetchImpl, signal) {
  try {
    const { response } = await manualPageRequest(url, fetchImpl, signal);
    if (!response) return false;
    await response.body?.cancel();
    return response.ok && (!image || /^image\//i.test(response.headers.get('Content-Type') || ''));
  } catch {
    return false;
  }
}

function pageReferences(references, { pageUrl, siteOrigin, domain, ids, image }) {
  const checks = new Map();
  let invalid = 0;
  let external = 0;
  for (const reference of references) {
    if (!image && /^(?:mailto|tel):\S+$/i.test(reference)) continue;
    if (!image && reference === '#') continue;
    const url = safelyParseUrl(reference, pageUrl);
    if (!reference || url?.protocol !== 'https:' || url.username || url.password || url.port) {
      invalid++;
      continue;
    }
    if (url.origin !== pageUrl.origin && url.origin !== siteOrigin && url.hostname !== domain) {
      external++;
      continue;
    }
    const destination = new URL(pageUrl.origin);
    destination.pathname = url.pathname;
    destination.search = url.search;
    if (!image && destination.pathname === pageUrl.pathname && destination.search === pageUrl.search) {
      try {
        if (url.hash && !ids.has(decodeURIComponent(url.hash.slice(1)))) invalid++;
      } catch {
        invalid++;
      }
      continue;
    }
    checks.set(destination.href, destination);
  }
  return { checks: [...checks.values()], invalid, external };
}

async function verifyReferences(markup, main, siteOrigin, domain, fetchImpl, signal) {
  const context = { pageUrl: main.url, siteOrigin, domain, ids: markup.ids };
  const pending = [];
  let remaining = maxAssetChecks;
  for (const [image, references, name] of [[true, markup.images, 'Images'], [false, markup.links, 'Links']]) {
    const { checks, invalid, external } = pageReferences(references, { ...context, image });
    const urls = checks.slice(0, remaining);
    remaining -= urls.length;
    const failures = invalid + checks.length - urls.length;
    pending.push({ image, name, urls, failures, external });
  }
  const results = [];
  for (const group of pending) {
    let failed = group.failures;
    for (let index = 0; index < group.urls.length; index += 4) {
      const batch = group.urls.slice(index, index + 4);
      const success = await Promise.all(batch.map(url => fetchInternalAsset(url, group.image, fetchImpl, signal)));
      failed += success.filter(ok => !ok).length;
    }
    const note = group.external ? ` ${group.external} external reference(s) require a browser check.` : '';
    let detail = `Checked page references and ${group.urls.length} same-site URL(s).`;
    if (failed) detail = `${failed} reference(s) could not be verified.`;
    results.push({ name: group.name, ok: !failed, detail: detail + note });
  }
  return results;
}

export async function verifyNetlifySite({ siteName, domain, expectedText, accessToken, siteId, deployId, fetchImpl = fetch }) {
  const host = siteHost(siteName);
  const siteUrl = new URL(`https://${host}/`);
  const custom = domain ? normalizeDomain(domain) : null;
  const resultUrl = custom ? `https://${custom}/` : siteUrl.href;
  const signal = AbortSignal.timeout(15_000);
  const checks = [];
  let site;
  if (custom && siteId && accessToken) {
    try { site = await getNetlifySite({ siteId, accessToken, fetchImpl }); } catch { /* Report the domain checks below. */ }
  }
  let main;
  let usedPermalink = false;
  try {
    main = await manualPageRequest(siteUrl, fetchImpl, signal);
    const trustedDomain = main.redirect?.protocol === 'https:' && !main.redirect.username && !main.redirect.password &&
      !main.redirect.port && (main.redirect.hostname === custom || site?.domainAliases.includes(main.redirect.hostname));
    const permalink = getDeployHost(deployId, siteName);
    if (trustedDomain && permalink && site?.name === siteName && site.publishedDeployId === deployId) {
      usedPermalink = true;
      main = await manualPageRequest(new URL(`https://${permalink}/`), fetchImpl, signal);
    }
  } catch {
    main = null;
  }
  const response = main?.response;
  checks.push({ name: 'Netlify HTTPS', ok: Boolean(response), detail: response
    ? `Netlify returned HTTP ${response.status} over HTTPS${usedPermalink ? ' on the published deploy permalink' : ''}.`
    : 'Netlify did not return an HTTPS response on a verified production URL.' });
  let markup;
  if (response?.ok && /^text\/html(?:;|$)/i.test(response.headers.get('Content-Type') || '')) {
    try {
      const html = await readHtml(response);
      if (!expectedText || html.includes(expectedText)) {
        const inspected = inspectHtml(html);
        if (inspected.hasBody) markup = inspected;
      }
    } catch { /* Report the failed content check below. */ }
  } else {
    await response?.body?.cancel().catch(() => {});
  }
  checks.push({ name: 'Page content', ok: Boolean(markup), detail: markup
    ? 'The published HTML loaded and matched the expected content.'
    : 'The expected published HTML could not be verified.' });
  if (markup) checks.push(...await verifyReferences(markup, main, siteUrl.origin, custom, fetchImpl, signal));
  if (custom) checks.push(...await checkCustomDomain({ site: site?.name === siteName ? site : null, domain: custom, host, accessToken, fetchImpl, signal }));
  return { ok: checks.every(check => check.ok), url: resultUrl, checks };
}
