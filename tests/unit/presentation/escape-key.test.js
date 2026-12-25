import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  reel: { skip: vi.fn() },
  music: { activeName: null, close: vi.fn() },
  capsuleReveal: { isVisible: false, hide: vi.fn() },
  reveal: { isVisible: false, hide: vi.fn() },
  terminal: { isVisible: false, dismissBlocked: vi.fn() },
  hud: { isAnimating: false, closePopups: vi.fn(), goBack: vi.fn() },
}));
vi.mock('../../../src/core/reel-animation-engine.js', () => ({ ReelAnimationEngine: mocks.reel }));
vi.mock('../../../src/feature/music-kit-player.js', () => ({ MusicKitPlayer: mocks.music }));
vi.mock('../../../src/presentation/capsule-reveal-ui.js', () => ({ CapsuleRevealUI: mocks.capsuleReveal }));
vi.mock('../../../src/presentation/reveal-ui.js', () => ({ RevealUI: mocks.reveal }));
vi.mock('../../../src/presentation/terminal-ui.js', () => ({ TerminalUI: mocks.terminal }));
vi.mock('../../../src/presentation/hud-app-shell.js', () => ({ HudAppShell: mocks.hud }));

import { EscapeKey } from '../../../src/presentation/escape-key.js';

const press = (target = document.body, options = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...options }));

beforeAll(() => EscapeKey.init());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.reel.skip.mockReturnValue(false);
  mocks.hud.closePopups.mockReturnValue(false);
  mocks.hud.isAnimating = false;
  mocks.reveal.isVisible = false;
  mocks.terminal.isVisible = false;
});

describe('EscapeKey', () => {
  it('goes back when nothing else is open', () => {
    press();
    expect(mocks.hud.goBack).toHaveBeenCalledOnce();
  });

  it('skips the reel instead of going back', () => {
    mocks.reel.skip.mockReturnValue(true);
    press();
    expect(mocks.hud.goBack).not.toHaveBeenCalled();
  });

  it('remembers a press made before the reel starts spinning', async () => {
    mocks.hud.isAnimating = true;
    const open = vi.fn();
    await EscapeKey.runOpening(async () => press(), () => { mocks.reel.skip.mockClear(); open(); });
    expect(open).toHaveBeenCalledOnce();
    expect(mocks.reel.skip).toHaveBeenCalledOnce();

    await EscapeKey.runOpening(async () => {}, () => mocks.reel.skip.mockClear());
    expect(mocks.reel.skip).not.toHaveBeenCalled();
  });

  it('closes the reveal, and never leaves a paid terminal offer', () => {
    mocks.reveal.isVisible = true;
    press();
    expect(mocks.reveal.hide).toHaveBeenCalledOnce();
    mocks.reveal.isVisible = false;
    mocks.terminal.isVisible = true;
    press();
    expect(mocks.hud.goBack).not.toHaveBeenCalled();
  });

  it('ignores auto-repeat while the key is held', () => {
    press(document.body, { repeat: true });
    expect(mocks.hud.goBack).not.toHaveBeenCalled();
  });

  it('clears a filled search box before going back', () => {
    const input = Object.assign(document.createElement('input'), { type: 'search', value: 'awp' });
    document.body.appendChild(input);
    press(input);
    expect(input.value).toBe('');
    expect(mocks.hud.goBack).not.toHaveBeenCalled();
    press(input);
    expect(mocks.hud.goBack).toHaveBeenCalledOnce();
    input.remove();
  });
});
