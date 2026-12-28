import Phaser from 'phaser';
import { sound } from '../audio/sound';
import { position, setStateSource, surfaceStop, track } from '../analytics';
import { Gorlab } from '../boss/Gorlab';
import { Guams, type GuamsBlast } from '../boss/Guams';
import { LINES, SPEECH_COLOR, TIP_COLOR, TIPS } from '../boss/guamsLines';
import { BUILDINGS, DYNAMITE_RADIUS, EARTHQUAKE, FALL, FUEL, GORLAB, GUAMS, KITS_PER_FIGHT, METRES_PER_TILE, ORES, PHYSICS, ROCKET_PAD, SKY, SPAWN_COL, TILE, VIEW, WORLD, type BuildingDef, type ItemKey } from '../config';
import { PodStats } from '../game/PodStats';
import { keepLastGood, replaceGame } from '../game/backup';
import { loadProgress, saveProgress, type Progress } from '../game/progress';
import { refill } from '../game/refill';
import { isSaving, loadSave, stopSaving, writeSave, type SaveData } from '../game/save';
import { clearSpot, loadSpot, writeSpot, type Spot } from '../game/spot';
import { Controls } from '../input/Controls';
import { Pod, type DugTile, type Stick } from '../pod/Pod';
import { blastOff } from '../space/blastOff';
import type { SpaceState } from '../space/Field';
import { makeRocket } from '../space/spaceArt';
import { World, type Cavern } from '../world/World';
import { Tile, isDrillable, isOre, isSky, isSolid, oreIndex } from '../world/tiles';
import { Darkness } from './Darkness';
import { GorlabView } from './GorlabView';
import { GuamsView } from './GuamsView';
import type { Alarm, Level } from './Level';
import { LockView } from './LockView';
import { PodView } from './PodView';
import { SkyEffects } from './SkyEffects';
import type { SpaceScene } from './SpaceScene';
import { Surface } from './Surface';
import { Terrain } from './Terrain';
import { makeTextures } from './textures';
import type { UIScene } from './UIScene';

const PAD_STOP_SPEED = 1.5; // tiles/s; slower than this on a pad opens the building
const NO_INPUT = { x: 0, y: 0 };

type Mode = 'title' | 'play' | 'menu' | 'dead';

// What we roll back to when the pod is lost: the last time it stood on the surface.
interface Snapshot {
  cells: Uint8Array;
  stats: PodStats;
  col: number;
}

// A boss fight, from when the pod is in with him until it's over or the pod gets out.
interface Fight {
  boss: 'gorlab' | 'guams';
  hits: number; // his wounds when it began: losing the pod puts them back
  door: Snapshot & { x: number; y: number }; // the pod when it began, for trying again
  wall: LockView | null; // shuts the way out; null once the dynamite has run out
  kits: number; // repair kits used
}

export class GameScene extends Phaser.Scene implements Level {
  world!: World;
  pod!: Pod;
  stats!: PodStats;
  private mode: Mode = 'title'; // frozen behind the title screen until Play
  private surface!: Surface;
  private terrain!: Terrain;
  private podView!: PodView;
  private darkness!: Darkness;
  private controls!: Controls;
  private ui!: UIScene;
  private snapshot!: Snapshot;
  private wasAtSurface = true;
  private usedPad: Pad | null = null;
  fuelMark = 0; // litres to get home with a margin; drawn as a tick on the fuel gauge
  fuelState: Alarm = 'ok';
  private braking = false; // landing thrusters firing
  progress!: Progress;
  space: SpaceScene | null = null; // set while the pod is in space and this scene sleeps
  spaceState: SpaceState | null = null; // the asteroid field at the last stop there; null until the first flight
  private rocket: Phaser.GameObjects.Image | null = null; // on its pad once Guams is beaten
  private gorlab: Gorlab | null = null; // null once defeated
  private gorlabView: GorlabView | null = null;
  private guams: Guams | null = null; // null once defeated
  private guamsView: GuamsView | null = null;
  private inLair = false; // the pod is up in Guams' lair
  private armourHits = 0; // dynamite that bounced off Guams this session, for tips
  private baseZoom = 1;
  private wentUnderground = false; // left the surface (down, or up into the sky) since the last stop, for counting trips
  private hurtFxAt = 0; // last time damage flashed and clanked, so steady burns don't spam
  private sky!: SkyEffects;
  private fight: Fight | null = null;
  midTrip = false; // this session began where the player left off, not at a stop

  constructor() {
    super('game');
  }

