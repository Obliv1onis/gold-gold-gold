import { ReelAnimationEngine } from '../core/reel-animation-engine.js';
import { MusicKitPlayer }      from '../feature/music-kit-player.js';
import { CapsuleRevealUI }     from './capsule-reveal-ui.js';
import { HudAppShell }         from './hud-app-shell.js';
import { RevealUI }            from './reveal-ui.js';
import { TerminalUI }          from './terminal-ui.js';

let _skipPending = false;

/**
 * Global Escape handling: skip the opening animation, otherwise close the
 * topmost popup, otherwise go back one page.
 */
export const EscapeKey = {
  init() {
    document.addEventListener('keydown', _onKeydown);
  },

  /**
   * Starts an opening after its intro transition, honouring an Escape press
   * made during that transition, before the reel itself was spinning.
   * @param {() => Promise<void>} transition
   * @param {() => void} open
   */
  async runOpening(transition, open) {
    _skipPending = false;
    await transition();
    open();
    if (_skipPending) ReelAnimationEngine.skip();
    _skipPending = false;
  },
};

function _onKeydown(event) {
  // Ignore auto-repeat so holding Escape cannot skip and then leave the page.
  if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented) return;

  if (MusicKitPlayer.activeName) return MusicKitPlayer.close();
  if (HudAppShell.closePopups()) return;
  if (RevealUI.isVisible) return RevealUI.hide();
  if (CapsuleRevealUI.isVisible) return CapsuleRevealUI.hide();
  if (TerminalUI.isVisible) return TerminalUI.dismissBlocked();
  if (ReelAnimationEngine.skip()) return;
  if (HudAppShell.isAnimating) {
    _skipPending = true;
    return;
  }

  const field = event.target;
  if (field instanceof HTMLInputElement && field.type === 'search' && field.value) {
    event.preventDefault();
    field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  HudAppShell.goBack();
}
