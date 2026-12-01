import { useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/errors";
import { authHeaders, client, idempotencyKey, unwrap } from "../api/client";
import { useWorkspace } from "../app/workspace";
import { keys } from "./queries";

/**
 * What an admin can do to one player from the Players screen. Players never use the
 * dashboard, so these are management actions: each calls an admin route under the
 * environment you own, with your dashboard token and an Idempotency-Key. The
 * server runs the same code the game would (balances cannot go below zero, a goal pays
 * once), so the rules cannot differ between the game and the dashboard.
 *
 * Every action goes through the workspace runner (busy state, error notice) and then
 * refreshes everything scoped to this environment: the player's tabs, the directory's
 * level column and the claim statistics.
 */
export function usePlayerActions(playerId: string) {
  const w = useWorkspace();
  const queryClient = useQueryClient();
  // Keys of actions whose outcome is still unknown (see `act`); they outlive re-renders.
  const pendingKeys = useRef(new Map<string, string>());
  const { token, project, environment, run, notify } = w;
  const projectId = project.id;
  const envId = environment.id;

  return useMemo(() => {
    const base = { headers: authHeaders({ token }) };
    const path = { projectId, envId, playerId };
    /**
     * Runs one action, refreshes what it changed and reports the message it returns.
     * Resolves true when the server accepted it.
     * `operation` names the action and its arguments: the Idempotency-Key is kept per
     * operation until the outcome is known. If a request times out or the proxy answers
     * 5xx, the grant may have committed anyway, so the operator's retry sends the same
     * key and the server replays the stored result instead of paying twice. Any answer
     * the server gave on purpose (success or a 4xx refusal) ends the operation.
     */
    const act = async (operation: unknown[], work: (header: () => { "Idempotency-Key": string }) => Promise<string>): Promise<boolean> => {
      let ok = false;
      await run(async () => {
        const id = JSON.stringify([playerId, ...operation]);
        const key = pendingKeys.current.get(id) ?? idempotencyKey();
        pendingKeys.current.set(id, key);
        try {
          const message = await work(() => ({ "Idempotency-Key": key }));
          pendingKeys.current.delete(id);
          ok = true;
          notify({ kind: "success", message });
        } catch (error) {
          if (error instanceof ApiError && error.status < 500) pendingKeys.current.delete(id);
          throw error;
        } finally {
          await queryClient.invalidateQueries({ queryKey: keys.scope(projectId, envId) });
        }
      });
      return ok;
    };
    const reason = (text?: string) => text?.trim() || "dashboard";

    return {
      grantItem: (itemKey: string, quantity: number, why?: string) => act(["grantItem", itemKey, quantity, why], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/items/grant", { ...base, params: { path, header: header() }, body: { item_key: itemKey, quantity, reason: reason(why) } }), token);
        return `Granted ${quantity} × ${itemKey}.`;
      }),
      consumeItem: (itemKey: string, quantity: number) => act(["consumeItem", itemKey, quantity], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/inventory/consume", { ...base, params: { path, header: header() }, body: { item_key: itemKey, quantity, reason: "dashboard" } }), token);
        return `Consumed ${quantity} × ${itemKey}.`;
      }),
      equipItem: (itemKey: string, slot: string) => act(["equipItem", itemKey, slot], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/inventory/equip", { ...base, params: { path, header: header() }, body: { item_key: itemKey, slot } }), token);
        return `Equipped ${itemKey} in ${slot}.`;
      }),
      unequipSlot: (slot: string) => act(["unequipSlot", slot], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/inventory/unequip", { ...base, params: { path, header: header() }, body: { slot } }), token);
        return `Emptied the ${slot} slot.`;
      }),
      credit: (currencyKey: string, amount: number, why?: string) => act(["credit", currencyKey, amount, why], async (header) => {
        const result = await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/currency/credit", { ...base, params: { path, header: header() }, body: { currency_key: currencyKey, amount, reason: reason(why) } }), token);
        return `Credited ${amount} ${currencyKey}. Balance: ${result.balance}.`;
      }),
      spend: (currencyKey: string, amount: number, why?: string) => act(["spend", currencyKey, amount, why], async (header) => {
        const result = await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/currency/spend", { ...base, params: { path, header: header() }, body: { currency_key: currencyKey, amount, reason: reason(why) } }), token);
        return `Deducted ${amount} ${currencyKey}. Balance: ${result.balance}.`;
      }),
      awardXP: (amount: number, why?: string) => act(["awardXP", amount, why], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/xp/award", { ...base, params: { path, header: header() }, body: { amount, reason: reason(why) } }), token);
        return `Awarded ${amount} XP.`;
      }),
      submitScore: (leaderboardKey: string, score: number) => act(["submitScore", leaderboardKey, score], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/leaderboards/{key}/scores", { ...base, params: { path: { ...path, key: leaderboardKey }, header: header() }, body: { score } }), token);
        return `Submitted ${score} to ${leaderboardKey}. The leaderboard keeps the player's best score.`;
      }),
      incrementStat: (statKey: string, amount: number, why?: string) => act(["incrementStat", statKey, amount, why], async (header) => {
        const result = await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/stats/{statKey}/increment", { ...base, params: { path: { ...path, statKey }, header: header() }, body: { amount, reason: reason(why) } }), token);
        return `${statKey} is now ${result.value}.`;
      }),
      setFlag: (flagKey: string, why?: string) => act(["setFlag", flagKey, why], async (header) => {
        const result = await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/flags/{flagKey}/set", { ...base, params: { path: { ...path, flagKey }, header: header() }, body: { reason: reason(why) } }), token);
        return result.newly_set ? `Set ${flagKey}.` : `${flagKey} was already set; flags are set-only.`;
      }),
      claimAchievement: (key: string) => act(["claimAchievement", key], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/achievements/{key}/claim", { ...base, params: { path: { ...path, key }, header: header() } }), token);
        return `Claimed ${key}; its rewards were paid.`;
      }),
      acceptQuest: (key: string) => act(["acceptQuest", key], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/quests/{key}/accept", { ...base, params: { path: { ...path, key }, header: header() } }), token);
        return `Accepted ${key}.`;
      }),
      abandonQuest: (key: string) => act(["abandonQuest", key], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/quests/{key}/abandon", { ...base, params: { path: { ...path, key }, header: header() } }), token);
        return `Abandoned ${key}. Rewards already claimed are kept.`;
      }),
      claimQuest: (key: string) => act(["claimQuest", key], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/quests/{key}/claim", { ...base, params: { path: { ...path, key }, header: header() } }), token);
        return `Claimed the earned rewards of ${key}.`;
      }),
      // Saves: the write sends the version that was read, so the admin never overwrites a
      // save the game wrote in the meantime (the server answers 409 SAVE_VERSION_CONFLICT).
      putSave: (slot: string, data: unknown, expectedVersion: number) => act(["putSave", slot, data, expectedVersion], async (header) => {
        const result = await unwrap(client.PUT("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/saves/{slot}", { ...base, params: { path: { ...path, slot }, header: header() }, body: { data, expected_version: expectedVersion } }), token);
        return `Saved ${slot} (version ${result.version}).`;
      }),
      deleteSave: (slot: string, expectedVersion: number) => act(["deleteSave", slot, expectedVersion], async (header) => {
        await unwrap(client.DELETE("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/saves/{slot}", { ...base, params: { path: { ...path, slot }, query: { expected_version: expectedVersion }, header: header() } }), token);
        return `Deleted the ${slot} save.`;
      }),
      // Bans are dashboard-only: they are not a game action, but they live here with the
      // other player actions so every change to a player goes through one place.
      banPlayer: (reason: string, expiresAt: string | null) => act(["banPlayer", reason, expiresAt], async (header) => {
        const result = await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/ban", { ...base, params: { path, header: header() }, body: { reason, expires_at: expiresAt } }), token);
        const until = result.ban.expires_at ? `until ${new Date(result.ban.expires_at).toLocaleString()}` : "permanently";
        return `Banned ${until}; ${result.sessions_revoked} session(s) signed out.`;
      }),
      liftBan: (note: string) => act(["liftBan", note], async (header) => {
        await unwrap(client.POST("/v1/projects/{projectId}/environments/{envId}/players/{playerId}/ban/lift", { ...base, params: { path, header: header() }, body: { note: note.trim() } }), token);
        return "Lifted the ban. The player can sign in again.";
      }),
    };
  }, [token, projectId, envId, playerId, run, notify, queryClient]);
}
