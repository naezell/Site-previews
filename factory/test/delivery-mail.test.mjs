import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { renderDeliveryEmail, sendDeliveryEmail, verifyDeliveryWebhook } from '../src/delivery-mail.mjs';

const portalUrl = 'https://factory.example/delivery/secret?view=site&section=setup';
const previewUrl = 'https://preview.example/demo';
const downloadUrl = 'https://factory.example/delivery/secret/download';
const launchUrl = 'https://customer.example/';
const fields = { businessName: 'Smith & Sons', recipientName: 'Morgan', portalUrl, previewUrl, downloadUrl, launchUrl };
const env = {
  RESEND_API_KEY: 're_test',
  DELIVERY_EMAIL_FROM: '7D Business Solutions <delivery@example.com>',
  DELIVERY_EMAIL_REPLY_TO: 'help@example.com'
};
const sendFields = { ...fields, kind: 'gift_setup', to: 'owner@example.net', idempotencyKey: 'delivery/gift-42' };

test('delivery templates match each transaction and include its private portal', () => {
  const versions = [
    ['gift_setup', /website gift/i, /Open your private portal/, /\$0 gift with no obligation/, previewUrl],
    ['paid_setup', /website setup/i, /Open your private portal/, /confirmed your website setup payment/, previewUrl],
    ['download', /website files/i, /Download your website files/, /website files .* are ready/, downloadUrl],
    ['reminder', /website follow-up/i, /Open your private portal/, /when you’re ready/, portalUrl],
    ['launch_confirmation', /live/i, /Visit your live website/, /website .* is live/, launchUrl]
  ];
  for (const [kind, expectedSubject, expectedAction, expectedBody, expectedLink] of versions) {
    const { subject, html, text } = renderDeliveryEmail({ ...fields, kind });
    assert.match(subject, expectedSubject);
    assert.match(subject, /Smith & Sons/);
    assert.match(html, /Hi Morgan/);
    assert.match(html, /Smith &amp; Sons/);
    assert.match(html, expectedAction);
    assert.match(text, expectedAction);
    assert.match(text, expectedBody);
    assert.ok(text.includes(expectedLink));
    assert.ok(text.includes(portalUrl));
    assert.ok(html.includes(portalUrl.replace('&', '&amp;')));
  }
  const gift = renderDeliveryEmail({ ...fields, kind: 'gift_setup' });
  assert.match(gift.text, /Explore optional upgrades/);
  const giftDownload = renderDeliveryEmail({ ...fields, kind: 'download', isGift: true, downloadUrl: undefined });
  assert.match(giftDownload.text, /Open your private portal/);
  assert.match(giftDownload.text, /\$0 with no obligation/);
  const paid = renderDeliveryEmail({ ...fields, kind: 'paid_setup', isGift: true });
  assert.doesNotMatch(paid.text, /gift|upgrade|\$0/i);
});

test('delivery templates escape HTML, normalize the subject, and validate clickable links', () => {
  const malicious = renderDeliveryEmail({
    ...fields, kind: 'gift_setup', businessName: 'Smith\r\nBcc: test', recipientName: '<img src=x>'
  });
  assert.doesNotMatch(malicious.subject, /[\r\n]/);
  assert.match(malicious.html, /Hi &lt;img src=x&gt;/);
  assert.doesNotMatch(malicious.html, /<img/);
  assert.match(renderDeliveryEmail({ ...fields, kind: 'reminder', recipientName: '' }).text, /Hi Smith & Sons team/);
  for (const invalid of [
    { portalUrl: 'javascript:alert(1)' },
    { portalUrl: 'https://owner:password@factory.example/' },
    { kind: 'launch_confirmation', launchUrl: undefined },
    { kind: 'unknown' }
  ]) {
    assert.throws(() => renderDeliveryEmail({ ...fields, kind: 'gift_setup', ...invalid }), { code: 'invalid_delivery_email' });
  }
});

test('sending passes the provider both renderings and a stable idempotency key', async () => {
  const calls = [];
  const fetchImpl = async (url, request) => {
    calls.push({ url, ...request, body: JSON.parse(request.body) });
    return Response.json({ id: 'resend-42' });
  };
  assert.deepEqual(await sendDeliveryEmail(env, sendFields, fetchImpl), { providerMessageId: 'resend-42' });
  assert.deepEqual(await sendDeliveryEmail(env, sendFields, fetchImpl), { providerMessageId: 'resend-42' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].redirect, 'error');
  assert.equal(calls[0].headers.Authorization, 'Bearer re_test');
  assert.equal(calls[0].headers['Idempotency-Key'], sendFields.idempotencyKey);
  assert.deepEqual(calls[0].headers, calls[1].headers);
  assert.deepEqual(calls[0].body, calls[1].body);
  assert.deepEqual(calls[0].body, {
    from: env.DELIVERY_EMAIL_FROM, to: [sendFields.to], reply_to: env.DELIVERY_EMAIL_REPLY_TO,
    ...renderDeliveryEmail(sendFields)
  });
});

