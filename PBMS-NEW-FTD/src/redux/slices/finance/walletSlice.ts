import { makeListSlice } from "../listSlice";
import type { IWallet } from "../../types/finance";

const slice = makeListSlice<IWallet>("wallet");

export const { fetchDataStart, fetchDataSuccess, fetchDataFailure, upsertOne, removeOne } = slice.actions;
export default slice.reducer;
