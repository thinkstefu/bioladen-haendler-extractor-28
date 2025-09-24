
import { Actor, Dataset, log } from 'apify';
import { chromium } from 'playwright';

const START_URL = 'https://www.bioladen.de/bio-haendler-suche';
const CATEGORY_LABELS = ['Bioläden', 'Marktstände', 'Lieferservice'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => (s ?? '').toString().normalize('NFKC').replace(/\s+/g, ' ').trim();
const cleanPhone = (s) => norm(s).replace(/[^\d+()\-/\s]/g, '');
const ZIP_RE = /\b(\d{5})\b/;

async function acceptCookies(page) {
  try {
    const sel = [
      'button:has-text("Akzeptieren")',
      'button:has-text("Zustimmen")',
      'button:has-text("Alle akzeptieren")',
      '[data-testid*="consent"] button',
      '.cc-allow, .cookie-accept, .cm-btn-accept',
    ].join(', ');
    const btn = page.locator(sel).first();
    if (await btn.count()) {
      await btn.click({ timeout: 2000 }).catch(() => {});
      await sleep(200);
      log.info('Cookie-Banner akzeptiert.');
    }
  } catch {}
}

async function ensureRadius50(page) {
  // URL-Parameter setzen
  const url = new URL(page.url());
  if (url.searchParams.get('tx_biohandel_plg[distance]') !== '50') {
    url.searchParams.set('tx_biohandel_plg[distance]', '50');
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
  }
  await page.waitForLoadState('networkidle').catch(() => {});
  // Auswahl im Select sicherstellen (falls vorhanden)
  try {
    await page.evaluate(() => {
      const sel = document.querySelector('select[name*="distance"]');
      if (sel) {
        const opt = Array.from(sel.options).find(o => /50/.test(o.value) || /50/.test(o.textContent || ''));
        if (opt) {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    });
  } catch {}
}

async function setZipAndSubmit(page, zip) {
  const target = `${START_URL}?tx_biohandel_plg%5Bsearchplz%5D=${encodeURIComponent(zip)}&tx_biohandel_plg%5Bdistance%5D=50`;
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  await acceptCookies(page);
  await ensureRadius50(page);
  // Optional: Formular-Submit klicken, falls vorhanden
  try {
    const input = page.locator('input[name*="searchplz"]').first();
    if (await input.count()) {
      await input.fill(zip, { timeout: 1500 }).catch(() => {});
    }
    const submit = page.locator('button:has-text("BIO-HÄNDLER FINDEN"), button[type="submit"]');
    if (await submit.count()) {
      await submit.first().click().catch(() => {});
      await page.waitForLoadState('networkidle').catch(() => {});
    }
  } catch {}
}

async function switchToCategory(page, label) {
  const candidates = [
    `role=button[name*="${label}"]`,
    `text="${label}"`,
    `a:has-text("${label}")`,
    `button:has-text("${label}")`,
  ];
  for (const c of candidates) {
    const el = page.locator(c).first();
    if (await el.count()) {
      await el.click({ timeout: 2000 }).catch(() => {});
      await page.waitForLoadState('networkidle').catch(() => {});
      await sleep(200);
      return true;
    }
  }
  return false;
}

async function parseCurrentModal(page) {
  // Alles im Browser-Kontext lesen (DOM statt Regex)
  const data = await page.evaluate(() => {
    const pickText = (el) => (el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '');
    const pickAttr = (el, name) => (el ? el.getAttribute(name) || '' : '');

    const modal = document.querySelector('.featherlight-content, .modal, [class*="modal"]');
    if (!modal) return null;

    // Name: erste Headline im Modal
    let name = '';
    const h = modal.querySelector('h1, h2, h3, .headline, .title');
    if (h) name = pickText(h);

    // Links & Kontakt
    let webseite = '';
    let email = '';
    let telefon = '';

    const links = Array.from(modal.querySelectorAll('a'));
    for (const a of links) {
      const href = (a.getAttribute('href') || '').trim();
      if (/^mailto:/i.test(href) && !email) email = href.replace(/^mailto:/i, '').trim();
      else if (/^tel:/i.test(href) && !telefon) telefon = href.replace(/^tel:/i, '').trim();
      else if (/^https?:\/\//i.test(href) && !webseite) {
        webseite = href;
      }
    }

    // Falls keine tel:-URL, fallback auf Text "Telefon: ..."
    if (!telefon) {
      const telNode = Array.from(modal.querySelectorAll('p, li, div, span'))
        .map(pickText)
        .find(t => /Telefon\s*:/.test(t));
      if (telNode) telefon = telNode.replace(/^.*Telefon\s*:\s*/i, '').trim();
    }

    // Adresse: suche Block mit 5-stelliger PLZ
    let strasse = '', plz = '', ort = '';
    const blocks = Array.from(modal.querySelectorAll('address, .address, .adresse, p, li, div'));
    for (const b of blocks) {
      const t = pickText(b);
      const m = t.match(/\b(\d{5})\b\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß\-\s]+)$/);
      if (m) {
        plz = m[1];
        ort = m[2].trim();
        // Straße: letzte Zeile vor PLZ/Ort in diesem Block
        const parts = t.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
          // nimm das Element direkt vor der Zeile mit der PLZ
          const idx = parts.findIndex(x => /\b\d{5}\b/.test(x));
          if (idx > 0) {
            strasse = parts[idx - 1];
          }
        }
        break;
      }
    }

    return {
      name: name || null,
      strasse: strasse || null,
      plz: plz || null,
      ort: ort || null,
      telefon: telefon || null,
      email: email || null,
      webseite: webseite || null,
    };
  });

  if (data) {
    data.telefon = data.telefon ? cleanPhone(data.telefon) : null;
    data.name = data.name ? norm(data.name) : null;
    data.strasse = data.strasse ? norm(data.strasse) : null;
    data.ort = data.ort ? norm(data.ort) : null;
    data.webseite = data.webseite ? norm(data.webseite) : null;
    data.email = data.email ? norm(data.email) : null;
  }
  return data;
}

