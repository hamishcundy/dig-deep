import Phaser from 'phaser';
import { Grob, type GrobBlast, type Side } from '../boss/Grob';
import { LINES, TIPS } from '../boss/grobLines';
import { track } from '../analytics';
import { sound } from '../audio/sound';
import { DYNAMITE_RADIUS, ECONOMY, FUEL, KITS_PER_FIGHT, METRES_PER_TILE, TILE, type ItemKey } from '../config';
import type { PodStats } from '../game/PodStats';
import { refill } from '../game/refill';
import { clearSpot, writeSpot, type Spot } from '../game/spot';
import { Controls } from '../input/Controls';
import { AsteroidView } from '../space/AsteroidView';
import { blastOff } from '../space/blastOff';
import { FIRST_SPACE_ORE, GROB, SPACE, SPACE_ORES } from '../space/config';
import { Cell, Field, STATION, type Bay, type SpaceState } from '../space/Field';
import { drawMap, makeBackdrop, makeEarth, makeRocket, makeStation, rockColor, STATION_PAD } from '../space/spaceArt';
import { Hazards } from '../space/Hazards';
import { HazardView } from '../space/HazardView';
import { SpacePod, type Dug } from '../space/SpacePod';
import { SpacePodView } from '../space/SpacePodView';
import { textStyle } from '../ui/theme';
import type { BossState } from '../ui/BossBar';
import { DEV_GROB, type GameScene } from './GameScene';
import { moodColor } from './grobArt';
import { GrobView } from './GrobView';
import type { Alarm, Level } from './Level';
import { LockView } from './LockView';
import type { UIScene } from './UIScene';

const NO_INPUT = { x: 0, y: 0 };
const ICE_BLUE = 0x7fdcf7;
const WARN = 0xff8a3b;
const ALERT = 0xff3b3b;
const PLATE_GREY = 0xa2b0b5;

// The pod and everything round it at one moment.
interface Here {
  field: SpaceState;
  stats: PodStats;
  x: number;
  y: number;
  air: number;
  airless: number;
}

// The fight with Grob, from when the pod is in range until it's over or the pod gets away.
interface Fight {
  hits: number; // his wounds when it began: losing the pod puts them back
  shielded: Side[];
  door: Here; // for trying again
  wall: LockView | null; // keeps the pod near him; null once the dynamite has run out
  kits: number; // repair kits used
}

export interface ScanHit {
  angle: number; // radians, from the pod
  color: number;
}

// The space level: asteroid mining in zero gravity, out from a space station
// and back before the air runs out. It runs while the Earth scene sleeps, and
// shares its stats, progress and save.
export class SpaceScene extends Phaser.Scene implements Level {
  field!: Field;
  pod!: SpacePod;
  air = 0; // seconds left in the tank
  airMark = 0; // seconds to get home with a margin; drawn as a tick on the gauge
  airState: Alarm = 'ok';
  fuelMark = 0;
  fuelState: Alarm = 'ok';
  scan: ScanHit[] = []; // where the scanner points
  threats: { x: number; y: number }[] = []; // where meteoroids will come into view, as shares of it
  mode: 'title' | 'play' | 'menu' | 'dead' = 'title';
  private earth!: GameScene;
  private ui!: UIScene;
  private controls!: Controls;
  private podView!: SpacePodView;
  private rocks!: AsteroidView;
  private hazards!: Hazards;
  private hazardView!: HazardView;
  private grob: Grob | null = null; // null once defeated
  private grobView: GrobView | null = null;
  private fight: Fight | null = null;
  private grobTips = new Set<string>(); // shown this visit
  private winning = false; // he's breaking up: nothing else happens until the ending shows
  private baseZoom = 1;
  private hurtFxAt = 0; // last time damage flashed and clanked, so steady burns don't spam
  private toldOfGrob = false;
  private warnedOfWell = false; // the tip shows once a visit
  private backdrop!: Phaser.GameObjects.TileSprite;
  private planet!: Phaser.GameObjects.Image;
  private rocket!: Phaser.GameObjects.Image;
  private airless = 0; // seconds since the tank ran dry
  private usedBay: Bay | null = null;
  private away = false; // has left the station's zone since the last stop, for counting trips
  private furthest = 0; // metres from the station this trip, for the play stats
  private scanIn = 0; // seconds until the scanner looks again

  constructor() {
    super('space');
  }

  get stats(): PodStats {
    return this.earth.stats;
  }