  create(): void {
    makeTextures(this);
    // Resume the saved game unless the URL asks for a specific world.
    const urlSeed = readUrlSeed() ?? (DEV_SPACE ? 1 : null);
    const loaded = urlSeed === null ? loadSave() : null;
    const failed = loaded === 'failed';
    const save = failed ? null : loaded;
    // Never write over a save that won't open, or over the player's own game with a world from the URL.
    if (failed || urlSeed !== null) stopSaving();
    this.world = new World(save?.seed ?? urlSeed ?? Math.floor(Math.random() * 1e9));
    // A save from before the sky opened up has fewer rows: its cells line up with the
    // bottom of the world, and the new sky stays as generated.
    const resumed = save !== null;
    if (resumed) this.loadCells(save);
    const spot = resumed ? loadSpot(save) : null;
    this.progress = loadProgress(this.world.seed);
    if (spot?.wounds) Object.assign(this.progress, spot.wounds);
    if (DEV_SPACE) this.progress.gorlabDefeated = this.progress.guamsDefeated = true;
    if (this.progress.gorlabDefeated) this.world.openSky();
    if (this.progress.guamsDefeated) this.world.addRocketPad();
    this.stats = resumed ? save.stats : new PodStats();
    if (DEV_GROB) {
      Object.assign(this.stats, { levels: { ...this.stats.levels, drill: 5, hull: 5, engine: 5, fuel: 5, cargo: 5, slots: 4, air: 3, shield: 2 } });
      Object.assign(this.stats, { money: 600000, fuel: this.stats.fuelCapacity, hull: this.stats.maxHull, items: Array(5).fill('dynamite') });
    } else if (DEV_SPACE) {
      Object.assign(this.stats, { money: 600000, levels: { ...this.stats.levels, drill: 5, hull: 5, engine: 5, fuel: 5, cargo: 5, slots: 3 } });
      Object.assign(this.stats, { fuel: this.stats.fuelCapacity, hull: this.stats.maxHull, items: ['dynamite', 'teleport'] });
    }
    this.spaceState = save?.space ?? null;
    this.stats.skyOpen = this.progress.gorlabDefeated;
    console.log(`seed ${this.world.seed} (add ?seed=${this.world.seed} to the URL to replay this world)`);

    const { cols, rows, surfaceRow } = this.world;
    this.surface = new Surface(this, this.world);
    if (this.progress.guamsDefeated) this.placeRocket();

    this.terrain = new Terrain(this, this.world);

    this.pod = new Pod(this.world, resumed ? save.col : SPAWN_COL, surfaceRow - 1);
    this.usedPad = this.padAt(this.pod.col); // don't pop a building open on load
    this.podView = new PodView(this, this.pod);
    if (!this.progress.gorlabDefeated) {
      this.gorlab = new Gorlab(this.world.cavern, this.progress.gorlabHits);
      this.gorlabView = new GorlabView(this, this.gorlab);
    }
    if (!this.progress.guamsDefeated) {
      const { guamsHits: hits, guamsStirs: stirs, guamsAwake: awake } = this.progress;
      this.guams = new Guams(this.world, { hits, stirs, awake });
      this.guamsView = new GuamsView(this, this.guams);
    }
    this.darkness = new Darkness(this);
    this.sky = new SkyEffects(this, this.world, this.terrain, this.podView, {
      hurt: (amount) => this.damagePod(amount, 'Caught in a blast'),
      collect: (ore, x, y) => this.collectLoose(ore, x, y),
      exploded: (x, y) => this.onCloudBlast(x, y),
    });
    if (resumed) keepLastGood(); // it opened, so keep a copy before saving over it
    if (save?.inSpace) this.snapshot = this.here(); // stored when the pod next stops
    else this.takeSnapshot();
    const inSpace = (spot?.data ?? save)?.inSpace === true;
    if (spot) this.returnToSpot(spot);

    const cam = this.cameras.main;
    this.fitCameraBounds();
    cam.startFollow(this.podView.sprite, true, 0.15, 0.15);
    this.fitCamera();
    this.scale.on('resize', this.fitCamera, this);

    this.scene.launch('ui');
    this.ui = this.scene.get('ui') as UIScene;
    this.ui.events.once('create', () => {
      this.controls = new Controls(this, this.ui.joystick);
      if (failed) this.ui.showSaveProblem();
      else if (inSpace || DEV_GROB) this.goToSpace(true, spot); // it shows the title once it's ready
      else this.ui.showTitle(resumed);
    });
    // Switching apps on a phone, or closing the game.
    this.game.events.on(Phaser.Core.Events.HIDDEN, () => {
      const level = this.space ?? this;
      level.pause();
      level.keepSpot();
    });
    window.addEventListener('pagehide', () => (this.space ?? this).keepSpot());
    const kept = isSaving(); // now, since starting a new game turns saving off just before the reload
    setStateSource(() => ({ stats: this.stats, progress: this.progress, screen: this.space ? this.space.mode : this.mode, area: this.space && this.space.area, beenToSpace: this.spaceState !== null, kept }));
    track('session_start', { resumed, seeded: urlSeed !== null, mid_trip: this.midTrip, ...(failed ? { save_failed: true } : {}) });
  }

  private loadCells({ cells, lair }: SaveData): void {
    this.world.cells.set(cells, this.world.cells.length - cells.length);
    this.world.carveCavern(); // saves from before Gorlab's cavern existed
    if (!lair) this.world.buildLair(); // saves from before Guams' lair: those rows were empty
  }

  // Carry on from where the player left off. The last stop stays what a lost pod rolls back to.
  private returnToSpot(spot: Spot): void {
    this.midTrip = true;
    this.stats = spot.data.stats;
    this.stats.skyOpen = this.progress.gorlabDefeated;
    if (!spot.data.inSpace) {
      this.loadCells(spot.data);
      if (this.rocket) this.world.addRocketPad();
      this.terrain.redrawAll();
      this.pod.returnTo(spot);
      this.usedPad = this.padAt(this.pod.col);
      this.wasAtSurface = false;
    }
    writeSpot(spot); // loading rewrote the save it belongs to
  }

  // Remember this spot, in case the game doesn't come back from being put away.
  // Mid-fight that's the start of the fight, since a boss's moves aren't kept.
  keepSpot(): void {
    if (this.mode !== 'play' && this.mode !== 'menu') return;
    const { fight, world, pod, progress } = this;
    const { cells, stats, col, x, y } = fight?.door ?? { ...this.here(), ...pod.spot };
    writeSpot({
      data: { seed: world.seed, cells, stats, col, space: this.spaceState, inSpace: false },
      x,
      y,
      ...(fight ? { wounds: fight.boss === 'gorlab' ? { gorlabHits: fight.hits } : { guamsHits: fight.hits, guamsAwake: progress.guamsAwake } } : {}),
    });
  }

