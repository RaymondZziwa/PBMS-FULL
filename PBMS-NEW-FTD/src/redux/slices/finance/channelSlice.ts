import { makeListSlice } from "../listSlice";
import type { IChannel } from "../../types/finance";

const slice = makeListSlice<IChannel>("channel");

export const { fetchDataStart, fetchDataSuccess, fetchDataFailure, upsertOne, removeOne } = slice.actions;
export default slice.reducer;