  // onTitle: the save was made here, so the title screen shows over the station.
  // spot: where the player left off, if that was away from the station.
  create({ onTitle, spot }: { onTitle: boolean; spot: Spot | null }): void {
    this.earth = this.scene.get('game') as GameScene;
    this.ui = this.scene.get('ui') as UIScene;
    const firstVisit = !this.earth.spaceState;
    this.field = new Field(spot?.data.space ?? this.earth.spaceState ?? Math.floor(Math.random() * 1e9));
    this.mode = onTitle ? 'title' : 'play';
    this.air = this.stats.value('air');
    this.airless = 0;
    this.usedBay = null;
    this.away = false;
    this.furthest = 0;
    this.scan = [];
    this.threats = [];
    this.warnedOfWell = false;
    this.grobTips.clear();
    this.winning = false;
    this.airState = this.fuelState = 'ok';

    this.grob = null;
    this.grobView = null;
    this.fight = null;
    this.drawScenery();
    this.rocks = new AsteroidView(this, this.field);
    this.pod = new SpacePod(this.field, 0, 0);
    this.goToStation();
    if (spot) {
      this.pod.returnTo(spot);
      this.air = spot.air ?? this.air;
      this.airless = spot.airless ?? 0;
    }
    this.podView = new SpacePodView(this, this.pod);
    this.hazards = new Hazards(this.field);
    this.hazardView = new HazardView(this, this.field, this.hazards);
    this.placeGrob();

    const size = this.field.size * TILE;
    const cam = this.cameras.main;
    cam.setBounds(-2 * TILE, -2 * TILE, size + 4 * TILE, size + 4 * TILE);
    cam.startFollow(this.podView.sprite, true, 0.12, 0.12);
    this.fit();
    cam.centerOn(this.pod.cx, this.pod.cy);
    this.scale.on('resize', this.fit, this);
    this.events.once('shutdown', () => {
      this.rocks.clear();
      this.scale.off('resize', this.fit, this);
    });
    this.controls = new Controls(this, this.ui.joystick);
    this.earth.space = this;

    if (DEV_GROB) this.takeSnapshot(); // it skips the station, so there is no stop to go back to yet
    if (onTitle) this.ui.showTitle(true);
    else {
      cam.fadeIn(500);
      this.takeSnapshot();
      if (firstVisit) this.ui.say('Your air runs out away from the station. Dig ice for a little more.', ICE_BLUE, 6000);
    }
  }

  private drawScenery(): void {
    if (!this.textures.exists('station')) {
      makeBackdrop(this);
      makeEarth(this);
      makeStation(this, this.field);
    }
    if (!this.textures.exists('rocket')) makeRocket(this);
    const size = this.field.size * TILE;
    this.backdrop = this.add.tileSprite(0, 0, 10, 10, 'space').setOrigin(0).setDepth(-2);
    this.planet = this.add.image(0, 0, 'earth').setDepth(-1).setTint(0xb0b4c4); // dimmed, to sit behind the action
    this.add.rectangle(0, 0, size, size).setOrigin(0).setStrokeStyle(3, 0x5a6690, 0.8);
    const { station, mid, bays } = this.field;
    this.add.image(station.col * TILE - STATION_PAD.x, station.row * TILE - STATION_PAD.y, 'station').setOrigin(0).setDepth(1);
    this.rocket = this.add.image(mid.x * TILE, station.row * TILE + 2, 'rocket').setOrigin(0.5, 1).setDepth(1);
    for (const bay of bays) {
      // Signs sit on the hull, above each bay; the rocket's is below it.
      const [x, y, origin] =
        bay.kind === 'rocket'
          ? [mid.x, bay.row + bay.rows + 0.55, 0.5]
          : bay.col === station.col
            ? [bay.col + 0.2, bay.row - 0.5, 0]
            : [bay.col + bay.cols - 0.2, bay.row - 0.5, 1];
      this.add.text(x * TILE, y * TILE, bay.name, textStyle(20)).setOrigin(origin, 0.5).setStroke('#000000', 4).setResolution(3).setDepth(2);
    }
  }

  private here(): Here {
    return { field: this.field.save(), stats: this.stats.clone(), ...this.pod.spot, air: this.air, airless: this.airless };
  }

  // Remember this spot, in case the game doesn't come back from being put away.
  // Mid-fight that's the start of the fight, since Grob's moves aren't kept.
  keepSpot(): void {
    if ((this.mode !== 'play' && this.mode !== 'menu') || this.winning) return;
    const { fight, earth } = this;
    const { field, stats, ...pod } = fight?.door ?? this.here();
    writeSpot({
      data: { seed: earth.world.seed, cells: earth.world.cells, stats, col: earth.pod.col, space: field, inSpace: true },
      ...pod,
      ...(fight ? { wounds: { grobHits: fight.hits } } : {}),
    });
  }

