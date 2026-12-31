import { email } from './call-tools.mjs';
import { escape, external, Problem } from './model.mjs';

const signatureWindow = 300;
const webhookLimit = 64 * 1024;
const encoder = new TextEncoder();

class DeliveryMailError extends Error {
  constructor(message, code, status, retryable = false) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function invalidMessage() {
  return new DeliveryMailError('The delivery email has invalid fields.', 'invalid_delivery_email', 400);
}

function requiredLink(value) {
  const url = external(value);
  if (!url) throw invalidMessage();
  return url;
}

function nameLine(value) {
  return typeof value === 'string' ? value.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim() : '';
}

export function renderDeliveryEmail({ kind, businessName, recipientName, portalUrl, previewUrl, downloadUrl, launchUrl, isGift }) {
  const business = nameLine(businessName);
  if (!business) throw invalidMessage();
  const portal = requiredLink(portalUrl);
  const greeting = 'Hi ' + (nameLine(recipientName) || business + ' team') + ',';
  let subject;
  let message;
  let primary;
  const links = [];

  switch (kind) {
    case 'gift_setup':
      subject = 'Your website gift for ' + business;
      message = 'Your website setup is a $0 gift with no obligation. Open your private portal to review the next steps for ' + business + '.';
      primary = ['Open your private portal', portal];
      break;
    case 'pledged_setup':
      subject = 'Your website for ' + business;
      message = 'We have your request. Your voluntary payment has not been confirmed. You can still complete setup and receive the website files.';
      primary = ['Open your private portal', portal];
      break;
    case 'paid_setup':
      subject = 'Website setup for ' + business;
      message = 'We’ve confirmed your website setup payment for ' + business + '. Open your private portal to review the next steps.';
      primary = ['Open your private portal', portal];
      break;
    case 'download':
      subject = 'Your website files for ' + business;
      message = 'The website files for ' + business + ' are ready. You can download a copy and find your delivery details in your private portal.';
      primary = downloadUrl ? ['Download your website files', requiredLink(downloadUrl)] : ['Open your private portal', portal];
      if (downloadUrl) links.push(['Open your private portal', portal]);
      break;
    case 'reminder':
      subject = 'Website follow-up for ' + business;
      message = 'Here’s your private portal for the ' + business + ' website. Open it when you’re ready to review your next steps.';
      primary = ['Open your private portal', portal];
      break;
    case 'launch_confirmation':
      subject = 'Your website is live for ' + business;
      message = 'The website for ' + business + ' is live. Your private portal has the delivery details.';
      primary = ['Visit your live website', requiredLink(launchUrl)];
      links.push(['Open your private portal', portal]);
      break;
    default:
      throw invalidMessage();
  }

  if (previewUrl && (kind === 'gift_setup' || kind === 'paid_setup')) {
    links.push(['Review your website preview', requiredLink(previewUrl)]);
  }
  let giftNote = '';
  if (kind === 'gift_setup') {
    giftNote = 'Optional upgrades are available in your private portal.';
  } else if (isGift === true && kind !== 'paid_setup') {
    giftNote = 'Your gift remains $0 with no obligation. Optional upgrades are available in your private portal.';
  }
  if (giftNote) links.push(['Explore optional upgrades', portal]);

  const paragraphs = [greeting, message, giftNote].filter(Boolean);
  const primaryStyle = 'display:inline-block;padding:12px 18px;border-radius:6px;background:#18382f;color:#ffffff;text-decoration:none';
  const html = '<div style="font:16px/1.5 Arial,sans-serif;color:#202824;max-width:580px;margin:0 auto">' +
    paragraphs.map(paragraph => '<p>' + escape(paragraph) + '</p>').join('') +
    '<p><a style="' + primaryStyle + '" href="' + escape(primary[1]) + '">' + escape(primary[0]) + '</a></p>' +
    links.map(([label, url]) => '<p><a href="' + escape(url) + '">' + escape(label) + '</a></p>').join('') +
    '<p>7D Business Solutions</p></div>';
  const text = [...paragraphs, [primary, ...links].map(([label, url]) => label + ': ' + url).join('\n'),
    '7D Business Solutions'].join('\n\n');
  return { subject, html, text };
}

export async function sendDeliveryEmail(env, message, fetchImpl = fetch) {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.DELIVERY_EMAIL_FROM?.trim();
  const replyTo = env.DELIVERY_EMAIL_REPLY_TO?.trim();
  const sender = from?.match(/^[^<>]+ <([^<>]+)>$/)?.[1] ?? from;
  if (!apiKey || /\s/.test(apiKey) || !sender || !email(sender) || /[\r\n]/.test(from) ||
      (replyTo && !email(replyTo))) {
    throw new DeliveryMailError('The email provider is not configured.', 'email_configuration', 503);
  }
  const to = typeof message.to === 'string' && email(message.to);
  const key = message.idempotencyKey;
  if (!to || typeof key !== 'string' || !/^[!-~]{1,256}$/.test(key)) throw invalidMessage();

  const body = { from, to: [to], ...renderDeliveryEmail(message) };
  if (replyTo) body.reply_to = replyTo;

  let response;
  try {
    response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': key
      },
      body: JSON.stringify(body)
    });
  } catch {
    throw new DeliveryMailError('The email provider could not be reached.', 'email_network_error', 502, true);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const concurrent = response.status === 409 && data?.name === 'concurrent_idempotent_requests';
    const code = concurrent ? 'concurrent_idempotent_requests' : 'email_provider_error';
    const retryable = concurrent || response.status === 408 || response.status === 429 || response.status >= 500;
    throw new DeliveryMailError('The email provider rejected the request.', code, response.status, retryable);
  }
  if (!validId(data?.id)) {
    throw new DeliveryMailError('The email provider returned no message ID.', 'email_provider_response', 502, true);
  }
  return { providerMessageId: data.id };
}

