import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "@/hooks/useSession";
import { withoutComment } from "@/lib/matchup-voting";
import { queryKeys } from "@/lib/queryKeys";
import { bracketService, type MatchupResult, type MatchupVotingView } from "@/services";

/**
 * Removing voters' comments from a matchup, for the pages that show them.
 *
 * `canRemove` is true only once the server has said that the visitor created
 * the bracket. `status` is the text for screen readers, for a live region that
 * stays on the page. `remove` rejects when the comment couldn't be removed.
 */
export function useCommentRemoval(bracketId: string, matchupId: string) {
  const queryClient = useQueryClient();
  const { session } = useSession();
  const [status, setStatus] = useState("");

  const userId = session?.user.id;
  const { data: isOwner } = useQuery({
    queryKey: queryKeys.bracketOwner(bracketId, userId),
    queryFn: async () => (await bracketService.get(bracketId)).viewerIsOwner,
    enabled: userId !== undefined,
    // A bracket never changes hands, so only a "no" is worth asking again: the
    // server also says it when it couldn't verify the sign-in.
    staleTime: (query) => (query.state.data === true ? Infinity : 0),
  });

  async function remove(commentId: string) {
    setStatus("");
    await bracketService.removeComment(bracketId, matchupId, commentId);

    const voting = queryKeys.matchup(bracketId, matchupId);
    const result = queryKeys.matchupResult(bracketId, matchupId);
    // A load that started before the removal would bring the comment back.
    await Promise.all([
      queryClient.cancelQueries({ queryKey: voting }),
      queryClient.cancelQueries({ queryKey: result }),
    ]);
    queryClient.setQueryData<MatchupVotingView>(
      voting,
      (view) => view && withoutComment(view, commentId),
    );
    queryClient.setQueryData<MatchupResult>(
      result,
      (view) => view && withoutComment(view, commentId),
    );
    setStatus("Comment removed.");
    void queryClient.invalidateQueries({ queryKey: voting });
    void queryClient.invalidateQueries({ queryKey: result });
  }

  return { canRemove: userId !== undefined && isOwner === true, remove, status };
}