  // Grob lies in a place every field keeps clear, or his wreck does once he's beaten.
  private placeGrob(): void {
    const { field } = this;
    const { grobHits, grobDefeated } = this.earth.progress;
    if (grobDefeated) field.addWreck();
    else if (field.grob) {
      this.grob = new Grob(field, field.grob, grobHits);
      this.grobView = new GrobView(this, this.grob, field);
    }
  }

  private fit(): void {
    const { width, height } = this.scale;
    this.baseZoom = Math.min(width, height) / (SPACE.tilesAcross * TILE);
    this.cameras.main.setZoom(this.targetZoom);
  }

  // Zoomed out while Grob is awake.
  private get targetZoom(): number {
    return this.baseZoom * (this.grob?.awake || this.winning ? GROB.fightZoom : 1);
  }

  private easeCamera(dt: number): void {
    const cam = this.cameras.main;
    // In the fight it looks between him and the pod, so both stay in view.
    const site = this.field.grob;
    const share = site && (this.grob?.awake || this.winning) ? GROB.frame : 0;
    const ease = Math.min(1, dt * 2.5);
    const off = cam.followOffset;
    off.x += ((site ? this.pod.cx - (site.x + 0.5) * TILE : 0) * share - off.x) * ease;
    off.y += ((site ? this.pod.cy - (site.y + 0.5) * TILE : 0) * share - off.y) * ease;
    const target = this.targetZoom;
    if (Math.abs(cam.zoom - target) > 0.001) cam.setZoom(cam.zoom + (target - cam.zoom) * ease);
  }

  // Stopped just outside the SELL bay.
  private goToStation(): void {
    const { mid, grob } = this.field;
    if (DEV_GROB && grob) {
      const share = 1 - 18 / Math.hypot(grob.x - mid.x, grob.y - mid.y); // 18 tiles short of him
      return this.pod.placeAt((mid.x + (grob.x - mid.x) * share) * TILE, (mid.y + (grob.y - mid.y) * share) * TILE);
    }
    const { col, row } = this.field.station;
    this.pod.placeAt((col + STATION.cols + 2.5) * TILE, (row + STATION.rows / 2) * TILE);
  }

  update(_time: number, delta: number): void {
    const dt = Math.min(delta / 1000, 0.05);
    const { pod, field, stats } = this;
    if (this.mode === 'play') this.step(dt);
    const playing = this.mode === 'play';
    if (!playing) pod.thrust = NO_INPUT;
    this.updateAlarms(playing);
    this.easeCamera(dt);
    this.fight?.wall?.update(dt);

    const push = Math.hypot(pod.thrust.x, pod.thrust.y);
    const cell = pod.drillCell;
    sound.loops({
      engine: playing && push > 0.1 ? push * 0.6 : null,
      drill: playing && cell ? field.hardness(cell.col, cell.row) / 10 : null,
      lowFuel: (this.fuelState !== 'ok' && stats.fuel > 0) || (this.airState !== 'ok' && this.air > 0),
      cough: this.fuelState === 'critical' && stats.fuel > 0,
    });
    this.podView.update(playing ? dt : 0, this.mode === 'dead', cell ? this.dustColor(cell.col, cell.row) : 0xffffff);

    const view = this.cameras.main.worldView;
    this.rocks.update(view);
    if (this.grob) this.grobView?.update(playing ? dt : 0);
    this.hazardView.update(playing ? dt : 0, view);
    this.threats = playing ? this.hazardView.threats(view) : [];
    // The backdrop fills the view and slides slower than the rocks, so it looks far away. So does Earth.
    this.backdrop.setPosition(view.x - 8, view.y - 8).setSize(view.width + 16, view.height + 16);
    this.backdrop.setTilePosition(view.x * 0.25, view.y * 0.25);
    const { x, y } = field.mid;
    this.planet.setPosition(view.centerX + (x * TILE - view.centerX) * 0.2 + 5 * TILE, view.centerY + (y * TILE - view.centerY) * 0.2 + 9.5 * TILE);
  }

  private get inZone(): boolean {
    return this.field.fromStation(this.pod.cx / TILE, this.pod.cy / TILE) === 0;
  }

