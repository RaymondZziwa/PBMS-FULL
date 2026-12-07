/**
 * Draws the Amatugunda Monk Club card (front and back) as print-ready images.
 * Same file in MONK-CLUB (src/lib/cardRender.ts) and PBMS (src/pages/loyalty/cardRender.ts).
 *
 * Size: a standard bank-card (CR80, 85.6 × 54 mm) at 600 dpi = 2022 × 1276 px,
 * sharp enough to print. No extra libraries: plain <canvas>.
 */

export type CardData = {
  title?: string | null;
  name: string;
  cardNumber?: string | null;
  memberNumber?: number | null;
  since?: string | null;
  active: boolean;
  /** Absolute URL of the member's photo (must allow cross-origin reads), or null. */
  photoUrl?: string | null;
  /** The QR code as an <svg> element already on the page (react-qr-code), or null. */
  qrSvg?: SVGSVGElement | null;
  logoUrl: string;
  tagline: string;
  owner: string;
  address: string;
  phone: string;
  terms: string[];
  returnText: string;
};

export const CARD_W = 2022;
export const CARD_H = 1276;
export const CARD_MM = { w: 85.6, h: 54 };

// Theme colours (same as the apps)
const NAVY = "#1C2C57";
const MID = "#26407E";
const BRAND = "#3959A5";
const SOFT = "#B9C9F2"; // light brand blue for headings on navy

const u = CARD_W / 100; // 1% of the card width
const FONT = 'Inter, "Helvetica Neue", Arial, sans-serif';

const loadImage = (src: string, cors = false) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Couldn't load ${src}`));
    img.src = src;
  });

