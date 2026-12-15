import zlib from 'node:zlib';
import PDFDocument from 'pdfkit';
import { money as pdfMoney } from './invoice.service.js';

/**
 * Turns a report ({ title, subtitle, columns:[{key,label,type}], rows, totals }) into a CSV, XLSX or PDF file.
 * Column types: text | date (YYYY-MM-DD text) | int | money (integer paise) | pct (a plain number such as 12.5).
 * No third-party spreadsheet library is used: an .xlsx file is a zip of a few XML parts, written here with Node's zlib.
 */

const isNum = (t) => t === 'int' || t === 'money' || t === 'pct';
const rupees = (paise) => Math.round(paise || 0) / 100;
const asNumber = (col, v) => (col.type === 'money' ? rupees(v) : Number(v) || 0);

export const FORMATS = { csv: { mime: 'text/csv; charset=utf-8', ext: 'csv' }, xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' }, pdf: { mime: 'application/pdf', ext: 'pdf' } };

// ---------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------
// Text that starts with = + - @ is read as a formula by spreadsheet programs; a leading apostrophe keeps it plain text.
const safeText = (s) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
const csvCell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function buildCsv(report) {
  const line = (cells) => cells.map(csvCell).join(',');
  const out = [line(report.columns.map((c) => c.label))];
  const row = (r) => report.columns.map((c) => (isNum(c.type) ? (r[c.key] == null ? '' : asNumber(c, r[c.key]).toFixed(c.type === 'int' ? 0 : 2)) : safeText(String(r[c.key] ?? ''))));
  for (const r of report.rows) out.push(line(row(r)));
  if (report.totals) out.push(line(row(report.totals)));
  return Buffer.from(`﻿${out.join('\r\n')}\r\n`, 'utf8'); // BOM so Excel reads UTF-8 (₹, Hindi names) correctly
}

// ---------------------------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------------------------
const xmlEsc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i) => { let n = i + 1; let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// cellXfs indexes
const S = { normal: 0, bold: 1, title: 2, header: 3, money: 4, int: 5, pct: 6, boldMoney: 7, boldInt: 8, boldPct: 9, note: 10 };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDE6D2"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="2" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export function buildXlsxSheet(report) {
  const cols = report.columns;
  const rows = [];
  let r = 1;
  const text = (ref, s, style) => `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEsc(s)}</t></is></c>`;
  rows.push(`<row r="${r}">${text(`A${r}`, report.title, S.title)}</row>`); r += 1;
  const sub = [report.subtitle, ...(report.notes || [])].filter(Boolean);
  for (const s of sub) { rows.push(`<row r="${r}">${text(`A${r}`, s, S.note)}</row>`); r += 1; }
  r += 1;
  const headerRow = r;
  rows.push(`<row r="${r}">${cols.map((c, i) => text(`${colName(i)}${r}`, c.label, S.header)).join('')}</row>`); r += 1;
  const dataRow = (rec, bold) => {
    const cells = cols.map((c, i) => {
      const ref = `${colName(i)}${r}`;
      const v = rec[c.key];
      if (isNum(c.type)) {
        if (v == null) return '';
        const style = c.type === 'money' ? (bold ? S.boldMoney : S.money) : c.type === 'int' ? (bold ? S.boldInt : S.int) : bold ? S.boldPct : S.pct;
        return `<c r="${ref}" s="${style}"><v>${asNumber(c, v)}</v></c>`;
      }
      return text(ref, v ?? '', bold ? S.bold : S.normal); // an inline string is never evaluated as a formula
    });
    rows.push(`<row r="${r}">${cells.join('')}</row>`); r += 1;
  };
  for (const rec of report.rows) dataRow(rec, false);
  const lastData = r - 1;
  if (report.totals) dataRow(report.totals, true);

  const width = (c, i) => {
    const longest = Math.max(c.label.length, ...report.rows.slice(0, 500).map((x) => String(isNum(c.type) ? (x[c.key] ?? '') : x[c.key] ?? '').length), isNum(c.type) ? 12 : 0);
    return Math.min(60, Math.max(10, longest + 2));
  };
  const colsXml = `<cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(c, i)}" customWidth="1"/>`).join('')}</cols>`;
  const filter = report.rows.length ? `<autoFilter ref="A${headerRow}:${colName(cols.length - 1)}${lastData}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${colsXml}<sheetData>${rows.join('')}</sheetData>${filter}</worksheet>`;
}