  private step(dt: number): void {
    const { pod, stats, field } = this;
    if (this.winning) {
      if (this.grob?.throwing) this.grob.update(dt, pod);
      else pod.update(dt, NO_INPUT, 1);
      return;
    }
    this.earth.progress.playTime += dt;
    const hadFuel = stats.fuel > 0;
    // The station's zone is free: the engine runs on an empty tank there, and the air refills.
    const stick = (hadFuel || this.inZone) && !this.grob?.throwing ? this.controls.read() : NO_INPUT;
    const dug = pod.update(dt, stick, stats.drillSpeed);
    if (dug) this.onDug(dug);
    if (this.fight?.wall && !this.grob?.throwing) pod.keepWithin(this.grob!.mid, GROB.lockRange);
    if (pod.bump > SPACE.bumpSpeed * TILE) {
      this.cameras.main.shake(90, 0.003);
      sound.land(pod.bump / TILE);
    }
    field.explore(pod.cx / TILE, pod.cy / TILE);
    this.updateScan(dt);
    this.updateFight();
    if (this.grob && this.updateGrob(dt)) return; // destroyed by him
    if (!this.grob?.awake && this.updateHazards(dt)) return; // destroyed

    if (this.inZone) {
      this.air = Math.min(stats.value('air'), this.air + stats.value('air') * SPACE.station.airFill * dt);
      this.airless = 0;
      this.ui.countdown(null);
      this.updateDock();
      return;
    }
    this.away = true;
    this.furthest = Math.max(this.furthest, this.home?.metres ?? 0);
    this.usedBay = null;
    stats.fuel = Math.max(0, stats.fuel - SPACE.fuel.burn * dt * (pod.drillDir ? 1 : Math.hypot(pod.thrust.x, pod.thrust.y)));
    if (hadFuel && stats.fuel === 0) {
      this.ui.toast('Out of fuel!', ALERT, 2000);
      sound.sputter();
    }
    if (this.useAir(dt)) return; // suffocated
    // Out of fuel is only over once the pod has drifted to a stop.
    if (stats.fuel === 0 && !pod.drillDir && pod.speed < 0.2) this.die('Out of fuel');
  }

  // --- Grob ---

  get boss(): BossState | null {
    const { grob } = this;
    return grob?.awake ? { name: 'GROB', left: GROB.hits - grob.hits, hits: GROB.hits, color: moodColor(grob.mood) } : null;
  }

  // Once he's awake with the pod in range, it can't get away. It can if the
  // dynamite runs out, since then the fight can't be won.
  private updateFight(): void {
    const { grob, fight } = this;
    const armed = this.stats.items.includes('dynamite');
    if (!fight) {
      if (!grob?.awake || !armed || !this.nearGrob) return;
      const wall = new LockView(this, 'grob');
      wall.drawRing(grob.mid, GROB.lockRange);
      const started: Fight = { hits: grob.hits, shielded: [...grob.shielded], door: this.here(), wall, kits: 0 };
      this.fight = started;
      sound.slam();
      this.time.delayedCall(2100, () => this.fight === started && started.wall && this.mode === 'play' && this.ui.toast('The way out is shut', WARN, 2000));
      return;
    }
    if (fight.wall && !armed && !grob?.throwing) {
      this.openWay();
      this.time.delayedCall(1200, () => this.fight === fight && this.mode === 'play' && this.ui.toast('No dynamite. The exit is open', 0xffc531, 3000));
    }
    if (!fight.wall && !this.nearGrob) this.fight = null; // out alive: his wounds stay
  }

  private get nearGrob(): boolean {
    const { mid } = this.grob!;
    return Math.hypot(this.pod.cx / TILE - mid.x, this.pod.cy / TILE - mid.y) < GROB.lockRange;
  }

  private openWay(): void {
    this.fight?.wall?.destroy();
    if (this.fight) this.fight.wall = null;
  }

  private endFight(): void {
    this.openWay();
    this.fight = null;
  }

  get canRetry(): boolean {
    return this.fight !== null;
  }

  // Back to the start of the fight, with everything the pod had then.
  retryFight(): void {
    const { door } = this.fight!;
    track('boss_retry', { boss: 'grob' });
    this.field.restore(door.field);
    this.earth.stats = door.stats.clone();
    this.resetAround(door);
  }