const svgImage = async (svg: SVGSVGElement, size: number) => {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(size));
  copy.setAttribute("height", String(size));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }));
  try {
    return await loadImage(url);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

/** Crops away transparent / white margins (logo files often have lots of padding). */
const trimmed = (img: HTMLImageElement): CanvasImageSource & { width: number; height: number } => {
  try {
    const t = document.createElement("canvas");
    t.width = img.naturalWidth;
    t.height = img.naturalHeight;
    const c = t.getContext("2d")!;
    c.drawImage(img, 0, 0);
    const { data, width, height } = c.getImageData(0, 0, t.width, t.height);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const blank = data[i + 3] < 12 || (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245);
        if (!blank) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    if (x1 < 0) return img;
    const out = document.createElement("canvas");
    out.width = x1 - x0 + 1;
    out.height = y1 - y0 + 1;
    out.getContext("2d")!.drawImage(t, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  } catch {
    return img;
  }
};

const roundRect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
};

const fitImage = (c: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number, cover = false) => {
  const s = cover ? Math.max(w / img.width, h / img.height) : Math.min(w / img.width, h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  c.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
};

const ellipsis = (c: CanvasRenderingContext2D, text: string, max: number) => {
  if (c.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && c.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
};

const wrap = (c: CanvasRenderingContext2D, text: string, max: number) => {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (c.measureText(next).width > max && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
};

const newCanvas = () => {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const c = canvas.getContext("2d")!;
  // Rounded card edge (white outside, so it can be cut out when printed)
  c.fillStyle = "#FFFFFF";
  c.fillRect(0, 0, CARD_W, CARD_H);
  roundRect(c, 0, 0, CARD_W, CARD_H, 4.2 * u);
  c.clip();
  const g = c.createLinearGradient(0, 0, CARD_W, CARD_H);
  g.addColorStop(0, NAVY);
  g.addColorStop(0.5, MID);
  g.addColorStop(1, BRAND);
  c.fillStyle = g;
  c.fillRect(0, 0, CARD_W, CARD_H);
  return { canvas, c };
};

const circles = (c: CanvasRenderingContext2D) => {
  c.fillStyle = "rgba(255,255,255,0.10)";
  c.beginPath();
  c.arc(CARD_W - 4 * u, 4 * u, 25 * u, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "rgba(255,255,255,0.05)";
  c.beginPath();
  c.arc(CARD_W - 37 * u, CARD_H + 13 * u, 25 * u, 0, Math.PI * 2);
  c.fill();
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export async function drawFront(d: CardData): Promise<HTMLCanvasElement> {
  if (document.fonts?.ready) await document.fonts.ready;
  const { canvas, c } = newCanvas();
  circles(c);
  const pad = 5.5 * u;

  // Logo + club name
  const logoImg = await loadImage(d.logoUrl).catch(() => null);
  const logo = logoImg ? trimmed(logoImg) : null;
  roundRect(c, pad, pad, 9 * u, 9 * u, 1.6 * u);
  c.fillStyle = "#FFFFFF";
  c.fill();
  if (logo) fitImage(c, logo, pad + 0.9 * u, pad + 0.9 * u, 7.2 * u, 7.2 * u);
  const tx = pad + 11.5 * u;
  c.textBaseline = "alphabetic";
  c.fillStyle = "#FFFFFF";
  c.font = `600 ${3.3 * u}px ${FONT}`;
  c.fillText("Amatugunda", tx, pad + 3.1 * u);
  c.fillStyle = "rgba(255,255,255,0.78)";
  c.font = `600 ${2.3 * u}px ${FONT}`;
  // letter-spaced "MONK CLUB"
  let x = tx;
  for (const ch of "MONK CLUB") {
    c.fillText(ch, x, pad + 6.1 * u);
    x += c.measureText(ch).width + 0.45 * u;
  }
  c.fillStyle = "rgba(255,255,255,0.72)";
  c.font = `400 ${2.3 * u}px ${FONT}`;
  c.fillText(d.tagline, tx, pad + 8.9 * u);

  // Status
  c.font = `600 ${2.4 * u}px ${FONT}`;
  const label = d.active ? "Active" : "Not active";
  const pw = c.measureText(label).width + 3.6 * u;
  roundRect(c, CARD_W - pad - pw, pad, pw, 4.6 * u, 2.3 * u);
  c.fillStyle = d.active ? "rgba(74,222,128,0.22)" : "rgba(255,255,255,0.16)";
  c.fill();
  c.fillStyle = d.active ? "#DCFCE7" : "rgba(255,255,255,0.85)";
  c.fillText(label, CARD_W - pad - pw + 1.8 * u, pad + 3.25 * u);

  // QR (bottom right)
  const qrBox = 19 * u;
  const qrX = CARD_W - pad - qrBox;
  const qrY = CARD_H - pad - qrBox;
  if (d.qrSvg) {
    roundRect(c, qrX, qrY, qrBox, qrBox, 1.6 * u);
    c.fillStyle = "#FFFFFF";
    c.fill();
    const qr = await svgImage(d.qrSvg, 512).catch(() => null);
    if (qr) c.drawImage(qr, qrX + 1.4 * u, qrY + 1.4 * u, qrBox - 2.8 * u, qrBox - 2.8 * u);
  }

  // Photo (bottom left)
  const ph = 14 * u;
  const phX = pad;
  const phY = CARD_H - pad - ph;
  c.save();
  roundRect(c, phX, phY, ph, ph, 2.4 * u);
  c.fillStyle = "rgba(255,255,255,0.16)";
  c.fill();
  c.clip();
  const photo = d.photoUrl ? await loadImage(d.photoUrl, true).catch(() => null) : null;
  if (photo) fitImage(c, photo, phX, phY, ph, ph, true);
  else {
    c.fillStyle = "#FFFFFF";
    c.font = `600 ${4.6 * u}px ${FONT}`;
    c.textAlign = "center";
    c.fillText(initials(d.name), phX + ph / 2, phY + ph / 2 + 1.6 * u);
    c.textAlign = "left";
  }
  c.restore();
  roundRect(c, phX, phY, ph, ph, 2.4 * u);
  c.strokeStyle = "rgba(255,255,255,0.35)";
  c.lineWidth = 0.45 * u;
  c.stroke();

  // Name, card number, member number
  const nx = phX + ph + 3 * u;
  const maxW = (d.qrSvg ? qrX - 2.5 * u : CARD_W - pad) - nx;
  c.fillStyle = "#FFFFFF";
  c.font = `600 ${4.1 * u}px ${FONT}`;
  c.fillText(ellipsis(c, `${d.title ? `${d.title} ` : ""}${d.name}`, maxW), nx, phY + 4.2 * u);
  c.font = `500 ${3.4 * u}px "SFMono-Regular", Menlo, Consolas, monospace`;
  c.fillStyle = "rgba(255,255,255,0.92)";
  x = nx;
  for (const ch of d.cardNumber ?? "PBMC-••-••••••") {
    c.fillText(ch, x, phY + 9 * u);
    x += c.measureText(ch).width + 0.4 * u;
  }
  c.font = `400 ${2.4 * u}px ${FONT}`;
  c.fillStyle = "rgba(255,255,255,0.72)";
  const bits = [d.memberNumber ? `Member no. ${d.memberNumber}` : null, d.since ? `Since ${d.since}` : null].filter(Boolean).join(" · ");
  c.fillText(ellipsis(c, bits, maxW), nx, phY + 13 * u);
  return canvas;
}

export async function drawBack(d: CardData): Promise<HTMLCanvasElement> {
  if (document.fonts?.ready) await document.fonts.ready;
  const { canvas, c } = newCanvas();
  circles(c);
  const pad = 5.5 * u;
  const footerH = 6.4 * u;

  // Header: logo, owner, address
  const logoImg = await loadImage(d.logoUrl).catch(() => null);
  const logo = logoImg ? trimmed(logoImg) : null;
  const ls = 10.5 * u;
  c.fillStyle = "#FFFFFF";
  c.beginPath();
  c.arc(pad + ls / 2, pad + ls / 2, ls / 2, 0, Math.PI * 2);
  c.fill();
  if (logo) {
    c.save();
    c.beginPath();
    c.arc(pad + ls / 2, pad + ls / 2, ls / 2 - 0.6 * u, 0, Math.PI * 2);
    c.clip();
    fitImage(c, logo, pad + 1.2 * u, pad + 1.2 * u, ls - 2.4 * u, ls - 2.4 * u);
    c.restore();
  }
  const tx = pad + ls + 2.8 * u;
  c.fillStyle = "rgba(255,255,255,0.88)";
  c.font = `600 ${2.3 * u}px ${FONT}`;
  c.fillText("This card remains a property of", tx, pad + 2.4 * u);
  c.fillStyle = "#FFFFFF";
  c.font = `italic 700 ${5 * u}px Georgia, "Times New Roman", serif`;
  c.fillText(d.owner.toUpperCase(), tx, pad + 7.4 * u);
  c.fillStyle = "rgba(255,255,255,0.88)";
  c.font = `600 ${2.3 * u}px ${FONT}`;
  c.fillText(`${d.address} Tel: ${d.phone}`, tx, pad + 10.3 * u);

  // Divider
  const dy = pad + ls + 2.2 * u;
  const lg = c.createLinearGradient(pad, 0, CARD_W - pad, 0);
  lg.addColorStop(0, SOFT);
  lg.addColorStop(1, "rgba(185,201,242,0)");
  c.fillStyle = lg;
  c.fillRect(pad, dy, CARD_W - 2 * pad, 0.3 * u);

  // Terms: shrink the text until all of it fits above the footer
  const top = dy + 4.2 * u;
  const bottom = CARD_H - footerH - 2 * u;
  const width = CARD_W - 2 * pad - 3.2 * u;
  let size = 2.45 * u;
  let laid: string[][] = [];
  for (; size > 1.6 * u; size -= 0.05 * u) {
    c.font = `500 ${size}px ${FONT}`;
    laid = d.terms.map((t) => wrap(c, t, width));
    const lines = laid.reduce((a, l) => a + l.length, 0);
    if (top + 3.4 * u + lines * size * 1.32 + (d.terms.length - 1) * size * 0.35 <= bottom) break;
  }
  c.fillStyle = SOFT;
  c.font = `700 ${2.7 * u}px ${FONT}`;
  c.fillText("TERMS & CONDITIONS", pad, top);
  c.font = `500 ${size}px ${FONT}`;
  let y = top + 3.4 * u + size;
  laid.forEach((lines, i) => {
    c.fillStyle = "rgba(255,255,255,0.75)";
    c.fillText(`${i + 1}.`, pad, y);
    c.fillStyle = "rgba(255,255,255,0.95)";
    lines.forEach((line, k) => c.fillText(line, pad + 3.2 * u, y + k * size * 1.32));
    y += lines.length * size * 1.32 + size * 0.35;
  });

  // Footer bar
  c.fillStyle = BRAND;
  c.fillRect(0, CARD_H - footerH, CARD_W, footerH);
  c.fillStyle = "rgba(255,255,255,0.18)";
  c.fillRect(0, CARD_H - footerH, CARD_W, 0.25 * u);
  c.fillStyle = "#FFFFFF";
  c.font = `800 ${2.6 * u}px ${FONT}`;
  c.textAlign = "center";
  c.fillText(d.returnText.toUpperCase(), CARD_W / 2, CARD_H - footerH / 2 + 0.95 * u);
  c.textAlign = "left";
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the image"))), "image/png"));

const save = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

const baseName = (d: CardData) => `Monk-Club-card-${(d.cardNumber ?? d.name).replace(/[^A-Za-z0-9-]+/g, "-")}`;

/** Saves the front or back as a PNG (600 dpi, bank-card size). */
export async function downloadCard(d: CardData, side: "front" | "back") {
  const canvas = side === "front" ? await drawFront(d) : await drawBack(d);
  save(await toBlob(canvas), `${baseName(d)}-${side}.png`);
}

/**
 * Opens a print page with both sides at real card size (85.6 × 54 mm), with
 * cut marks. Choose "Save as PDF" in the print window for a PDF.
 * Call it straight from a click (the print window is a pop-up).
 */
export async function printCard(d: CardData) {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups for this site to print the card.");
  win.document.write("<p style='font:14px sans-serif;padding:24px'>Preparing the card…</p>");
  const [front, back] = await Promise.all([drawFront(d), drawBack(d)]);
  const f = front.toDataURL("image/png");
  const b = back.toDataURL("image/png");
  const title = `${baseName(d)}`;
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
  @page { size: A4; margin: 15mm; }
  body { margin: 0; font: 12px Inter, Arial, sans-serif; color: #333; }
  h1 { font-size: 14px; margin: 0 0 4mm; }
  .row { display: flex; gap: 10mm; flex-wrap: wrap; }
  figure { margin: 0; }
  figcaption { margin-top: 2mm; color: #777; }
  img { width: ${CARD_MM.w}mm; height: ${CARD_MM.h}mm; display: block; outline: 0.2mm dashed #bbb; outline-offset: 1mm; }
  @media screen { body { padding: 20px; } }
</style></head><body>
<h1>Amatugunda Monk Club card · print at 100% (actual size), then cut along the dashed lines</h1>
<div class="row">
  <figure><img src="${f}" alt="Card front"><figcaption>Front</figcaption></figure>
  <figure><img src="${b}" alt="Card back"><figcaption>Back</figcaption></figure>
</div>
<script>window.onload = function () { setTimeout(function () { window.focus(); window.print(); }, 300); };<\/script>
</body></html>`);
  win.document.close();
}