function invalidWebhook() {
  return new Problem(400, 'The email webhook could not be verified.');
}

function validId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function decodeBase64(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function readWebhook(request, prefix) {
  if (Number(request.headers.get('Content-Length')) > webhookLimit) {
    throw new Problem(413, 'The email webhook is too large.');
  }
  const chunks = [];
  let length = 0;
  const reader = request.body?.getReader();
  if (!reader) throw invalidWebhook();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > webhookLimit) {
      await reader.cancel();
      throw new Problem(413, 'The email webhook is too large.');
    }
    chunks.push(value);
  }
  const signed = new Uint8Array(prefix.length + length);
  signed.set(prefix);
  let offset = prefix.length;
  for (const chunk of chunks) {
    signed.set(chunk, offset);
    offset += chunk.length;
  }
  return signed;
}

export async function verifyDeliveryWebhook(request, env, now = Date.now()) {
  const secret = env.RESEND_WEBHOOK_SECRET?.trim();
  let key;
  try {
    if (!secret?.startsWith('whsec_') || secret.length <= 6) throw Error();
    key = await crypto.subtle.importKey('raw', decodeBase64(secret.slice(6)),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  } catch {
    throw new Problem(503, 'The email webhook is not configured.');
  }

  const eventId = request.headers.get('svix-id');
  const timestamp = request.headers.get('svix-timestamp');
  const signature = request.headers.get('svix-signature');
  if (!validId(eventId) || !/^\d{1,13}$/.test(timestamp) || !signature || signature.length > 4096 ||
      Math.abs(Math.floor(now / 1000) - Number(timestamp)) > signatureWindow) {
    throw invalidWebhook();
  }

  const prefix = encoder.encode(eventId + '.' + timestamp + '.');
  const signed = await readWebhook(request, prefix);
  let verified = false;
  for (const entry of signature.split(/\s+/)) {
    const match = /^v1,([A-Za-z0-9+/]{43}=?)$/.exec(entry);
    if (match && await crypto.subtle.verify('HMAC', key, decodeBase64(match[1]), signed)) {
      verified = true;
      break;
    }
  }
  if (!verified) throw invalidWebhook();

  let event;
  try {
    event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(signed.subarray(prefix.length)));
  } catch {
    throw invalidWebhook();
  }
  const type = event?.type;
  const providerMessageId = validId(event?.data?.email_id) ? event.data.email_id : null;
  if (typeof type !== 'string' || !/^[a-z]+(?:\.[a-z][a-z0-9_]*)+$/.test(type) ||
      ((type === 'email.bounced' || type === 'email.failed') && !providerMessageId)) {
    throw invalidWebhook();
  }
  return { eventId, type, providerMessageId };
}