  // Returns true if he destroyed the pod.
  private updateGrob(dt: number): boolean {
    const { pod, ui } = this;
    const grob = this.grob!;
    const { progress } = this.earth;
    const frame = grob.update(dt, pod);
    if (frame.changed.length) this.grobView!.redraw();
    if (frame.woke) {
      const met = progress.grobFound;
      progress.grobFound = true;
      this.earth.keepProgress();
      track('grob_woke', { hits: grob.hits });
      this.hazards.reset(); // nothing else flies about during the fight
      sound.grobGroan();
      this.speak(met ? pick(LINES.back) : LINES.woke);
      if (grob.hits === 0) this.tip('start', 3400);
    }
    if (frame.aimed) sound.laserAim();
    if (frame.fired) sound.laser(grob.lasers.some((l) => l.sweep !== 0));
    if (frame.crushed) {
      this.grobView!.crush(pod.cx, pod.cy);
      sound.slam();
      this.speak(pick(LINES.crush));
      this.tip('slow', 2800);
    }
    if (frame.reason === 'shield') {
      sound.zap();
      this.tip('closed', 0);
    }
    if (frame.reason === 'laser' && this.stats.value('shield') > 0) this.tip('pierce', 0);
    const reason = { laser: 'Shot by Grob', crush: 'Crushed by Grob', shield: 'Burned by Grob' }[frame.reason ?? 'laser'];
    return frame.damage > 0 && this.damagePod(frame.damage, reason);
  }

  private onGrobBlast(result: GrobBlast): void {
    const grob = this.grob!;
    if (result === 'short') return this.tip('short', 0);
    const { mid } = grob;
    const { progress } = this.earth;
    progress.grobHits = grob.hits;
    track(result === 'hit' ? 'grob_hit' : 'grob_defeated', { hits: grob.hits, play_minutes: Math.round(progress.playTime / 60), trips: progress.trips, deaths: progress.deaths });
    this.grobView!.hit((this.pod.cx + mid.x * TILE) / 2, (this.pod.cy + mid.y * TILE) / 2);
    this.cameras.main.shake(400, 0.014);
    sound.grobGroan();
    if (result === 'defeated') return this.beatGrob();
    this.ui.toast(`Grob hit! ${grob.hits} of ${GROB.hits}`, moodColor(grob.mood, 2), 1500);
    this.speak(grob.mood === 2 ? LINES.red[(grob.hits - 4) % LINES.red.length] : LINES.hit[(grob.hits - 1) % LINES.hit.length]);
    this.earth.keepProgress();
  }

  private beatGrob(): void {
    const { progress } = this.earth;
    this.winning = true;
    progress.grobDefeated = true;
    this.endFight();
    this.earth.keepProgress();
    this.earth.rewardInSpace(GROB.reward);
    this.ui.countdown(null);
    this.speak(LINES.defeated);
    this.grobView!.defeat();
    sound.gorlabDefeat();
    this.cameras.main.shake(2000, 0.015);
    this.time.delayedCall(700, () => {
      // His hull fades away over what's left of it.
      this.field.overlay = null;
      this.field.addWreck();
      this.grob = null;
      this.rocks.clear();
    });
    this.time.delayedCall(2800, () => {
      this.winning = false;
      this.mode = 'menu';
      const { playTime, trips, deaths } = progress;
      this.ui.showEnding({ boss: 'grob', reward: GROB.reward, playTime, trips, deaths });
    });
  }

  private speak(line: string): void {
    this.ui.say(line, moodColor(this.grob!.mood, 2), 2200);
  }

  // Each tip shows once a visit, after `wait` ms.
  private tip(key: keyof typeof TIPS, wait: number): void {
    if (this.grobTips.has(key)) return;
    this.grobTips.add(key);
    this.time.delayedCall(wait, () => this.mode === 'play' && !this.winning && this.ui.say(TIPS[key], 0xffffff, 4000));
  }

  // Seconds to show before he crushes the way in, or null when the pod isn't in it.
  private get crushCount(): number | null {
    const left = this.grob?.crushIn ?? null;
    return left === null ? null : Math.ceil(left);
  }

  // Returns true if the pod was lost.
  private updateHazards(dt: number): boolean {
    const { hazards, pod, ui } = this;
    const wasPulled = hazards.pulled;
    const { x, y, width, height } = this.cameras.main.worldView;
    const frame = hazards.update(dt, pod, { x: x / TILE, y: y / TILE, width: width / TILE, height: height / TILE });
    for (const b of frame.broken) {
      this.podView.burst(b.x * TILE, b.y * TILE, 0xffa13b);
      if (!frame.hit && this.cameras.main.worldView.contains(b.x * TILE, b.y * TILE)) sound.dig();
    }
    if (frame.flare === 'warning') {
      ui.toast('Solar flare! Get behind rock', WARN, 4300);
      ui.say(`The light comes from the ${hazards.flare!.dir > 0 ? 'left' : 'right'}.`, 0xffd84d, 4300);
      sound.flareWarning();
    } else if (frame.flare === 'burning') {
      ui.toast('Stay in the shade', WARN, 3400);
      sound.flare();
    }
    if (hazards.pulled && !wasPulled) {
      ui.toast('Gravity well!', 0xe6a4ff, 1500);
      sound.well();
      if (!this.warnedOfWell) ui.say("Keep thrusting away, or it pulls you in. Too close and you can't get out.", 0xe6a4ff, 5000);
      this.warnedOfWell = true;
    }
    if (frame.swallowed) {
      this.die('Lost in a gravity well');
      return true;
    }
    return frame.damage > 0 && this.damagePod(frame.damage * (1 - this.stats.value('shield')), frame.hit ? 'Hit by a meteoroid' : 'Burned by a solar flare');
  }

