import { transport } from "./transport";
import type {
  AddItemInput,
  Bracket,
  BracketDetail,
  BracketItem,
  BracketWithRounds,
  CreateBracketRequest,
  UpdateRoundDurationRequest,
  UpdateScheduleRequest,
  UpsertItemInput,
} from "./types";

/** Creator-owned bracket management. Everything here except `get` needs a session. */
export const bracketService = {
  listMine: (): Promise<BracketWithRounds[]> => transport.listMyBrackets(),
  create: (input: CreateBracketRequest): Promise<Bracket> => transport.createBracket(input),
  /** The bracket as anyone sees it. Doesn't wait for the sign-in; see `isOwner`. */
  get: (bracketId: string): Promise<BracketDetail> => transport.getBracket(bracketId),
  /** Whether the signed-in user created the bracket. */
  isOwner: async (bracketId: string): Promise<boolean> =>
    (await transport.getBracket(bracketId, { asCaller: true })).viewerIsOwner,
  listItems: (bracketId: string): Promise<BracketItem[]> => transport.listItems(bracketId),
  addItem: (bracketId: string, input: AddItemInput): Promise<BracketItem> =>
    transport.addItem(bracketId, input),
  updateItem: (bracketId: string, itemId: string, input: UpsertItemInput): Promise<BracketItem> =>
    transport.updateItem(bracketId, itemId, input),
  removeItem: (bracketId: string, itemId: string): Promise<void> =>
    transport.removeItem(bracketId, itemId),
  updateRoundDuration: (bracketId: string, input: UpdateRoundDurationRequest): Promise<Bracket> =>
    transport.updateRoundDuration(bracketId, input),
  updateSchedule: (bracketId: string, input: UpdateScheduleRequest): Promise<Bracket> =>
    transport.updateSchedule(bracketId, input),
  publish: (bracketId: string): Promise<Bracket> => transport.publish(bracketId),
  removeComment: (bracketId: string, matchupId: string, commentId: string): Promise<void> =>
    transport.removeComment(bracketId, matchupId, commentId),
};
