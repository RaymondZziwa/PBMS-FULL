import { useEffect, useRef, useState } from "react";
import QRCode from "react-qr-code";
import { FiDownload, FiPrinter } from "react-icons/fi";
import logo from "../../assets/monk-club-logo.png";
import Button from "../../ui/Button";
import { Card } from "../../ui/Page";
import { photoSrc, type Member } from "./clubApi";
import { downloadCard, drawBack, drawFront, printCard, type CardData } from "./cardRender";

/** The Monk Club app (the card's QR opens its check page). Set VITE_CLUB_APP_URL if it moves. */
const CLUB_APP_URL = ((import.meta.env.VITE_CLUB_APP_URL as string | undefined) || "https://monkclub.netlify.app").replace(/\/+$/, "");
const verifyUrl = (code: string) => `${CLUB_APP_URL}/verify?c=${encodeURIComponent(code)}`;

// Same wording as the card in the Monk Club app (MONK-CLUB/src/lib/brand.ts)
const BRAND = {
  tagline: "Ka Ssukaali Keeko",
  owner: "Prof Bioresearch",
  address: "Equatorial Mall, Kampala.",
  phone: "+256 (0) 703 152 152",
  terms: [
    "The minimum qualifying purchase is 10 bottles per order.",
    "Cardholders may place multiple orders and purchase any quantity above the minimum requirement.",
    "To maintain card validity, the cardholder must purchase at least 10 bottles per month.",
    "Failure to meet the monthly minimum purchase requirement may result in suspension or cancellation of Loyalty Card benefits.",
    "This Card is non-transferable and may not be sold, assigned or shared.",
    "Prof Bioresearch reserves the right to amend the terms and conditions of this program without prior notice.",
  ],
  returnText: "If found, please return it to the above address",
};

const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null);

/** Membership card preview with downloads (front / back) and print, for staff. */
const CardDownloads = ({ m }: { m: Member }) => {
  const qrBox = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ front: string; back: string } | null>(null);
  const [busy, setBusy] = useState<"front" | "back" | "print" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const data = (): CardData => ({
    title: m.title,
    name: m.name,
    cardNumber: m.cardNumber,
    memberNumber: m.memberNumber,
    since: day(m.activatedAt ?? m.approvedAt),
    active: m.status === "ACTIVE",
    photoUrl: photoSrc(m.photoUrl),
    qrSvg: qrBox.current?.querySelector("svg") ?? null,
    logoUrl: new URL(logo, window.location.href).href,
    ...BRAND,
  });

  // Small previews of both sides (redrawn when the card changes)
  const key = `${m.cardCode}|${m.status}|${m.photoUrl}|${m.memberNumber}|${m.name}|${m.title}`;
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const d = data();
        const [f, b] = await Promise.all([drawFront(d), drawBack(d)]);
        if (alive) setPreview({ front: f.toDataURL("image/png"), back: b.toDataURL("image/png") });
      } catch {
        if (alive) setPreview(null);
      }
    }, 50);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const run = async (what: "front" | "back" | "print") => {
    setError(null);
    setBusy(what);
    try {
      if (what === "print") await printCard(data());
      else await downloadCard(data(), what);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't prepare the card. Try again.");
    } finally {
      setBusy(null);
    }
  };

  if (!m.cardNumber) return null;
  return (
    <Card className="p-4 sm:p-5 lg:col-span-2">
      {m.cardCode && (
        <div ref={qrBox} aria-hidden="true" className="pointer-events-none fixed -left-[9999px] top-0">
          <QRCode value={verifyUrl(m.cardCode)} size={256} level="M" bgColor="#FFFFFF" fgColor="#1C2C57" />
        </div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="m-0 text-base font-semibold text-brand-ink">Membership card</h2>
          <p className="m-0 mt-0.5 text-sm text-brand-muted">Print-ready images at bank-card size (85.6 × 54 mm). Print at 100%.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={<FiDownload aria-hidden="true" />} loading={busy === "front"} disabled={!!busy} onClick={() => void run("front")}>Front</Button>
          <Button size="sm" variant="secondary" icon={<FiDownload aria-hidden="true" />} loading={busy === "back"} disabled={!!busy} onClick={() => void run("back")}>Back</Button>
          <Button size="sm" icon={<FiPrinter aria-hidden="true" />} loading={busy === "print"} disabled={!!busy} onClick={() => void run("print")}>Print both sides</Button>
        </div>
      </div>
      {error && <p role="alert" className="m-0 mt-2 text-sm text-[#C0362C]">{error}</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {(["front", "back"] as const).map((side) => (
          <figure key={side} className="m-0">
            {preview ? (
              <img src={preview[side]} alt={`Card ${side}`} className="aspect-[1.586] w-full rounded-xl object-contain shadow-sm" />
            ) : (
              <div className="aspect-[1.586] w-full animate-pulse rounded-xl bg-surface-2" />
            )}
            <figcaption className="mt-1 text-center text-xs capitalize text-brand-muted">{side}</figcaption>
          </figure>
        ))}
      </div>
    </Card>
  );
};

export default CardDownloads;
