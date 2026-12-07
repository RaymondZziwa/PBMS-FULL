import ExhibitionPicker from "../ExhibitionPicker";
import StoreTab from "../workspace/StoreTab";

/** Each exhibition's own store: stock moved in from main stores, sold, counted and returned. */
const ExpoStockMovementRecords = () => (
  <ExhibitionPicker title="Exhibition stock" description="Each exhibition has its own store. Move stock in from a main store, count it, set prices and send back what's left.">
    {(e) => <StoreTab exhibitionId={e.id} closed={e.status === "CLOSED"} onChanged={() => undefined} />}
  </ExhibitionPicker>
);

export default ExpoStockMovementRecords;