  // The camera stops at the pod's ceiling, so the closed-off sky can't be seen.
  private fitCameraBounds(): void {
    const { cols, rows, ceilingRow } = this.world;
    this.cameras.main.setBounds(0, ceilingRow * TILE, cols * TILE, (rows - ceilingRow) * TILE);
  }

  private fitCamera(): void {
    const { width, height } = this.scale;
    this.baseZoom = Math.max(1, Math.min(width, height) / (VIEW.minTilesAcross * TILE));
    this.cameras.main.setZoom(this.baseZoom * (this.inLair ? GUAMS.fightZoom : 1));
  }

  // Zooms out while the pod is in Guams' lair, so he fits on a phone screen.
  private easeZoom(dt: number): void {
    const cam = this.cameras.main;
    const target = this.baseZoom * (this.inLair ? GUAMS.fightZoom : 1);
    if (Math.abs(cam.zoom - target) > 0.001) cam.setZoom(cam.zoom + (target - cam.zoom) * Math.min(1, dt * 2.5));
  }

  update(_time: number, delta: number): void {
    if (!this.controls) return;
    const dt = Math.min(delta / 1000, 0.05);
    if (this.mode === 'play') this.step(dt);
    const d = this.pod.drill;
    const playing = this.mode === 'play';
    this.updateFuelState(playing);
    sound.loops({
      engine: playing && this.pod.thrusting ? Phaser.Math.Clamp(-this.pod.vy / (PHYSICS.maxRise * TILE), 0, 1) : null,
      drill: playing && d ? this.world.depthOf(d.row) / WORLD.depth : null,
      lowFuel: this.fuelState !== 'ok' && this.stats.fuel > 0,
      cough: this.fuelState === 'critical' && this.stats.fuel > 0,
    });
    this.podView.update(dt, this.mode === 'dead', d ? this.terrain.colorAt(d.col, d.row, this.world.get(d.col, d.row)) : 0);
    this.terrain.updateSparkles(dt, this.cameras.main.worldView);
    this.gorlabView?.update(dt);
    this.guamsView?.update(dt);
    this.fight?.wall?.update(dt);
    this.easeZoom(dt);
    this.sky.draw(dt, this.cameras.main.worldView);
    this.surface.update(dt);
    this.darkness.update(dt, this.pod, this.world.depthOf(this.pod.row));
  }

  private step(dt: number): void {
    const { pod, stats, world } = this;
    const power = {
      thrust: this.thrustPower(),
      speed: stats.enginePower,
      drill: stats.drillSpeed,
    };
    // With an empty tank the engine is off: no steering, thrust or new drilling,
    // but the pod keeps its momentum, so it can still coast or fall onto the fuel pad.
    const hadFuel = stats.fuel > 0;
    const stick = hadFuel ? this.controls.read() : NO_INPUT;
    this.updateLandingThrusters(dt, stick, power.thrust);
    const dug = pod.update(dt, stick, power);
    if (dug) this.onDug(dug);
    stats.deepest = Math.max(stats.deepest, world.depthOf(pod.row));
    position(world.seed, world.depthOf(pod.row) * METRES_PER_TILE);
    this.progress.playTime += dt;
    if (pod.row >= world.surfaceRow || pod.row < world.surfaceRow - SKY.lockedRows) this.wentUnderground = true;
    this.updateFight();
    if (this.gorlab && this.updateGorlab(dt)) return; // destroyed by it
    if (this.guams && this.updateGuams(dt)) return; // destroyed by him
    if (pod.poked) this.sky.light(pod.poked.col, pod.poked.row);
    if (pod.bounced) sound.bounce();
    if (this.sky.step(dt, pod)) return; // destroyed by a blast

    stats.fuel = Math.max(0, stats.fuel - (FUEL.idle + (pod.thrusting ? FUEL.thrust : 0) + (pod.drill ? FUEL.drill : 0)) * dt);
    if (this.braking) pod.thrusting = true; // show the flame; the thrusters burn their own fuel
    if (hadFuel && stats.fuel === 0) {
      this.ui.toast('Out of fuel!', 0xff3b3b, 2000);
      sound.sputter();
    }

    const impact = pod.landingSpeed / TILE;
    if (impact > 0) {
      this.podView.landed(impact);
      sound.land(impact);
    }
    if (impact > FALL.safeSpeed) this.shatterCargo(impact);
    if (impact > FALL.safeSpeed && this.damagePod((impact - FALL.safeSpeed) * FALL.damagePerSpeed, 'Hull destroyed')) return;

    const atSurface = pod.grounded && !pod.drill && pod.row === world.surfaceRow - 1;
    if (atSurface && !this.wasAtSurface) {
      if (this.wentUnderground) this.progress.trips++;
      surfaceStop({ cargo_value: stats.cargoValue, cargo_count: stats.cargoCount, fuel: Math.round(stats.fuel), hull: Math.round(stats.hull) });
      this.wentUnderground = false;
      this.takeSnapshot();
    }
    this.wasAtSurface = atSurface;

    // Open a building when the pod stops on its pad (driving across doesn't count).
    // Leave the pad to use it again.
    const pad = atSurface ? this.padAt(pod.col) : null;
    if (!pad) this.usedPad = null;
    else if (pad !== this.usedPad && Math.abs(pod.vx) < PAD_STOP_SPEED * TILE) {
      this.usedPad = pad;
      this.openBuilding(pad);
    }

    // Out of fuel is only over once the pod comes to rest (and hasn't just opened a building).
    if (stats.fuel === 0 && this.mode === 'play' && pod.grounded && !pod.drill && Math.abs(pod.vx) < 0.2 * TILE) {
      this.die('Out of fuel');
    }
  }

