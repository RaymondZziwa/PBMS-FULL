import { useRef, useState } from "react";
import QRCode from "react-qr-code";
import { FiDownload, FiPrinter } from "react-icons/fi";
import logo from "../assets/logo.png";
import { fileUrl } from "../lib/api";
import { CARD_ADDRESS, CARD_OWNER, CARD_PHONE, CARD_RETURN, CARD_TERMS, CLUB_TAGLINE } from "../lib/brand";
import { downloadCard, printCard, type CardData } from "../lib/cardRender";
import { date } from "../lib/format";
import type { Member } from "../lib/types";

/** Same link as the QR on the card (see MemberCard). */
const verifyUrl = (code: string) => `${window.location.origin}/verify?c=${encodeURIComponent(code)}`;
import { Button } from "./ui";

/** Download the card (front / back as print-ready images) or print both sides at card size. */
const CardDownloads = ({ m }: { m: Member }) => {
  const qrBox = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<"front" | "back" | "print" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const data = (): CardData => ({
    title: m.title,
    name: m.name,
    cardNumber: m.cardNumber,
    memberNumber: m.memberNumber,
    since: m.activatedAt || m.approvedAt ? date(m.activatedAt ?? m.approvedAt) : null,
    active: m.status === "ACTIVE",
    photoUrl: fileUrl(m.photoUrl),
    qrSvg: qrBox.current?.querySelector("svg") ?? null,
    logoUrl: new URL(logo, window.location.href).href,
    tagline: CLUB_TAGLINE,
    owner: CARD_OWNER,
    address: CARD_ADDRESS,
    phone: CARD_PHONE,
    terms: CARD_TERMS,
    returnText: CARD_RETURN,
  });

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

  return (
    <div className="mt-4">
      {/* The QR used in the images (hidden; same code as on the card) */}
      {m.cardCode && (
        <div ref={qrBox} aria-hidden="true" className="pointer-events-none fixed -left-[9999px] top-0">
          <QRCode value={verifyUrl(m.cardCode)} size={256} level="M" bgColor="#FFFFFF" fgColor="#1C2C57" />
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <Button size="sm" variant="secondary" icon={<FiDownload aria-hidden="true" />} loading={busy === "front"} disabled={!!busy} onClick={() => void run("front")}>Front</Button>
        <Button size="sm" variant="secondary" icon={<FiDownload aria-hidden="true" />} loading={busy === "back"} disabled={!!busy} onClick={() => void run("back")}>Back</Button>
        <Button size="sm" variant="secondary" icon={<FiPrinter aria-hidden="true" />} loading={busy === "print"} disabled={!!busy} onClick={() => void run("print")}>Print</Button>
      </div>
      <p className="m-0 mt-1.5 text-center text-xs text-ink-muted">Download each side as a print-ready image, or print both at card size.</p>
      {error && <p role="alert" className="m-0 mt-1.5 text-center text-xs text-bad">{error}</p>}
    </div>
  );
};

export default CardDownloads;
