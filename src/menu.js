/**
 * Menu helpers kept free of DOM so shop gating can be unit-tested.
 */

/**
 * Shop opens from lobby / round-over menus, never mid-match.
 * The lobby idle demo keeps `game.running` true, so lobbyIdle must count as menu.
 * @param {{ running?: boolean, lobbyIdle?: boolean }} game
 */
export function canOpenShop(game) {
  if (!game) return false;
  if (game.lobbyIdle) return true;
  return !game.running;
}