  // Takes hull off the pod; returns true if that destroyed it.
  private damagePod(amount: number, reason: string): boolean {
    const { stats } = this;
    stats.hull -= amount;
    const now = this.time.now;
    if (amount >= 1 || now - this.hurtFxAt > 250) {
      this.hurtFxAt = now;
      this.podView.hit();
      sound.clank();
      this.cameras.main.shake(150, 0.004 + Math.min(amount, 10) * 0.001);
    }
    if (stats.hull > 0) return false;
    stats.hull = 0;
    this.die(reason);
    return true;
  }

  // Returns true once there has been no air for too long.
  private useAir(dt: number): boolean {
    const hadAir = this.air > 0;
    this.air = Math.max(0, this.air - dt);
    if (this.air > 0) {
      this.airless = 0;
      this.ui.countdown(this.crushCount, true);
      return false;
    }
    if (hadAir) {
      this.ui.toast('Out of air!', ALERT, 2000);
      sound.sputter();
    }
    this.airless += dt;
    this.ui.countdown(Math.ceil(SPACE.air.grace - this.airless));
    if (this.airless < SPACE.air.grace) return false;
    this.die('Out of air');
    return true;
  }

  // Each tank is low once it holds less than it takes to fly straight home with
  // a margin, and critical below the bare flight.
  private updateAlarms(playing: boolean): void {
    const { stats, pod, field } = this;
    const time = field.fromStation(pod.cx / TILE, pod.cy / TILE) / SPACE.speed;
    const { air, fuel } = SPACE;
    const needFuel = time * fuel.burn;
    this.airMark = time > 0 ? time * air.homeMargin + air.homeBuffer : 0;
    this.fuelMark = time > 0 ? needFuel * fuel.homeMargin + fuel.homeBuffer : 0;
    const alarm = (left: number, need: number, mark: number): Alarm => (!playing || time === 0 || left > mark ? 'ok' : left > need ? 'low' : 'critical');
    const before = [this.airState, this.fuelState];
    this.airState = alarm(this.air, time, this.airMark);
    this.fuelState = alarm(stats.fuel, needFuel, this.fuelMark);
    if (before[0] === 'ok' && this.airState !== 'ok' && this.air > 0) this.ui.toast('Low air: head home', WARN, 2000);
    else if (before[1] === 'ok' && this.fuelState !== 'ok' && stats.fuel > 0) this.ui.toast('Low fuel: head home', WARN, 2000);
  }

  // Where the pod is, for the play stats.
  get area(): string {
    return this.inZone ? 'Station' : this.field.beltAt(this.pod.cx / TILE, this.pod.cy / TILE).name;
  }

  // Metres and direction (radians) to the station, or null when at it.
  get home(): { metres: number; angle: number } | null {
    if (this.inZone) return null;
    const dx = this.field.mid.x - this.pod.cx / TILE;
    const dy = this.field.mid.y - this.pod.cy / TILE;
    return { metres: Math.round(Math.hypot(dx, dy) * METRES_PER_TILE), angle: Math.atan2(dy, dx) };
  }

  // Points to the nearest of each ore the scanner knows, unless one is already in view.
  private updateScan(dt: number): void {
    this.scanIn -= dt;
    if (this.scanIn > 0) return;
    this.scanIn = 0.25;
    const { pod, stats, field } = this;
    const [x, y] = [pod.cx / TILE, pod.cy / TILE];
    const range = stats.value('scanner');
    const view = this.cameras.main.worldView;
    this.scan = !range
      ? []
      : field.nearestOres(x, y, range, stats.levels.scanner).flatMap((hit, ore): ScanHit[] => {
          if (!hit || view.contains(hit.x * TILE, hit.y * TILE)) return [];
          return [{ angle: Math.atan2(hit.y - y, hit.x - x), color: SPACE_ORES[ore].color }];
        });
  }