  // Low once fuel is below what it takes to get home with a margin; critical once
  // it is below the bare climb. Warnings only show during play.
  private updateFuelState(playing: boolean): void {
    const { stats, pod, world } = this;
    const need = this.fuelToGetHome();
    this.fuelMark = need * FUEL.homeMargin + FUEL.homeBuffer;
    const prev = this.fuelState;
    this.fuelState = !playing || stats.fuel > this.fuelMark ? 'ok' : stats.fuel > need ? 'low' : 'critical';
    if (prev === 'ok' && this.fuelState !== 'ok' && stats.fuel > 0) {
      const height = world.surfaceRow - 1 - pod.row;
      this.ui.toast(height > SKY.lockedRows ? 'Low fuel: head down' : height >= 0 ? 'Low fuel: refuel' : 'Low fuel: head up', 0xff8a3b, 2000);
    }
  }

  // Litres to fly straight up to the surface and drive to the fuel pad, at full
  // speed with no margin. A fuller cargo bay accelerates slower.
  private fuelToGetHome(): number {
    const { pod, stats, world } = this;
    const climb = Math.max(0, pod.row - (world.surfaceRow - 1));
    const descent = Math.max(0, world.surfaceRow - 1 - pod.row);
    const descentTime = descent / PHYSICS.maxFall; // falling only burns the idle rate
    const speed = PHYSICS.maxRise * stats.enginePower;
    const lift = PHYSICS.thrust * this.thrustPower() - PHYSICS.gravity;
    const climbTime = climb > 0 ? climb / speed + speed / (2 * lift) : 0;
    const pad = BUILDINGS.find((b) => b.kind === 'fuel')!;
    const drive = Math.abs(pod.col - (pad.col + pad.width / 2));
    const driveTime = drive / (PHYSICS.maxSpeedX * stats.enginePower);
    return climbTime * (FUEL.idle + FUEL.thrust) + (driveTime + descentTime) * FUEL.idle;
  }

  // Sky ore can break on a hard landing.
  private shatterCargo(impact: number): void {
    const lost = this.stats.shatter(impact);
    if (!lost) return;
    sound.shatter();
    this.ui.toast(`${lost} sky ore shattered`, 0xff8a3b, 1500);
  }

  // Ore thrown loose by a blast, caught by flying through it.
  private collectLoose(ore: number, x: number, y: number): boolean {
    if (this.stats.cargoFull) return false;
    this.stats.cargo[ore]++;
    this.ui.oreCollected(ore, x, y);
    sound.ore(ore);
    return true;
  }

  // Takes hull off the pod; returns true if that destroyed it. Steady damage
  // (fire, contact) only flashes and clanks a few times a second.
  private damagePod(amount: number, reason: string): boolean {
    const { stats } = this;
    stats.hull -= amount;
    const now = this.time.now;
    if (amount >= 1 || now - this.hurtFxAt > 250) {
      this.hurtFxAt = now;
      this.podView.hit();
      sound.clank();
      this.cameras.main.shake(150, 0.004 + Math.min(amount, 10) * 0.002);
    }
    if (stats.hull > 0) return false;
    stats.hull = 0;
    this.die(reason);
    return true;
  }

  // --- Boss fights ---

  // Where each boss fights, in tiles.
  private arena(boss: Fight['boss']): Cavern {
    return boss === 'gorlab' ? this.world.cavern : { c0: 0, c1: this.world.cols - 1, r0: 0, r1: GUAMS.arenaRows - 1 };
  }

  // Once the pod is all the way in with a boss that's awake, the way out shuts. It
  // opens again if the dynamite runs out, since then the fight can't be won.
  private updateFight(): void {
    const { pod, stats, fight, gorlab, guams } = this;
    const armed = stats.items.includes('dynamite');
    if (!fight) {
      const boss = armed && (gorlab?.state === 'awake' && this.within('gorlab') ? 'gorlab' : guams?.awake && this.within('guams') ? 'guams' : null);
      if (boss) this.startFight(boss);
      return;
    }
    if (fight.wall && !armed) {
      this.openWay();
      this.time.delayedCall(1200, () => this.fight === fight && this.mode === 'play' && this.ui.toast('No dynamite. The exit is open', 0xffc531, 3000));
    }
    const { c0, c1, r0, r1 } = this.arena(fight.boss);
    const [x, y] = [(pod.x + pod.w / 2) / TILE, (pod.y + pod.h / 2) / TILE];
    if (!fight.wall && (x < c0 || x > c1 + 1 || y < r0 || y > r1 + 1)) this.fight = null; // out alive: his wounds stay
  }

  private within(boss: Fight['boss']): boolean {
    const { pod } = this;
    const { c0, c1, r0, r1 } = this.arena(boss);
    return pod.x >= c0 * TILE && pod.x + pod.w <= (c1 + 1) * TILE && pod.y >= r0 * TILE && pod.y + pod.h <= (r1 + 1) * TILE;
  }