async function collectFromCategory(page, zip, category, seen, ds) {
  const buttons = page.locator('a:has-text("DETAILS"), button:has-text("DETAILS")');
  const count = await buttons.count();
  log.info(`DETAILS buttons (${category}): ${count}`);

  for (let i = 0; i < count; i++) {
    const btn = buttons.nth(i);
    await btn.scrollIntoViewIfNeeded().catch(() => {});
    await btn.click({ timeout: 6000 }).catch(() => {});
    await page.waitForSelector('.featherlight-content, .modal, [class*="modal"]', { timeout: 6000 }).catch(() => {});

    const parsed = await parseCurrentModal(page);
    if (parsed) {
      parsed.kategorie = category;
      parsed.quelle_plz = zip;
      const key = [parsed.name || '', parsed.strasse || '', parsed.plz || '', parsed.email || '', parsed.webseite || ''].join('|').toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        await ds.pushData(parsed);
      }
    }

    // Modal schließen
    await page.keyboard.press('Escape').catch(() => {});
    const closeBtn = page.locator('.featherlight-close, button:has-text("Schließen"), button:has-text("Schliessen")');
    if (await closeBtn.count()) await closeBtn.first().click().catch(() => {});
    await sleep(60); // leichtes pacing
  }
}

Actor.main(async () => {
  const input = await Actor.getInput() || {};
  let zips = Array.isArray(input.zips) && input.zips.length ? input.zips.map(String) : null;
  if (!zips) {
    const fromKv = await Actor.getValue('plz_full.json').catch(() => null);
    if (fromKv && Array.isArray(fromKv)) zips = fromKv.map(String);
  }
  if (!zips) zips = ['20095','80331','50667','60311','70173'];

  log.info(`PLZ in Lauf: ${zips.length}`);

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  const ds = await Actor.openDataset();
  const seen = new Set();

  for (let idx = 0; idx < zips.length; idx++) {
    const zip = zips[idx];
    log.info(`=== ${idx + 1}/${zips.length} | PLZ ${zip} ===`);
    await setZipAndSubmit(page, zip);

    for (const label of CATEGORY_LABELS) {
      await switchToCategory(page, label);
      await collectFromCategory(page, zip, label, seen, ds);
    }
  }

  await browser.close();
  log.info('Fertig.');
});
