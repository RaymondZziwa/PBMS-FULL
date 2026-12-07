import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { useReactToPrint } from "react-to-print";
import { toast } from "sonner";
import { FiCheckCircle, FiFlag, FiMapPin, FiPrinter, FiRefreshCw } from "react-icons/fi";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import { EmptyState, ugx } from "../../../ui/Page";
import PosShell from "../../sales/shared/PosShell";
import CatalogGrid, { type CatalogItem } from "../../sales/shared/CatalogGrid";
import CartPanel, { type CartLine } from "../../sales/shared/CartPanel";
import ExpoReceipt from "../ExpoReceipt";
import CheckoutModal, { type TillLine } from "./checkoutModal";
import { dateRange, EXPO, useResource, type ExpoSale } from "../api";

type Till = { id: number; name: string; location: string; boothNumber: string | null; startDate: string; endDate: string };
type Catalog = {
  exhibition: { id: number; name: string; location: string; boothNumber: string | null; status: string };
  store: { id: number; name: string };
  items: Array<{ itemId: number; unitId: number; name: string; category: string | null; barcode: string | null; unit: string; price: number; qty: number }>;
};

const LAST_KEY = "expoPos.exhibition";
const cartKey = (id: number) => `expoPos.cart.${id}`;
const money = (n: number) => Math.max(0, Math.round(n * 100) / 100);
const readCart = (id: number): TillLine[] => {
  try {
    const c = JSON.parse(localStorage.getItem(cartKey(id)) ?? "[]");
    return Array.isArray(c) ? c : [];
  } catch {
    return [];
  }
};

