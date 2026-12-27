import type Phaser from 'phaser';
import { sound } from '../audio/sound';

// The rocket climbs away on a trail of smoke while the view fades to black.
export function blastOff(scene: Phaser.Scene, rocket: Phaser.GameObjects.Image, done: () => void): void {
  const smoke = scene.add
    .particles(0, 0, 'puff', {
      emitting: false,
      lifespan: { min: 500, max: 1100 },
      speedX: { min: -70, max: 70 },
      speedY: { min: 30, max: 130 },
      scale: { start: 1.4, end: 5 },
      alpha: { start: 0.9, end: 0 },
      color: [0xfff2a8, 0xffa13b, 0xd8d8d8, 0x9a9a9a],
    })
    .setDepth(2);
  sound.rocket();
  scene.cameras.main.shake(1200, 0.003);
  const climb = scene.tweens.add({
    targets: rocket,
    y: rocket.y - 600,
    duration: 2200,
    ease: 'Cubic.easeIn',
    onUpdate: () => smoke.emitParticleAt(rocket.x, rocket.y - 6, 3),
  });
  scene.time.delayedCall(1500, () => {
    const cam = scene.cameras.main;
    cam.once('camerafadeoutcomplete', () => {
      climb.remove();
      smoke.destroy();
      done();
    });
    cam.fadeOut(700);
  });
}
