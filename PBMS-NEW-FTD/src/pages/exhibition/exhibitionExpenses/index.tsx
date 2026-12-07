import ExhibitionPicker from "../ExhibitionPicker";
import ExpensesTab from "../workspace/ExpensesTab";

/** Expenses for one exhibition at a time (every expense belongs to an exhibition). */
const ExhibitionExpensesManagement = () => (
  <ExhibitionPicker title="Exhibition expenses" description="Every expense belongs to an exhibition. Choose one to see and record what it cost.">
    {(e) => <ExpensesTab exhibitionId={e.id} closed={e.status === "CLOSED"} onChanged={() => undefined} />}
  </ExhibitionPicker>
);

export default ExhibitionExpensesManagement;
