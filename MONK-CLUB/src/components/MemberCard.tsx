import { useRef, useState } from "react";
import QRCode from "react-qr-code";
import { CARD_ADDRESS, CARD_OWNER, CARD_PHONE, CARD_RETURN, CARD_TERMS, CLUB_TAGLINE, HELP_LINE_TEL } from "../lib/brand";
import { fileUrl } from "../lib/api";
import { date, initials } from "../lib/format";
import type { Member } from "../lib/types";
import { Logo } from "./ui";
import CardDownloads from "./CardDownloads";

/**
 * Link the card's QR code opens. It carries a code signed by the server, so the
 * check page can tell a genuine, current card from a forged or old copy.
 */
export const verifyUrl = (code: string) => `${window.location.origin}/verify?c=${encodeURIComponent(code)}`;

/** Faces of a 3D card: hidden when turned away. */
const face = { backfaceVisibility: "hidden", WebkitBackfaceVisibility: "hidden" } as const;

/** The digital loyalty card. Tap it (or swipe sideways) to spin it round and read the back. */
const MemberCard = ({ m }: { m: Member }) => {
  const photo = fileUrl(m.photoUrl);
  const active = m.status === "ACTIVE";
  const [back, setBack] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const flip = () => setBack((b) => !b);

  return (
    <div className="w-full max-w-md">
      <div
        role="button"
        tabIndex={0}
        aria-pressed={back}
        aria-label={back ? "Card back: terms and conditions. Tap to see the front." : "Your loyalty card. Tap to see the back."}
        onClick={() => {
          if (swiped.current) {
            swiped.current = false;
            return;
          }
          flip();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            flip();
          }
        }}
        onTouchStart={(e) => {
          touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }}
        onTouchEnd={(e) => {
          const start = touch.current;
          touch.current = null;
          if (!start) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
            swiped.current = true;
            flip();
          }
        }}
        className="relative aspect-[1.586] w-full cursor-pointer select-none rounded-2xl outline-offset-4"
        style={{ perspective: "1400px" }}
      >
        <div
          className="absolute inset-0 transition-transform duration-700 ease-[cubic-bezier(.2,.8,.2,1)]"
          style={{ transformStyle: "preserve-3d", transform: back ? "rotateY(180deg)" : "rotateY(0deg)" }}
        >
          {/* Front */}
          <div aria-hidden={back} className="absolute inset-0" style={face}>
        <div className="absolute inset-0 overflow-hidden rounded-2xl bg-gradient-to-br from-brand-navy via-[#26407E] to-brand p-4 text-white shadow-pop sm:p-5">
          <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 right-24 h-56 w-56 rounded-full bg-white/5" />
          <div className="relative flex h-full flex-col">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded-lg bg-white p-1"><Logo className="h-6" /></span>
                <span className="leading-tight">
                  <span className="block text-[13px] font-semibold">Amatugunda</span>
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.18em] text-white/75">Monk Club</span>
                  <span className="block text-[10px]  text-white/70">{CLUB_TAGLINE}</span>
                </span>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${active ? "bg-green-400/20 text-green-100" : "bg-white/15 text-white/80"}`}>{active ? "Active" : "Not active"}</span>
            </div>
            <div className="mt-auto flex items-end gap-3">
              <span className="flex h-14 w-14 flex-none items-center justify-center overflow-hidden rounded-xl bg-white/15 text-lg font-semibold ring-2 ring-white/30">
                {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : initials(m.name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-base font-semibold leading-tight sm:text-lg">{m.title} {m.name}</p>
                <p className="m-0 mt-1 font-mono text-sm tracking-[0.12em] text-white/90 sm:text-base">{m.cardNumber ?? "PBMC-••-••••••"}</p>
                <p className="m-0 mt-0.5 text-[11px] text-white/65">
                  {m.memberNumber ? <><span className="font-semibold text-white/90">Member no. {m.memberNumber}</span> · </> : null}
                  Since {date(m.activatedAt ?? m.approvedAt)}
                </p>
              </div>
              {m.cardCode && (
                <div className="flex-none rounded-lg bg-white p-1.5" title="Scan to check this card">
                  <QRCode value={verifyUrl(m.cardCode)} size={72} level="M" bgColor="#FFFFFF" fgColor="#1C2C57" aria-label={`QR code for card ${m.cardNumber}`} />
                </div>
              )}
            </div>
          </div>
        </div>
          </div>

          {/* Back: the printed card's wording, in the club's colours */}
          <div aria-hidden={!back} className="absolute inset-0 flex flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-brand-navy via-[#26407E] to-brand text-white shadow-pop" style={{ ...face, transform: "rotateY(180deg)" }}>
            <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
            <div className="relative flex items-center gap-2.5 px-3.5 pt-2.5 sm:gap-3 sm:px-4 sm:pt-3.5">
              <span className="flex h-9 w-9 flex-none items-center justify-center overflow-hidden rounded-full bg-white p-1 sm:h-12 sm:w-12"><Logo className="h-full" /></span>
              <div className="min-w-0 leading-tight">
                <p className="m-0 text-[9px] font-semibold text-white/85 sm:text-[11px]">This card remains a property of</p>
                <p className="m-0 font-serif text-[15px] font-bold italic tracking-wide text-white sm:text-[22px]">{CARD_OWNER.toUpperCase()}</p>
                <p className="m-0 text-[9px] font-semibold text-white/85 sm:text-[11px]">
                  {CARD_ADDRESS} Tel:{" "}
                  <a href={`tel:${HELP_LINE_TEL}`} onClick={(e) => e.stopPropagation()} className="text-white underline-offset-2 hover:underline">{CARD_PHONE}</a>
                </p>
              </div>
            </div>
            <div aria-hidden="true" className="relative mx-3.5 mt-2 h-px bg-gradient-to-r from-[#B9C9F2] to-transparent sm:mx-4" />
            <div className="relative min-h-0 flex-1 overflow-y-auto px-3.5 pb-1.5 pt-1.5 sm:px-4">
              <p className="m-0 text-[10px] font-bold uppercase tracking-wide text-[#B9C9F2] sm:text-[12px]">Terms &amp; Conditions</p>
              <ol className="m-0 mt-1 list-decimal space-y-0.5 pl-4 text-[8.5px] font-medium leading-snug text-white/95 marker:text-white/70 sm:space-y-1 sm:text-[10px]">
                {CARD_TERMS.map((t) => <li key={t}>{t}</li>)}
              </ol>
            </div>
            <p className="relative m-0 border-t border-white/15 bg-brand px-3 py-1 text-center text-[9px] font-extrabold uppercase tracking-wide text-white sm:text-[11px]">{CARD_RETURN}</p>
          </div>
        </div>
      </div>
      <p className="m-0 mt-2 text-center text-xs text-ink-muted">{back ? "Tap the card to turn it back" : "Tap the card to see the back"}</p>
      <CardDownloads m={m} />
    </div>
  );
};

export default MemberCard;
