import Receipt from "../../custom/receipt/Receipt";
import type { ExpoSale } from "./api";

/** Printable receipt for an exhibition sale (thermal paper). */
const ExpoReceipt = ({ sale, copy }: { sale: ExpoSale; copy?: boolean }) => {
  const methods = [...new Set(sale.payments.map((p) => p.label))];
  return (
    <Receipt
      title="Exhibition receipt"
      subtitle={[sale.exhibition?.name, sale.exhibition?.location, sale.exhibition?.boothNumber ? `Stand ${sale.exhibition.boothNumber}` : null].filter(Boolean).join(" · ") || undefined}
      receiptNumber={sale.receiptNumber}
      date={sale.createdAt}
      client={sale.customer?.name ?? "Walk-in customer"}
      lines={sale.lines.map((l, i) => ({ id: `${l.itemId}-${l.unitId}-${i}`, name: l.unit ? `${l.name} (${l.unit})` : l.name, price: l.price, quantity: l.quantity, discount: l.discount }))}
      total={sale.total}
      paid={sale.paid}
      balance={sale.balance}
      status={sale.status}
      paymentMethod={methods.length ? methods.join(" + ") : "On credit"}
      transactionId={sale.payments.map((p) => p.reference).filter(Boolean).join(", ") || undefined}
      servedBy={sale.servedBy?.name}
      stamp={sale.voided ? "VOID" : copy ? "COPY" : undefined}
    />
  );
};

export default ExpoReceipt;
