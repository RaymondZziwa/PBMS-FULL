import * as actions from "../../redux/slices/finance/channelSlice";
import { ChannelEndpoints } from "../../endpoints/finance/FinanceEndpoints";
import type { IChannel } from "../../redux/types/finance";
import type { RootState } from "../../redux/store";
import { useListResource } from "../humanResource/useListResource";

const select = (state: RootState) => state.channel;

/** Bank accounts and mobile money numbers wallets can pay out to. */
const useChannels = () => useListResource<IChannel>(ChannelEndpoints.listChannels, select, actions);

export default useChannels;
