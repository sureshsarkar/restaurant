import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { env } from '../config/env.js';
import { loadStoredImage } from './upload.service.js';

export const qrUrl = (token) => `${(env.PUBLIC_APP_URL || env.clientUrls[0]).replace(/\/$/, '')}/m/${token}`;
export const tableLabel = (n) => `Table No. ${String(n).padStart(2, '0')}`;

export const qrPng = (token, size = 512) =>
  QRCode.toBuffer(qrUrl(token), { type: 'png', width: Math.min(Math.max(size, 128), 2000), margin: 2, errorCorrectionLevel: 'M' });

const ORANGE = '#f97316';
const CHARCOAL = '#262626';

/** Draws one QR card inside the rectangle (x, y, w, h). */
function drawCard(doc, { x, y, w, h }, { restaurantName, logo, table, qr }) {
  doc.save();
  doc.roundedRect(x, y, w, h, 14).lineWidth(1).strokeColor('#d4d4d4').stroke();
  doc.roundedRect(x, y, w, 10, 14).fill(ORANGE); // top accent
  let cy = y + 28;
  if (logo) {
    try { doc.image(logo, x + w / 2 - 22, cy, { fit: [44, 44], align: 'center' }); cy += 52; } catch { /* unsupported image: skip */ }
  }
  doc.fillColor(CHARCOAL).font('Helvetica-Bold').fontSize(Math.min(18, w / 12)).text(restaurantName, x + 12, cy, { width: w - 24, align: 'center', ellipsis: true, lineBreak: false });
  cy += 28;
  doc.fillColor(ORANGE).fontSize(Math.min(24, w / 9)).text(tableLabel(table.number), x + 12, cy, { width: w - 24, align: 'center', lineBreak: false });
  cy += 36;
  const qrSize = Math.min(w - 60, h - (cy - y) - 50);
  doc.image(qr, x + (w - qrSize) / 2, cy, { width: qrSize, height: qrSize });
  doc.fillColor('#525252').font('Helvetica').fontSize(Math.min(12, w / 18)).text('Scan to View Menu & Order', x + 12, cy + qrSize + 8, { width: w - 24, align: 'center', lineBreak: false });
  doc.restore();
}

async function prepare(restaurant, table) {
  return {
    restaurantName: restaurant.name,
    logo: restaurant.logo?.url ? await loadStoredImage(restaurant.logo.url) : null,
    table,
    qr: await qrPng(table.qrToken, 700),
  };
}

function toBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/** One card per page (A6). */
export async function singleCardPdf(restaurant, table) {
  const doc = new PDFDocument({ size: 'A6', margin: 0, info: { Title: `${restaurant.name} - ${tableLabel(table.number)}` } });
  const p = await prepare(restaurant, table);
  const { width, height } = doc.page;
  drawCard(doc, { x: 14, y: 14, w: width - 28, h: height - 28 }, p);
  return toBuffer(doc);
}

/** A4 sheets with 4 cards (2x2) each - for bulk printing. */
export async function bulkCardsPdf(restaurant, tables) {
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `${restaurant.name} - table QR codes` } });
  const logo = restaurant.logo?.url ? await loadStoredImage(restaurant.logo.url) : null;
  const margin = 24; const gap = 16;
  const w = (doc.page.width - margin * 2 - gap) / 2;
  const h = (doc.page.height - margin * 2 - gap) / 2;
  for (const [i, table] of tables.entries()) {
    if (i > 0 && i % 4 === 0) doc.addPage();
    const slot = i % 4;
    const x = margin + (slot % 2) * (w + gap);
    const y = margin + Math.floor(slot / 2) * (h + gap);
    drawCard(doc, { x, y, w, h }, { restaurantName: restaurant.name, logo, table, qr: await qrPng(table.qrToken, 700) });
  }
  return toBuffer(doc);
}