/** Pick which open exhibition to sell at. */
const TillPicker = ({ tills, current, onPick, onClose }: { tills: Till[]; current?: number; onPick: (id: number) => void; onClose?: () => void }) => (
  <Modal open onClose={onClose ?? (() => undefined)} title="Which exhibition are you selling at?" description="Only open exhibitions where you're on the team are listed.">
    <ul className="m-0 list-none space-y-2 p-0">
      {tills.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            onClick={() => onPick(t.id)}
            className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors hover:border-brand ${t.id === current ? "border-brand bg-subtle" : "border-line bg-surface"}`}
          >
            <FiFlag aria-hidden="true" className="mt-0.5 flex-none text-brand-text" />
            <span className="min-w-0">
              <span className="block font-medium text-brand-ink">{t.name}</span>
              <span className="block text-xs text-brand-muted">
                {t.location}
                {t.boothNumber ? ` · Stand ${t.boothNumber}` : ""} · {dateRange(t.startDate, t.endDate)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  </Modal>
);

/** The exhibition till: sells from the exhibition's own store, prints numbered receipts. */
const ExhibitionPOS = () => {
  const [params, setParams] = useSearchParams();
  const { data: tills, loading: loadingTills, reload: reloadTills } = useResource<Till[]>(EXPO.myTills);
  const fromUrl = Number(params.get("exhibition")) || null;
  const [exhibitionId, setExhibitionId] = useState<number | null>(fromUrl ?? (Number(localStorage.getItem(LAST_KEY)) || null));
  const [picking, setPicking] = useState(false);

  // Keep the choice valid: the saved exhibition may have closed.
  useEffect(() => {
    if (!tills) return;
    if (exhibitionId && tills.some((t) => t.id === exhibitionId)) return;
    if (tills.length === 1) setExhibitionId(tills[0].id);
    else {
      setExhibitionId(null);
      if (tills.length > 1) setPicking(true);
    }
  }, [tills, exhibitionId]);
  useEffect(() => {
    if (!exhibitionId) return;
    localStorage.setItem(LAST_KEY, String(exhibitionId));
    if (params.get("exhibition") !== String(exhibitionId)) setParams({ exhibition: String(exhibitionId) }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exhibitionId]);

  const { data: catalog, loading, reload } = useResource<Catalog>(exhibitionId ? EXPO.pos(exhibitionId) : null);
  const [cart, setCart] = useState<TillLine[]>([]);
  useEffect(() => {
    if (exhibitionId) setCart(readCart(exhibitionId));
  }, [exhibitionId]);
  useEffect(() => {
    if (!exhibitionId) return;
    try {
      localStorage.setItem(cartKey(exhibitionId), JSON.stringify(cart));
    } catch {
      /* storage full: the cart still works for this visit */
    }
  }, [cart, exhibitionId]);

  const [checkout, setCheckout] = useState(false);
  const [lastSale, setLastSale] = useState<ExpoSale | null>(null);
  const [done, setDone] = useState<ExpoSale | null>(null);
  const receiptRef = useRef<HTMLDivElement>(null);
  const print = useReactToPrint({ contentRef: receiptRef, documentTitle: lastSale?.receiptNumber ?? "Receipt" });

  const byKey = useMemo(() => new Map((catalog?.items ?? []).map((i) => [`${i.itemId}-${i.unitId}`, i])), [catalog]);
  const items: CatalogItem[] = useMemo(
    () => (catalog?.items ?? []).map((i) => ({ key: `${i.itemId}-${i.unitId}`, name: i.name, price: i.price, category: i.category ?? undefined, barcode: i.barcode ?? undefined, stock: i.qty, unitAbr: i.unit })),
    [catalog],
  );

  const add = (key: string) => {
    const i = byKey.get(key);
    if (!i) return;
    const inCart = cart.find((c) => c.key === key)?.quantity ?? 0;
    if (inCart + 1 > i.qty) {
      toast.error(i.qty <= 0 ? `${i.name} is out of stock at the stand` : `Only ${i.qty} ${i.unit} of ${i.name} at the stand`);
      return;
    }
    setCart((prev) => {
      const found = prev.find((c) => c.key === key);
      if (found) return prev.map((c) => (c === found ? { ...c, quantity: c.quantity + 1, total: money((c.quantity + 1) * c.price - c.discount) } : c));
      return [...prev, { key, itemId: i.itemId, unitId: i.unitId, name: i.name, unit: i.unit, price: i.price, quantity: 1, discount: 0, total: i.price }];
    });
  };
  const setQty = (key: string, quantity: number) =>
    setCart((prev) =>
      prev.map((c) => {
        if (c.key !== key) return c;
        const discount = Math.min(c.discount, c.price * quantity);
        return { ...c, quantity, discount, total: money(c.price * quantity - discount) };
      }),
    );
  const setDiscount = (key: string, discount: number) => setCart((prev) => prev.map((c) => (c.key === key ? { ...c, discount, total: money(c.price * c.quantity - discount) } : c)));
  const remove = (key: string) => setCart((prev) => prev.filter((c) => c.key !== key));

  // Prices can change on the stand while a cart is open: always use the current price.
  useEffect(() => {
    if (!catalog) return;
    setCart((prev) => {
      let changed = false;
      const next = prev
        .filter((c) => byKey.has(c.key))
        .map((c) => {
          const p = byKey.get(c.key)!.price;
          if (p === c.price) return c;
          changed = true;
          return { ...c, price: p, total: money(p * c.quantity - Math.min(c.discount, p * c.quantity)) };
        });
      return changed || next.length !== prev.length ? next : prev;
    });
  }, [catalog, byKey]);

  const total = cart.reduce((a, c) => a + c.total, 0);
  const lines: CartLine[] = cart.map((c) => ({ key: c.key, name: c.name, price: c.price, quantity: c.quantity, discount: c.discount, total: c.total, unitAbr: c.unit, available: byKey.get(c.key)?.qty }));
  const inCart = Object.fromEntries(cart.map((c) => [c.key, c.quantity]));
  const over = cart.find((c) => c.quantity > (byKey.get(c.key)?.qty ?? 0));

  const finished = (sale: ExpoSale) => {
    // Render the receipt for this sale first, then print it.
    flushSync(() => setLastSale(sale));
    print();
    setCheckout(false);
    setCart([]);
    setDone(sale);
    void reload();
  };

  const current = tills?.find((t) => t.id === exhibitionId);
  const title = catalog?.exhibition.name ?? current?.name ?? "Exhibition POS";

  if (!loadingTills && tills && tills.length === 0)
    return (
      <div className="mx-auto max-w-xl pt-10">
        <EmptyState
          icon={<FiFlag className="h-5 w-5" />}
          title="No exhibition is open for you"
          message="An exhibition must be open, and you must be on its team, to sell here."
          action={
            <div className="flex gap-2">
              <Button variant="secondary" icon={<FiRefreshCw aria-hidden="true" />} onClick={() => void reloadTills()}>
                Check again
              </Button>
              <Link to="/exhibitions" className="inline-flex h-11 items-center rounded-lg bg-brand px-4 text-sm font-medium text-white no-underline">
                Go to exhibitions
              </Link>
            </div>
          }
        />
      </div>
    );

  return (
    <>
      <PosShell
        title={title}
        subtitle={
          catalog ? (
            <span className="inline-flex items-center gap-1">
              <FiMapPin aria-hidden="true" /> {catalog.exhibition.location}
              {catalog.exhibition.boothNumber ? ` · Stand ${catalog.exhibition.boothNumber}` : ""} · selling from {catalog.store.name}
            </span>
          ) : (
            "Loading…"
          )
        }
        actions={
          <>
            {lastSale && (
              <Button size="sm" variant="ghost" icon={<FiPrinter aria-hidden="true" />} onClick={() => print()} title={`Reprint ${lastSale.receiptNumber}`}>
                Last receipt
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={<FiRefreshCw aria-hidden="true" />} onClick={() => void reload()} aria-label="Refresh stock" />
            {(tills?.length ?? 0) > 1 && (
              <Button size="sm" variant="secondary" onClick={() => setPicking(true)}>
                Change
              </Button>
            )}
            {exhibitionId && (
              <Link to={`/exhibitions/${exhibitionId}`} className="hidden h-9 items-center rounded-lg px-3 text-[13px] font-medium text-brand-text no-underline hover:bg-subtle sm:inline-flex">
                Manage
              </Link>
            )}
          </>
        }
        catalog={<CatalogGrid items={items} loading={loading} onAdd={add} inCart={inCart} emptyText="No stock at the stand. Move stock in from the exhibition's Store page." />}
        cart={(close) => (
          <CartPanel
            lines={lines}
            total={total}
            decimals
            onQuantity={setQty}
            onDiscount={setDiscount}
            onRemove={remove}
            onClear={() => setCart([])}
            onCheckout={() => {
              if (over) return toast.error(`Only ${byKey.get(over.key)?.qty ?? 0} ${over.unit} of ${over.name} at the stand`);
              close?.();
              setCheckout(true);
            }}
            onClose={close}
          />
        )}
        cartCount={cart.length}
        cartTotal={total}
      />

      {picking && tills && tills.length > 0 && (
        <TillPicker
          tills={tills}
          current={exhibitionId ?? undefined}
          onPick={(id) => {
            setExhibitionId(id);
            setPicking(false);
          }}
          onClose={exhibitionId ? () => setPicking(false) : undefined}
        />
      )}

      {exhibitionId && <CheckoutModal open={checkout} exhibitionId={exhibitionId} lines={cart} total={total} onClose={() => setCheckout(false)} onDone={finished} />}

      <Modal
        open={!!done}
        onClose={() => setDone(null)}
        size="sm"
        title={
          <span className="flex items-center gap-2">
            <FiCheckCircle aria-hidden="true" className="text-[#1E7B43]" /> Sale saved
          </span>
        }
        footer={
          <>
            <Button variant="secondary" icon={<FiPrinter aria-hidden="true" />} onClick={() => print()}>
              Print again
            </Button>
            <Button onClick={() => setDone(null)} data-autofocus>
              Next customer
            </Button>
          </>
        }
      >
        {done && (
          <div className="text-center">
            <p className="m-0 text-sm text-brand-muted">Receipt number</p>
            <p className="m-0 mt-1 font-mono text-2xl font-semibold text-brand-ink">{done.receiptNumber}</p>
            <p className="m-0 mt-3 text-sm text-ink-soft">
              {ugx(done.total)} · {done.customer?.name ?? "Walk-in customer"}
              {done.balance > 0 ? ` · ${ugx(done.balance)} owed` : ""}
            </p>
          </div>
        )}
      </Modal>

      <div style={{ display: "none" }}>
        <div ref={receiptRef}>{lastSale && <ExpoReceipt sale={lastSale} />}</div>
      </div>
    </>
  );
};

export default ExhibitionPOS;
