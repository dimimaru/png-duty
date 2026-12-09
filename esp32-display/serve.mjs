import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { chromium } from 'playwright';
import { parse } from 'yaml';
import { isDisplayJpeg, slotAt } from './snapshot.js';

const secrets = parse(await readFile(new URL('./secrets.yaml', import.meta.url), 'utf8'));
const address = new URL(secrets.duty_image_url);
const [first, second] = address.hostname.split('.').map(Number);
const isPrivate = first === 10 || (first === 172 && second >= 16 && second <= 31) ||
  (first === 192 && second === 168) || address.hostname === '127.0.0.1';
if (address.protocol !== 'http:' || !isIPv4(address.hostname) || !isPrivate ||
    !address.port || address.pathname !== '/duty.jpg' || address.search || address.hash ||
    address.username || address.password) {
  throw new Error('Set duty_image_url to http://<private Mac LAN IP>:8765/duty.jpg in secrets.yaml');
}
if (!/^Bearer [a-f0-9]{48,}$/i.test(secrets.display_authorization)) {
  throw new Error('Set display_authorization to "Bearer " followed by a token from openssl rand -hex 32');
}
const authorization = Buffer.from(secrets.display_authorization);
const preview = 'https://dimimaru.github.io/png-duty/esp32-preview.html';
let snapshot;
let capturing = false;

async function refresh() {
  const { date, slot } = slotAt(Date.now());
  if (capturing || (snapshot?.date === date && snapshot.slot === slot)) return;
  capturing = true;
  let browser;
  try {
    const url = new URL(preview);
    url.search = new URLSearchParams({ display: 'esp32', date, slot });
    browser = await chromium.launch({
      executablePath: process.env.PNG_DUTY_CHROMIUM_PATH || undefined
    });
    const page = await browser.newPage({ viewport: { width: 480, height: 320 }, deviceScaleFactor: 1 });
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.locator('html[data-esp32-ready="true"]').waitFor({ state: 'attached', timeout: 45_000 });
    const bytes = await page.screenshot({ type: 'jpeg', quality: 90 });
    if (!isDisplayJpeg(bytes)) throw new Error('Expected a 480×320 baseline JPEG');
    snapshot = { date, slot, bytes };
    console.log(`Roster ready for ${date} (${slot})`);
  } catch (error) {
    console.error(`Roster refresh failed for ${date} (${slot}): ${error.message}`);
  } finally {
    await browser?.close().catch(error => console.error(error.message));
    capturing = false;
  }
}

createServer((request, response) => {
  response.setHeader('Cache-Control', 'private, no-store');
  if (request.url !== '/duty.jpg') {
    response.writeHead(404).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const received = Buffer.from(request.headers.authorization ?? '');
  if (received.length !== authorization.length || !timingSafeEqual(received, authorization)) {
    response.writeHead(401).end();
    return;
  }
  const { date, slot } = slotAt(Date.now());
  if (snapshot?.date !== date || snapshot.slot !== slot) {
    response.writeHead(503, { 'Retry-After': '30' }).end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': 'image/jpeg',
    'Content-Length': snapshot.bytes.length,
    'X-Duty-Date': snapshot.date,
    'X-Duty-Slot': snapshot.slot
  }).end(request.method === 'HEAD' ? undefined : snapshot.bytes);
}).listen(Number(address.port), address.hostname, () => {
  console.log(`PNG Duty display server listening at ${address.href}`);
  void refresh();
  const checkInterval = 30_000;
  setTimeout(() => {
    void refresh();
    setInterval(refresh, checkInterval);
  }, checkInterval - Date.now() % checkInterval);
});