  private startFight(boss: Fight['boss']): void {
    const { world } = this;
    const wall = new LockView(this, boss);
    const { c0, c1, r0, r1 } = (world.seal = this.arena(boss));
    const cells: [number, number][] = [];
    for (let r = r0 - 1; r <= r1 + 1; r++) for (let c = c0 - 1; c <= c1 + 1; c++) if (c >= 0 && c < world.cols && r >= 0 && r < world.rows - 1 && world.onSeal(c, r)) cells.push([c, r]);
    wall.drawCells(cells);
    const fight: Fight = { boss, hits: this[boss]!.hits, door: { ...this.here(), ...this.pod.spot }, wall, kits: 0 };
    this.fight = fight;
    sound.slam();
    this.time.delayedCall(2100, () => this.fight === fight && fight.wall && this.mode === 'play' && this.ui.toast('The way out is shut', 0xff8a3b, 2000));
  }

  private openWay(): void {
    this.world.seal = null;
    this.fight?.wall?.destroy();
    if (this.fight) this.fight.wall = null;
  }

  private endFight(): void {
    this.openWay();
    this.fight = null;
  }

  // The pod is lost: his wounds go back to what they were, or players could win by losing.
  private loseFight(): void {
    const { fight, progress } = this;
    if (!fight) return;
    const boss = this[fight.boss];
    if (boss) boss.hits = fight.hits;
    progress[fight.boss === 'gorlab' ? 'gorlabHits' : 'guamsHits'] = fight.hits;
  }

  get canRetry(): boolean {
    return this.fight !== null;
  }

  // Back to the start of the fight, with everything the pod had then.
  retryFight(): void {
    const { boss, door } = this.fight!;
    track('boss_retry', { boss });
    this.rollBack(door);
    this.pod.returnTo(door);
    this.usedPad = null;
    this.wasAtSurface = false;
    this.wentUnderground = true;
  }

  // Returns true if Gorlab destroyed the pod.
  private updateGorlab(dt: number): boolean {
    const frame = this.gorlab!.update(dt, this.pod);
    if (frame.woke) {
      sound.roar();
      this.cameras.main.shake(700, 0.012);
      this.ui.toast('Gorlab has woken!', 0xff6a1a, 2000);
      track('gorlab_woke', { hits: this.gorlab!.hits });
    }
    if (frame.started === 'breath') sound.breath();
    if (frame.started === 'tail') {
      sound.tailSwipe();
      this.gorlabView!.tailSwipe();
    }
    if (frame.knock) this.pod.vx = frame.knock;
    return frame.damage > 0 && this.damagePod(frame.damage, 'Destroyed by Gorlab');
  }

  private onGorlabBlast(result: 'hit' | 'defeated'): void {
    const g = this.gorlab!;
    this.progress.gorlabHits = g.hits;
    track(result === 'hit' ? 'gorlab_hit' : 'gorlab_defeated', { hits: g.hits, play_minutes: Math.round(this.progress.playTime / 60), trips: this.progress.trips, deaths: this.progress.deaths });
    if (result === 'hit') {
      this.gorlabView!.hit();
      sound.roar();
      this.ui.toast(`Gorlab hit! ${g.hits} of ${GORLAB.hits}`, 0xffb43b, 1500);
    } else {
      this.progress.gorlabDefeated = true;
      this.endFight();
      this.gorlabView!.defeat();
      sound.gorlabDefeat();
      this.cameras.main.shake(2000, 0.015);
      this.stats.money += GORLAB.reward;
      this.openSky();
      this.time.delayedCall(2600, () => {
        this.mode = 'menu';
        this.pod.thrusting = false;
        const { playTime, trips, deaths } = this.progress;
        this.ui.showEnding({ boss: 'gorlab', reward: GORLAB.reward, playTime, trips, deaths });
      });
    }
    saveProgress(this.progress);
  }

  // Returns true if Guams destroyed the pod.
  private updateGuams(dt: number): boolean {
    const g = this.guams!;
    const { pod } = this;
    const inLair = pod.y + pod.h / 2 < GUAMS.arenaRows * TILE;
    if (inLair && !this.inLair && g.state === 'guard') this.ui.say(pick(LINES.back), SPEECH_COLOR);
    this.inLair = inLair;
    const frame = g.update(dt, pod);
    for (const [c, r] of frame.light) this.sky.light(c, r);
    if (frame.woke) {
      this.progress.guamsAwake = true;
      saveProgress(this.progress);
      sound.roar();
      this.cameras.main.shake(700, 0.012);
      this.ui.toast('Guams has woken!', 0xff6a1a, 2000);
      track('guams_woke', { hits: g.hits });
      this.ui.say(LINES.woke, SPEECH_COLOR);
    }
    if (frame.started === 'breath') sound.breath();
    if (frame.started === 'swoop') sound.tailSwipe();
    if (frame.knock) {
      pod.vx = frame.knock.x;
      pod.vy = frame.knock.y;
      pod.grounded = false;
    }
    return frame.damage > 0 && this.damagePod(frame.damage, 'Burned by Guams');
  }