// --- a minimal zip writer (deflate) ---
function zip(files) {
  const locals = []; const central = []; let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data) >>> 0;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(dosTime, 10); head.writeUInt16LE(dosDate, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    locals.push(head, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += head.length + name.length + comp.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

export function buildXlsx(report) {
  const sheetName = xmlEsc(report.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report');
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: STYLES },
    { name: 'xl/worksheets/sheet1.xml', data: buildXlsxSheet(report) },
  ]);
}

// ---------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------
const intFmt = new Intl.NumberFormat('en-IN');
const pdfCell = (c, v) => (v == null ? '' : c.type === 'money' ? pdfMoney(v) : c.type === 'int' ? intFmt.format(v) : c.type === 'pct' ? `${Number(v).toFixed(1)}%` : String(v));

export function buildPdf(report, { restaurantName = '' } = {}) {
  const landscape = report.columns.length > 6;
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 36, bufferPages: true, info: { Title: report.title } });
  const chunks = [];
  doc.on('data', (d) => chunks.push(d));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const weights = report.columns.map((c, i) => (isNum(c.type) ? 1.15 : i === 0 ? 2 : 1.6));
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * width);
  const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((a, b) => a + b, 0));
  const rowH = 17;
  const size = report.columns.length > 8 ? 7 : 8.5;

  const header = () => {
    let y = doc.y;
    doc.save().rect(left, y, width, rowH).fill('#FDE6D2').restore();
    doc.font('Helvetica-Bold').fontSize(size).fillColor('#222');
    report.columns.forEach((c, i) => doc.text(c.label, xs[i] + 3, y + 5, { width: widths[i] - 6, align: isNum(c.type) ? 'right' : 'left', lineBreak: false, ellipsis: true }));
    doc.y = y + rowH; doc.x = left;
  };
  const line = (rec, bold) => {
    if (doc.y + rowH > doc.page.height - doc.page.margins.bottom - 20) { doc.addPage(); header(); }
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor('#222');
    report.columns.forEach((c, i) => doc.text(pdfCell(c, rec[c.key]), xs[i] + 3, y + 5, { width: widths[i] - 6, align: isNum(c.type) ? 'right' : 'left', lineBreak: false, ellipsis: true }));
    doc.save().moveTo(left, y + rowH).lineTo(left + width, y + rowH).lineWidth(0.3).strokeColor(bold ? '#555' : '#ddd').stroke().restore();
    doc.y = y + rowH; doc.x = left;
  };

  doc.font('Helvetica-Bold').fontSize(9).fillColor('#E8590C').text(restaurantName.toUpperCase(), left, doc.y);
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#111').text(report.title);
  doc.font('Helvetica').fontSize(9).fillColor('#555');
  for (const s of [report.subtitle, ...(report.notes || [])].filter(Boolean)) doc.text(s, { width });
  doc.moveDown(0.8);
  header();
  if (!report.rows.length) { doc.font('Helvetica-Oblique').fontSize(9).fillColor('#777').text('No data for this period.', left + 3, doc.y + 6); }
  for (const rec of report.rows) line(rec, false);
  if (report.totals) line(report.totals, true);

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0; // otherwise writing in the bottom margin starts a new page
    doc.font('Helvetica').fontSize(7).fillColor('#888').text(`Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · Page ${i + 1} of ${range.count}`, left, doc.page.height - 28, { width, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}

export async function renderReport(report, format, opts) {
  if (format === 'csv') return buildCsv(report);
  if (format === 'xlsx') return buildXlsx(report);
  if (format === 'pdf') return buildPdf(report, opts);
  throw new Error(`Unknown format ${format}`);
}