test('send failures distinguish network, temporary provider responses and permanent rejections', async () => {
  const provider = (status, name) => async () => Response.json({ name, message: portalUrl }, { status });
  for (const [status, name, retryable] of [
    [408, 'request_timeout', true],
    [409, 'concurrent_idempotent_requests', true],
    [409, 'invalid_idempotent_request', false],
    [429, 'rate_limit_exceeded', true],
    [503, 'application_error', true],
    [422, 'validation_error', false]
  ]) {
    await assert.rejects(sendDeliveryEmail(env, sendFields, provider(status, name)), error => {
      assert.equal(error.status, status);
      assert.equal(error.retryable, retryable);
      assert.ok(!error.message.includes(portalUrl));
      return true;
    });
  }
  await assert.rejects(sendDeliveryEmail(env, sendFields, async () => { throw Error(portalUrl); }),
    { code: 'email_network_error', retryable: true });
  await assert.rejects(sendDeliveryEmail(env, sendFields, provider(200, null)),
    { code: 'email_provider_response', retryable: true });
  const mustNotSend = () => assert.fail('The adapter should have rejected the send before contacting Resend.');
  await assert.rejects(sendDeliveryEmail({}, sendFields, mustNotSend), { code: 'email_configuration' });
  await assert.rejects(sendDeliveryEmail(env, { ...sendFields, to: 'owner@example.net,other@example.net' }, mustNotSend),
    { code: 'invalid_delivery_email' });
});

const now = 1_776_000_000_000;
const signingBytes = Buffer.from('fixture secret used only in node tests');
const webhookEnv = { RESEND_WEBHOOK_SECRET: 'whsec_' + signingBytes.toString('base64') };

function signedRequest(body, options = {}) {
  const eventId = options.eventId ?? 'msg_fixture42';
  const timestamp = options.timestamp ?? String(now / 1000);
  const signature = createHmac('sha256', signingBytes).update(eventId + '.' + timestamp + '.').update(body).digest('base64');
  return new Request('https://factory.example/webhooks/resend', {
    method: 'POST',
    headers: {
      'svix-id': eventId, 'svix-timestamp': timestamp, 'svix-signature': 'v2,ignored v1,ignored v1,' + signature,
      ...options.headers
    },
    body: options.sentBody ?? body
  });
}

test('webhook authenticates the exact raw JSON and returns IDs for failure and bounce', async () => {
  for (const type of ['email.failed', 'email.bounced', 'email.delivered']) {
    const body = '{\n  "data": {"email_id":"resend-42","subject":"Cole’s preview"}, "type": "' + type + '"\n}\n';
    assert.deepEqual(await verifyDeliveryWebhook(signedRequest(body), webhookEnv, now), {
      type, eventId: 'msg_fixture42', providerMessageId: 'resend-42'
    });
  }
  assert.deepEqual(await verifyDeliveryWebhook(signedRequest('{"type":"domain.created","data":{}}'), webhookEnv, now), {
    type: 'domain.created', eventId: 'msg_fixture42', providerMessageId: null
  });
});

test('webhook rejects signatures for altered bytes, stale or future timestamps, or invalid payloads', async () => {
  const body = '{"type":"email.failed","data":{"email_id":"resend-42"}}';
  for (const request of [
    signedRequest(body, { sentBody: body + '\n' }),
    signedRequest(body, { headers: { 'svix-id': 'msg_other' } }),
    signedRequest(body, { headers: { 'svix-signature': 'v1,invalid' } }),
    signedRequest(body, { timestamp: String(now / 1000 - 301) }),
    signedRequest(body, { timestamp: String(now / 1000 + 301) }),
    signedRequest('{"type":"email.bounced","data":{}}'),
    signedRequest('{not-json}')
  ]) {
    await assert.rejects(verifyDeliveryWebhook(request, webhookEnv, now), { status: 400 });
  }
  await assert.rejects(verifyDeliveryWebhook(signedRequest(body), {}, now), { status: 503 });
  await assert.rejects(verifyDeliveryWebhook(signedRequest(' '.repeat(64 * 1024 + 1)), webhookEnv, now), { status: 413 });
});