  // Dynamite near Guams: only the bare patch on his chest takes a hit. Bouncing
  // off his plates gets a tip, so players who don't know the story find the patch.
  private onGuamsBlast(result: GuamsBlast, x: number, y: number): void {
    const g = this.guams!;
    if (result === 'armour') {
      this.guamsView!.armour(x, y);
      sound.clank();
      this.armourHits++;
      if (this.armourHits === 1) {
        this.ui.say(LINES.armour, SPEECH_COLOR);
        this.time.delayedCall(2800, () => this.ui.say(TIPS.armour, TIP_COLOR, 3500));
      } else if (this.armourHits % 3 === 0) this.ui.say(TIPS.armour, TIP_COLOR, 3500);
      return;
    }
    if (result !== 'hit' && result !== 'defeated') return; // waking is handled by his next update
    this.progress.guamsHits = g.hits;
    track(result === 'hit' ? 'guams_hit' : 'guams_defeated', { hits: g.hits, play_minutes: Math.round(this.progress.playTime / 60), trips: this.progress.trips, deaths: this.progress.deaths });
    if (result === 'hit') {
      this.guamsView!.hit();
      sound.roar();
      this.ui.toast(`Guams hit! ${g.hits} of ${GUAMS.hits}`, 0xffb43b, 1500);
      this.ui.say(LINES.hit[(g.hits - 1) % LINES.hit.length], SPEECH_COLOR);
    } else {
      this.progress.guamsDefeated = true;
      this.endFight();
      this.guamsView!.defeat();
      this.guams = null;
      this.inLair = false;
      this.world.addRocketPad();
      this.terrain.redrawAll();
      this.placeRocket();
      sound.gorlabDefeat();
      this.cameras.main.shake(2000, 0.015);
      this.ui.say(LINES.defeated, SPEECH_COLOR, 2400);
      this.time.delayedCall(2800, () => {
        this.mode = 'menu';
        this.pod.thrusting = false;
        const { playTime, trips, deaths } = this.progress;
        this.ui.showEnding({ boss: 'guams', reward: 0, playTime, trips, deaths });
      });
    }
    saveProgress(this.progress);
  }

  // A blast cloud went off: beside Guams, it leaves him reeling with the patch showing.
  private onCloudBlast(x: number, y: number): void {
    if (!this.guams?.blastCloud(x, y)) return;
    sound.roar();
    this.ui.say(this.armourHits > 0 || this.guams.hits > 0 ? LINES.reel : TIPS.reel, this.armourHits > 0 || this.guams.hits > 0 ? SPEECH_COLOR : TIP_COLOR);
  }

  // Taking a hoard tile while Guams sleeps stirs him.
  private stirGuams(): void {
    const result = this.guams?.stir();
    if (!result) return;
    this.progress.guamsStirs = this.guams!.stirs;
    saveProgress(this.progress);
    if (result === 'stirred') this.ui.say(LINES.stirred[Math.min(this.guams!.stirs, LINES.stirred.length) - 1], SPEECH_COLOR);
  }

  // Beating Gorlab: the sky is open from now on, and the reward is safe even if the
  // pod is lost before it gets home.
  private openSky(): void {
    this.world.openSky();
    this.fitCameraBounds();
    this.stats.skyOpen = true;
    this.snapshot.stats.skyOpen = true;
    this.snapshot.stats.money += GORLAB.reward;
    this.write(false);
  }

  // Landing thrusters fire by themselves on a big drop: when the pod would hit the
  // ground at FALL.thrusterMinImpact or more and braking has to start now. They
  // brake at full thrust, without using the tank, until the fall is safe.
  private updateLandingThrusters(dt: number, stick: Stick, thrust: number): void {
    const { pod, stats } = this;
    const fall = pod.vy / TILE; // tiles/s, down is positive
    const target = FALL.safeSpeed * 0.6;
    if (this.braking) {
      if (pod.grounded || fall <= target) this.braking = false;
      else pod.vy -= PHYSICS.thrust * TILE * dt;
      return;
    }
    const slot = stats.items.indexOf('thrusters');
    if (slot < 0 || fall <= FALL.safeSpeed || pod.drill) return;
    // Distance needed to slow from `fall` to `target`, plus a little for frame steps.
    const stopping = (decel: number) => (fall * fall - target * target) / (2 * decel) + fall * dt * 2 + 0.2;
    const gap = this.groundGap();
    if (gap > stopping(PHYSICS.thrust - PHYSICS.gravity)) return;
    const impact = Math.min(PHYSICS.maxFall, Math.sqrt(fall * fall + 2 * PHYSICS.gravity * gap));
    if (impact < FALL.thrusterMinImpact) return; // a small hop: not worth a thruster
    // Leave it to the player if their own thrust is already enough.
    const own = PHYSICS.thrust * thrust - PHYSICS.gravity;
    if (stick.y < -0.3 && stats.fuel > 0 && own > 0 && gap > stopping(own)) return;
    stats.items.splice(slot, 1);
    track('item_used', { item: 'thrusters' });
    this.braking = true;
    this.ui.toast('Landing thrusters fired', 0xffc531);
    sound.thrusters();
  }

  // Tiles of open space between the bottom of the pod and the ground below it,
  // across its full width: the pod lands on any ledge it overlaps, even by a pixel.
  private groundGap(): number {
    const { pod, world } = this;
    const bottom = pod.y + pod.h;
    const c0 = Math.floor(pod.x / TILE);
    const c1 = Math.floor((pod.x + pod.w - 1) / TILE);
    for (let row = Math.floor(bottom / TILE); row < world.rows; row++) {
      for (let c = c0; c <= c1; c++) if (isSolid(world.get(c, row))) return Math.max(0, (row * TILE - bottom) / TILE);
    }
    return Infinity;
  }

  // Use the item in a slot (from the item bar or keys 1-3). An item that can't do
  // anything right now is kept.
  useItem(slot: number): void {
    const key = this.stats.itemStacks[slot]?.key;
    if (this.mode !== 'play' || !key) return;
    if (this.applyItem(key)) {
      this.stats.takeItem(key);
      track('item_used', { item: key });
    }
  }