  private onDug({ col, row, cell }: Dug): void {
    const [x, y] = [(col + 0.5) * TILE, (row + 0.5) * TILE];
    const ore = cell - Cell.FirstOre;
    this.redrawCell(col, row);
    this.podView.burst(x, y, cell === Cell.Ice ? ICE_BLUE : (SPACE_ORES[ore]?.color ?? (cell === Cell.Plate ? PLATE_GREY : rockColor(this.field.rock(col, row)))));
    if (cell === Cell.Ice) {
      this.air = Math.min(this.stats.value('air'), this.air + SPACE.air.ice);
      this.ui.toast(`+${SPACE.air.ice} s air`, ICE_BLUE);
      sound.air();
      return;
    }
    sound.dig();
    if (ore < 0) return;
    const { name, color } = SPACE_ORES[ore];
    const { stats } = this;
    if (stats.cargoFull) {
      this.ui.toast(`Cargo full: ${name} lost`, 0xff6b6b);
      sound.nope();
      return;
    }
    stats.cargo[FIRST_SPACE_ORE + ore]++;
    this.ui.oreCollected(FIRST_SPACE_ORE + ore, x, y);
    sound.ore(ore + 4);
    if (stats.cargoFull) {
      this.ui.toast('Cargo full: sell at the station', WARN, 2000);
      sound.nope(0.3);
    } else this.ui.toast(`+${name}`, color);
  }

  private redrawCell(col: number, row: number): void {
    if (this.field.inGrob(col, row)) this.grobView!.redraw();
    else this.rocks.dug(col, row);
  }

  private dustColor(col: number, row: number): number {
    return this.field.get(col, row) === Cell.Plate ? PLATE_GREY : rockColor(this.field.rock(col, row));
  }

  // Stopping in a bay, or beside the rocket, opens it. Leave to use it again.
  private updateDock(): void {
    const { pod } = this;
    const bay = this.field.bayAt(pod.cx / TILE, pod.cy / TILE);
    if (!bay) this.usedBay = null;
    else if (bay !== this.usedBay && pod.speed < SPACE.dockSpeed) {
      this.usedBay = bay;
      this.mode = 'menu';
      pod.vx = 0;
      pod.vy = 0;
      if (this.away) {
        this.earth.progress.trips++;
        const { cargoValue, cargoCount, fuel, hull } = this.stats;
        track('trip_end', { cargo_value: cargoValue, cargo_count: cargoCount, fuel: Math.round(fuel), hull: Math.round(hull), trip_furthest_m: this.furthest });
      }
      this.away = false;
      this.furthest = 0;
      this.takeSnapshot();
      this.ui.showBuilding(bay.kind);
    }
  }

  // --- Level: what the interface calls ---

  useItem(slot: number): void {
    const key = this.stats.itemStacks[slot]?.key;
    if (this.mode !== 'play' || !key || this.grob?.throwing || this.winning) return;
    const refused = this.applyItem(key);
    if (refused === null) {
      this.stats.takeItem(key);
      track('item_used', { item: key });
    } else {
      this.ui.toast(refused, WARN);
      sound.nope();
    }
  }

  // Returns why the item can't be used, or null once it has been.
  private applyItem(key: ItemKey): string | null {
    switch (key) {
      case 'fuel':
        return refill(this.stats, key);
      case 'repair': {
        const { fight } = this;
        if (fight && fight.kits >= KITS_PER_FIGHT) return 'One repair kit per fight';
        const refused = refill(this.stats, key);
        if (refused === null && fight) fight.kits++;
        return refused;
      }
      case 'air':
        if (this.air >= this.stats.value('air') - 0.5) return 'Air is full';
        this.air = this.stats.value('air');
        sound.air();
        return null;
      case 'dynamite':
        this.blast();
        return null;
      case 'teleport':
        if (this.fight?.wall) return "Teleport won't work here";
        if (this.inZone) return 'Already at the station';
        this.goToStation();
        this.endFight();
        this.calmGrob();
        this.hazards.reset();
        this.cameras.main.centerOn(this.pod.cx, this.pod.cy);
        this.cameras.main.flash(300, 170, 140, 255);
        sound.teleport();
        return null;
      case 'thrusters':
        return 'Only for landing on Earth';
    }
  }

