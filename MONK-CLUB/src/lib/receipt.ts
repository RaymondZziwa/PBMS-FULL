import logo from "../assets/logo.png";
import type { Order } from "./types";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number) => `UGX ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
const PAY: Record<Order["paymentMethod"], string> = { MOBILE_MONEY: "Mobile money", ON_DELIVERY: "Pay on delivery", CASH: "Cash" };

/**
 * Prints (or saves as PDF) the Monk Shop receipt for an order, from a hidden
 * frame so the app's own styles don't get in the way.
 */
export const printReceipt = (o: Order, member: { name: string; cardNumber?: string | null }) => {
  const when = new Date(o.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const rows = o.items
    .map((i) => `<tr><td>${esc(i.name)}<div class="s">${i.qty} × ${money(i.unitPrice)}</div></td><td class="r">${money(i.lineTotal)}</td></tr>`)
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(o.receiptNumber ?? o.orderNumber)}</title>
<style>
  body{font:13px/1.45 'Helvetica Neue',Arial,sans-serif;color:#000;margin:0;padding:24px}
  .w{max-width:360px;margin:0 auto}
  .c{text-align:center} h1{font-size:16px;margin:6px 0 0} .s{font-size:11px;color:#333}
  .no{font:700 15px 'Courier New',monospace;margin:10px 0 2px;text-align:center}
  hr{border:0;border-top:1px dashed #000;margin:10px 0}
  table{width:100%;border-collapse:collapse} td{padding:4px 0;vertical-align:top} .r{text-align:right;white-space:nowrap}
  .t td{font-weight:700;font-size:15px;padding-top:6px}
  .kv{display:flex;justify-content:space-between;gap:12px;margin:2px 0}
</style></head><body><div class="w">
  <div class="c"><img src="${logo}" alt="" style="height:48px"><h1>Amatugunda Monk Club</h1><div class="s">Monk Shop receipt</div></div>
  ${o.receiptNumber ? `<div class="no">Receipt No. ${esc(o.receiptNumber)}</div>` : ""}
  <hr>
  <div class="kv"><span>Order</span><span>${esc(o.orderNumber)}</span></div>
  <div class="kv"><span>Date</span><span>${esc(when)}</span></div>
  <div class="kv"><span>Member</span><span>${esc(member.name)}${member.cardNumber ? ` (${esc(member.cardNumber)})` : ""}</span></div>
  <div class="kv"><span>Payment</span><span>${esc(PAY[o.paymentMethod])} · ${o.paid ? "Paid" : "Not paid yet"}</span></div>
  <hr>
  <table>${rows}
    ${o.discountAmount > 0 ? `<tr><td>Club discount (${o.discountPercent}%)</td><td class="r">−${money(o.discountAmount)}</td></tr>` : ""}
    <tr class="t"><td>Total</td><td class="r">${money(o.total)}</td></tr>
  </table>
  <hr>
  <div class="s">Deliver to ${esc(o.recipientName)}, ${esc(o.deliveryAddress)}</div>
  ${o.receiptNumber ? `<p class="s c">Quote ${esc(o.receiptNumber)} for any query about this order.</p>` : ""}
  <p class="c"><b>Thank you!</b></p>
</div></body></html>`;

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();
  const go = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  // Wait for the logo so it prints.
  const img = doc.querySelector("img");
  if (img && !img.complete) {
    img.onload = go;
    img.onerror = go;
  } else setTimeout(go, 50);
};