  private applyItem(key: ItemKey): boolean {
    const { stats, pod, world } = this;
    switch (key) {
      case 'fuel':
      case 'repair': {
        const { fight } = this;
        if (key === 'repair' && fight && fight.kits >= KITS_PER_FIGHT) return this.refuse('One repair kit per fight');
        const refused = refill(stats, key);
        if (refused !== null) return this.refuse(refused);
        if (key === 'repair' && fight) fight.kits++;
        return true;
      }
      case 'air':
        return this.refuse('Only needed in space');
      case 'dynamite':
        this.blast();
        return true;
      case 'teleport':
        if (this.fight?.wall) return this.refuse("Teleport won't work here");
        if (pod.row < world.surfaceRow && pod.row >= world.surfaceRow - SKY.lockedRows) return this.refuse('Already at the surface');
        this.teleportHome();
        return true;
      case 'thrusters':
        return false; // they fire by themselves
    }
  }

  private refuse(message: string): false {
    this.ui.toast(message, 0xff8a3b);
    sound.nope();
    return false;
  }

  // Clears the tiles around the pod, rocks included; ore caught in it is lost.
  // Bedrock and building pads survive.
  private blast(): void {
    const { pod, world } = this;
    for (let row = pod.row - DYNAMITE_RADIUS; row <= pod.row + DYNAMITE_RADIUS; row++) {
      for (let col = pod.col - DYNAMITE_RADIUS; col <= pod.col + DYNAMITE_RADIUS; col++) {
        const tile = world.get(col, row);
        if (tile === Tile.Blast) this.sky.light(col, row, SKY.blast.chainFuse);
        if (!isDrillable(tile) && tile !== Tile.Boulder) continue;
        this.podView.burst(col, row, this.terrain.colorAt(col, row, tile));
        world.set(col, row, Tile.Empty);
        this.terrain.dug(col, row);
        if (isOre(tile) && isSky(tile)) this.sky.dropOre(col, row, oreIndex(tile));
        if (isOre(tile) && ORES[oreIndex(tile)].hoard) this.stirGuams();
      }
    }
    pod.drill = null; // whatever it was drilling is gone
    pod.grounded = false;
    const [bx, by] = [pod.x + pod.w / 2, pod.y + pod.h / 2];
    const result = this.gorlab?.blast(bx, by);
    if (result) this.onGorlabBlast(result);
    if (this.guams) this.onGuamsBlast(this.guams.blast(bx, by), bx, by);
    this.cameras.main.shake(300, 0.012);
    sound.boom();
  }

  // Back to the start point on the surface, with cargo and everything else kept.
  private teleportHome(): void {
    this.pod.placeAt(SPAWN_COL, this.world.surfaceRow - 1);
    this.pod.drill = null;
    this.braking = false;
    this.cameras.main.flash(300, 170, 140, 255);
    sound.teleport();
  }

  private thrustPower(): number {
    const { stats } = this;
    return stats.enginePower * (1 - (stats.cargoCount / stats.cargoCapacity) * PHYSICS.fullCargoThrustPenalty);
  }

  private onDug(dug: DugTile): void {
    this.podView.burst(dug.col, dug.row, this.terrain.colorAt(dug.col, dug.row, dug.tile));
    this.terrain.dug(dug.col, dug.row);
    sound.dig();
    if (!isOre(dug.tile)) return;
    const i = oreIndex(dug.tile);
    const ore = ORES[i];
    if (ore.hoard) this.stirGuams();
    if (this.stats.cargoFull) {
      this.ui.toast(`Cargo full: ${ore.name} lost`, 0xff6b6b);
      sound.nope();
    } else {
      this.stats.cargo[i]++;
      this.ui.oreCollected(i, (dug.col + 0.5) * TILE, (dug.row + 0.5) * TILE);
      sound.ore(i);
      if (this.stats.cargoFull) {
        this.ui.toast('Cargo full: sell at the surface', 0xff8a3b, 2000);
        sound.nope(0.3);
      } else this.ui.toast(`+${ore.name}`, ore.color);
    }
  }

  private openBuilding(b: Pad): void {
    this.mode = 'menu';
    this.pod.vx = 0;
    this.pod.thrusting = false;
    this.ui.showBuilding(b.kind);
  }

  // Freeze play and show the pause menu. Ignored while another menu is up.
  pause(): void {
    if (this.mode !== 'play' || !this.controls) return; // controls exist once the UI scene is up
    this.mode = 'menu';
    this.pod.thrusting = false;
    this.ui.showPause();
  }

  resume(): void {
    this.mode = 'play';
  }

  startPlaying(): void {
    this.mode = 'play';
    this.keepStorage();
    if (this.rocket && !this.spaceState) this.ui.toast('A rocket has landed', 0xffd84d, 2500);
  }

  // Ask the browser not to clear the save when the device runs low on space.
  keepStorage(): void {
    navigator.storage?.persist?.().catch(() => {}); // refused or unsupported: saved as before
  }

  // Leaving a building. Once the pod has been deep enough, this can set off an earthquake.
  closeMenu(): void {
    this.mode = 'play';
    const deepEnough = this.stats.deepest * METRES_PER_TILE >= EARTHQUAKE.minDepth;
    if (deepEnough && Math.random() < EARTHQUAKE.chance) this.earthquake();
    this.takeSnapshot();
  }

  // Only ever at the surface (the pod is on a pad), so the pod is never inside shifting ground.
  earthquake(): void {
    this.world.quake(EARTHQUAKE.layerMin, EARTHQUAKE.layerMax);
    this.terrain.redrawAll();
    this.cameras.main.shake(1400, 0.02);
    sound.quake();
    this.ui.earthquake();
  }

