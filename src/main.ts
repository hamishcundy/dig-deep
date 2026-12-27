import '@fontsource/jersey-10/latin-400.css';
import Phaser from 'phaser';
import { initAnalytics } from './analytics';
import { initPwa } from './pwa';
import { GameScene } from './scenes/GameScene';
import { SpaceScene } from './scenes/SpaceScene';
import { UIScene } from './scenes/UIScene';

async function start(): Promise<void> {
  initPwa(); // early, so the browser's install offer isn't missed
  initAnalytics(); // before Phaser, so it sees the tab hide before the game pauses
  // Phaser draws text to canvas, so the font must be loaded before any text is made.
  try {
    await document.fonts.load('16px "Jersey 10"');
  } catch {
    // fall back to the default font
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    backgroundColor: '#000000',
    pixelArt: true,
    scale: {
      mode: Phaser.Scale.RESIZE,
      width: '100%',
      height: '100%',
    },
    scene: [GameScene, SpaceScene, UIScene], // drawn in this order
    // ?timer in dev drives the loop with setTimeout, so it keeps running in a hidden/background tab.
    fps: { forceSetTimeOut: import.meta.env.DEV && new URLSearchParams(location.search).has('timer') },
  });

  // An installed app on iPhone starts at the full screen height, then shrinks to fit
  // under the status bar. If that happens while Phaser is resizing, it notes the new
  // size but never applies it, and the bottom of the game stays off the screen.
  game.events.on(Phaser.Core.Events.PRE_STEP, () => {
    if (window.scrollY) window.scrollTo(0, 0); // turning the phone back upright leaves the page scrolled, so taps land off target
    const { parentSize, gameSize } = game.scale;
    if (Math.floor(parentSize.width) !== Math.floor(gameSize.width) || Math.floor(parentSize.height) !== Math.floor(gameSize.height)) game.scale.refresh();
  });

  // Handy for poking at the game from the browser console during development.
  if (import.meta.env.DEV) (window as unknown as { game: Phaser.Game }).game = game;
}

start();
