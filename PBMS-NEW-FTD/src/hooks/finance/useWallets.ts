import * as actions from "../../redux/slices/finance/walletSlice";
import { WalletEndpoints } from "../../endpoints/finance/FinanceEndpoints";
import type { IWallet } from "../../redux/types/finance";
import type { RootState } from "../../redux/store";
import { useListResource } from "../humanResource/useListResource";

const select = (state: RootState) => state.wallet;

/** Internal wallets (sales, tickets, club…), shared across screens. */
const useWallets = () => useListResource<IWallet>(WalletEndpoints.listWallets, select, actions);

export default useWallets;