  // Clears the cells around the pod. Ore and ice caught in it are lost.
  private blast(): void {
    const { pod, field } = this;
    const atGrob = this.grob?.blast(pod);
    if (atGrob) this.onGrobBlast(atGrob);
    if (atGrob === 'hit' || atGrob === 'defeated') {
      sound.boom();
      return;
    }
    const [pc, pr] = [Math.floor(pod.cx / TILE), Math.floor(pod.cy / TILE)];
    for (let row = pr - DYNAMITE_RADIUS; row <= pr + DYNAMITE_RADIUS; row++) {
      for (let col = pc - DYNAMITE_RADIUS; col <= pc + DYNAMITE_RADIUS; col++) {
        if (!field.drillable(col, row)) continue;
        this.podView.burst((col + 0.5) * TILE, (row + 0.5) * TILE, this.dustColor(col, row));
        field.dig(col, row);
        this.redrawCell(col, row);
      }
    }
    pod.stopDrill();
    this.cameras.main.shake(300, 0.012);
    sound.boom();
  }

  // He goes back to sleep when the pod is lost or teleports away.
  private calmGrob(): void {
    if (!this.grob) return;
    this.grob.calm();
    this.grobView!.redraw();
    this.cameras.main.setFollowOffset(0, 0);
  }

  pause(): void {
    if (this.mode !== 'play' || this.winning) return;
    this.mode = 'menu';
    this.ui.showPause();
  }

  resume(): void {
    this.mode = 'play';
  }

  startPlaying(): void {
    this.mode = 'play';
    this.earth.keepStorage();
  }

  // Leaving a bay: mined-out asteroids grow back while the pod is docked.
  closeMenu(): void {
    this.mode = 'play';
    if (!this.toldOfGrob && !this.earth.progress.grobFound && this.field.reachedDeep) {
      this.toldOfGrob = true;
      this.ui.say("Something big is out in deep space. It's on your map, in the pause menu.", 0x7dffb4, 5000);
    }
    if (this.field.regrow(this.pod.cx / TILE, this.pod.cy / TILE)) this.rocks.clear();
    this.takeSnapshot();
  }

  launchRocket(): void {
    this.mode = 'menu';
    this.podView.sprite.setVisible(false);
    blastOff(this, this.rocket, () => {
      this.takeSnapshot();
      this.earth.returnToEarth();
    });
  }

  // Draws the map into a texture and returns its key.
  map(): string {
    const { grobFound, grobDefeated } = this.earth.progress;
    const mark = grobFound || grobDefeated ? 'found' : this.field.reachedDeep ? 'unknown' : 'hidden';
    return drawMap(this, this.field, { x: this.pod.cx / TILE, y: this.pod.cy / TILE }, mark);
  }

  private die(reason: string): void {
    this.mode = 'dead';
    // His wounds go back to what they were, or players could win by losing.
    if (this.fight && this.grob) {
      this.grob.heal(this.fight.hits, this.fight.shielded);
      this.earth.progress.grobHits = this.fight.hits;
    }
    clearSpot();
    this.earth.countDeath(reason, { trip_furthest_m: this.furthest });
    this.ui.countdown(null);
    this.ui.say(''); // clears any tip still showing
    this.cameras.main.shake(300, 0.012);
    sound.crash();
    this.ui.showDeath(reason);
  }

  // Back at the station as it was at the last stop. What was explored stays on the map.
  continueAfterDeath(): void {
    this.field.restore(this.earth.rollBackInSpace());
    if (this.earth.progress.grobDefeated) this.field.addWreck(); // he fell after the last stop
    this.goToStation();
    this.resetAround({ ...this.pod.spot, air: this.stats.value('air'), airless: 0 });
    this.usedBay = null;
    this.away = false;
    this.furthest = 0;
    this.takeSnapshot(); // for the map
  }

  private resetAround({ x, y, air, airless }: Omit<Here, 'field' | 'stats'>): void {
    this.endFight();
    this.calmGrob();
    this.rocks.clear();
    this.hazards.reset();
    this.pod.returnTo({ x, y });
    this.air = air;
    this.airless = airless;
    this.cameras.main.centerOn(this.pod.cx, this.pod.cy);
    this.mode = 'play';
  }

  // Never roll back to a stop you couldn't leave: no fuel, and nothing to buy it with.
  private takeSnapshot(): void {
    const { fuel, money, cargoValue } = this.stats;
    if (fuel < FUEL.minSnapshot && money + cargoValue < FUEL.minSnapshot * ECONOMY.fuelPrice * 5) return;
    this.earth.saveInSpace(this.field.save());
  }
}

function pick<T>(options: T[]): T {
  return options[Math.floor(Math.random() * options.length)];
}