  private die(reason: string): void {
    this.mode = 'dead';
    this.loseFight();
    clearSpot();
    this.countDeath(reason);
    this.pod.thrusting = false;
    this.cameras.main.shake(300, 0.012);
    sound.crash();
    this.ui.showDeath(reason);
  }

  countDeath(reason: string, extra = {}): void {
    this.progress.deaths++;
    saveProgress(this.progress);
    const { stats, world, pod } = this;
    track('death', { reason, metres: world.depthOf(pod.row) * METRES_PER_TILE, cargo_value: stats.cargoValue, money: Math.round(stats.money), ...extra });
  }

  continueAfterDeath(): void {
    const { snapshot } = this;
    this.rollBack(snapshot);
    this.pod.placeAt(snapshot.col, this.world.surfaceRow - 1);
    this.wasAtSurface = true;
    this.usedPad = this.padAt(snapshot.col);
    this.wentUnderground = false;
  }

  private rollBack({ cells, stats }: Snapshot): void {
    this.endFight();
    this.world.cells.set(cells);
    if (this.rocket) this.world.addRocketPad(); // it may have landed since the last stop
    this.terrain.redrawAll();
    this.stats = stats.clone();
    this.gorlab?.sleep();
    this.guams?.reset(); // he stays awake
    this.sky.reset();
    this.mode = 'play';
  }

  // Moves this game to Previous game and starts another. False if there's no room to keep it.
  newGame(): boolean {
    if (!replaceGame(null)) return false;
    track('new_game');
    this.reload();
    return true;
  }

  // Load whatever is in storage now.
  reload(): void {
    const url = new URL(location.href);
    url.searchParams.delete('seed');
    location.href = url.toString();
  }

  private takeSnapshot(): void {
    if (this.stats.fuel < FUEL.minSnapshot) return; // never roll back to a spot you can't leave
    this.snapshot = this.here();
    this.write(false);
  }

  private here(): Snapshot {
    return { cells: this.world.cells.slice(), stats: this.stats.clone(), col: this.pod.col };
  }

  private write(inSpace: boolean): void {
    writeSave({ seed: this.world.seed, ...this.snapshot, space: this.spaceState, inSpace });
    saveProgress(this.progress);
  }

  // --- The rocket and space ---

  private padAt(col: number): Pad | null {
    const { col: c, width } = ROCKET_PAD;
    if (this.rocket && col >= c && col < c + width) return ROCKET;
    return BUILDINGS.find((b) => col >= b.col && col < b.col + b.width) ?? null;
  }

  private placeRocket(): void {
    if (!this.textures.exists('rocket')) makeRocket(this);
    this.rocket = this.add.image(0, 0, 'rocket').setOrigin(0.5, 1);
    this.resetRocket();
  }

  private resetRocket(): void {
    this.rocket!.setPosition((ROCKET_PAD.col + ROCKET_PAD.width / 2) * TILE, this.world.surfaceRow * TILE + 1);
  }

  launchRocket(): void {
    track('space_launch', { first: !this.spaceState });
    this.mode = 'menu';
    this.podView.sprite.setVisible(false);
    blastOff(this, this.rocket!, () => this.goToSpace(false, null));
  }

  // This scene sleeps while the pod is in space. The space scene shares its stats and save.
  private goToSpace(onTitle: boolean, spot: Spot | null): void {
    this.scene.launch('space', { onTitle, spot });
    this.scene.sleep();
  }

  // A stop at the station: where a lost pod rolls back to from now on.
  saveInSpace(field: SpaceState): void {
    this.snapshot.stats = this.stats.clone();
    this.spaceState = field;
    this.write(true);
  }

  keepProgress(): void {
    saveProgress(this.progress);
  }

  // A boss's reward, safe even if the pod is lost before it gets back to the station.
  rewardInSpace(amount: number): void {
    this.stats.money += amount;
    this.snapshot.stats.money += amount;
    this.write(true);
  }

  rollBackInSpace(): SpaceState {
    this.stats = this.snapshot.stats.clone();
    return this.spaceState!;
  }

  returnToEarth(): void {
    this.space = null;
    this.scene.stop('space');
    this.scene.wake();
    this.input.keyboard!.resetKeys(); // keys held at launch
    this.resetRocket();
    this.podView.sprite.setVisible(true);
    this.pod.placeAt(ROCKET_PAD.col + 1, this.world.surfaceRow - 1);
    this.usedPad = ROCKET;
    this.wasAtSurface = true;
    this.wentUnderground = false;
    this.cameras.main.fadeIn(500);
    this.mode = 'play';
    this.takeSnapshot();
  }
}

type Pad = BuildingDef | { kind: 'rocket' };
const ROCKET: Pad = { kind: 'rocket' };

// ?space in dev: a throwaway world with Guams beaten and a well-equipped pod, for trying out space.
// ?space=grob starts beside Grob instead, and goes back there with the same kit after losing a pod.
const DEV_SPACE = import.meta.env.DEV && new URLSearchParams(location.search).has('space');
export const DEV_GROB = DEV_SPACE && new URLSearchParams(location.search).get('space') === 'grob';

function pick<T>(options: T[]): T {
  return options[Math.floor(Math.random() * options.length)];
}

function readUrlSeed(): number | null {
  const param = new URLSearchParams(location.search).get('seed');
  const seed = param ? parseInt(param, 10) : NaN;
  return Number.isFinite(seed) ? seed : null;
}
