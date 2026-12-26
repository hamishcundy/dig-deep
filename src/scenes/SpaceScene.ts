import Phaser from 'phaser';
import { sound } from '../audio/sound';
import { DYNAMITE_RADIUS, ECONOMY, FUEL, METRES_PER_TILE, TILE, type ItemKey } from '../config';
import type { PodStats } from '../game/PodStats';
import { refill } from '../game/refill';
import { Controls } from '../input/Controls';
import { AsteroidView } from '../space/AsteroidView';
import { blastOff } from '../space/blastOff';
import { FIRST_SPACE_ORE, SPACE, SPACE_ORES } from '../space/config';
import { Cell, Field, STATION, type Bay } from '../space/Field';
import { drawMap, makeBackdrop, makeEarth, makeRocket, makeStation, rockColor, STATION_PAD } from '../space/spaceArt';
import { Hazards } from '../space/Hazards';
import { HazardView } from '../space/HazardView';
import { SpacePod, type Dug } from '../space/SpacePod';
import { SpacePodView } from '../space/SpacePodView';
import { textStyle } from '../ui/theme';
import type { GameScene } from './GameScene';
import type { Alarm, Level } from './Level';
import type { UIScene } from './UIScene';

const NO_INPUT = { x: 0, y: 0 };
const ICE_BLUE = 0x7fdcf7;
const WARN = 0xff8a3b;
const ALERT = 0xff3b3b;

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
  private mode: 'title' | 'play' | 'menu' | 'dead' = 'title';
  private earth!: GameScene;
  private ui!: UIScene;
  private controls!: Controls;
  private podView!: SpacePodView;
  private rocks!: AsteroidView;
  private hazards!: Hazards;
  private hazardView!: HazardView;
  private hurtFxAt = 0; // last time damage flashed and clanked, so steady burns don't spam
  private warnedOfWell = false; // the tip shows once a visit
  private backdrop!: Phaser.GameObjects.TileSprite;
  private planet!: Phaser.GameObjects.Image;
  private rocket!: Phaser.GameObjects.Image;
  private airless = 0; // seconds since the tank ran dry
  private usedBay: Bay | null = null;
  private away = false; // has left the station's zone since the last stop, for counting trips
  private scanIn = 0; // seconds until the scanner looks again

  constructor() {
    super('space');
  }

  get stats(): PodStats {
    return this.earth.stats;
  }

  // onTitle: the save was made here, so the title screen shows over the station.
  create({ onTitle }: { onTitle: boolean }): void {
    this.earth = this.scene.get('game') as GameScene;
    this.ui = this.scene.get('ui') as UIScene;
    const firstVisit = !this.earth.spaceState;
    this.field = new Field(this.earth.spaceState ?? Math.floor(Math.random() * 1e9));
    this.mode = onTitle ? 'title' : 'play';
    this.air = this.stats.value('air');
    this.airless = 0;
    this.usedBay = null;
    this.away = false;
    this.scan = [];
    this.threats = [];
    this.warnedOfWell = false;
    this.airState = this.fuelState = 'ok';

    this.drawScenery();
    this.rocks = new AsteroidView(this, this.field);
    this.pod = new SpacePod(this.field, 0, 0);
    this.goToStation();
    this.podView = new SpacePodView(this, this.pod);
    this.hazards = new Hazards(this.field);
    this.hazardView = new HazardView(this, this.field, this.hazards);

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

  private fit(): void {
    const { width, height } = this.scale;
    this.cameras.main.setZoom(Math.min(width, height) / (SPACE.tilesAcross * TILE));
  }

  // Stopped just outside the SELL bay.
  private goToStation(): void {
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

    const push = Math.hypot(pod.thrust.x, pod.thrust.y);
    const cell = pod.drillCell;
    sound.loops({
      engine: playing && push > 0.1 ? push * 0.6 : null,
      drill: playing && cell ? field.hardness(cell.col, cell.row) / 10 : null,
      lowFuel: (this.fuelState !== 'ok' && stats.fuel > 0) || (this.airState !== 'ok' && this.air > 0),
      cough: this.fuelState === 'critical' && stats.fuel > 0,
    });
    this.podView.update(playing ? dt : 0, this.mode === 'dead', cell ? rockColor(field.rock(cell.col, cell.row)) : 0xffffff);

    const view = this.cameras.main.worldView;
    this.rocks.update(view);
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
    this.earth.progress.playTime += dt;
    const hadFuel = stats.fuel > 0;
    // The station's zone is free: the engine runs on an empty tank there, and the air refills.
    const stick = hadFuel || this.inZone ? this.controls.read() : NO_INPUT;
    const dug = pod.update(dt, stick, stats.drillSpeed);
    if (dug) this.onDug(dug);
    if (pod.bump > SPACE.bumpSpeed * TILE) {
      this.cameras.main.shake(90, 0.003);
      sound.land(pod.bump / TILE);
    }
    field.explore(pod.cx / TILE, pod.cy / TILE);
    this.updateScan(dt);
    if (this.updateHazards(dt)) return; // destroyed

    if (this.inZone) {
      this.air = Math.min(stats.value('air'), this.air + stats.value('air') * SPACE.station.airFill * dt);
      this.airless = 0;
      this.ui.countdown(null);
      this.updateDock();
      return;
    }
    this.away = true;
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
      this.ui.countdown(null);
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
    this.rocks.dug(col, row);
    this.podView.burst(x, y, cell === Cell.Ice ? ICE_BLUE : (SPACE_ORES[ore]?.color ?? rockColor(this.field.rock(col, row))));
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
      if (this.away) this.earth.progress.trips++;
      this.away = false;
      this.takeSnapshot();
      this.ui.showBuilding(bay.kind);
    }
  }

  // --- Level: what the interface calls ---

  useItem(slot: number): void {
    const key = this.stats.items[slot];
    if (this.mode !== 'play' || !key) return;
    const refused = this.applyItem(key);
    if (refused === null) this.stats.items.splice(slot, 1);
    else {
      this.ui.toast(refused, WARN);
      sound.nope();
    }
  }

  // Returns why the item can't be used, or null once it has been.
  private applyItem(key: ItemKey): string | null {
    switch (key) {
      case 'fuel':
      case 'repair':
        return refill(this.stats, key);
      case 'air':
        if (this.air >= this.stats.value('air') - 0.5) return 'Air is full';
        this.air = this.stats.value('air');
        sound.air();
        return null;
      case 'dynamite':
        this.blast();
        return null;
      case 'teleport':
        if (this.inZone) return 'Already at the station';
        this.goToStation();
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
    const [pc, pr] = [Math.floor(pod.cx / TILE), Math.floor(pod.cy / TILE)];
    for (let row = pr - DYNAMITE_RADIUS; row <= pr + DYNAMITE_RADIUS; row++) {
      for (let col = pc - DYNAMITE_RADIUS; col <= pc + DYNAMITE_RADIUS; col++) {
        if (!field.drillable(col, row)) continue;
        this.podView.burst((col + 0.5) * TILE, (row + 0.5) * TILE, rockColor(field.rock(col, row)));
        field.dig(col, row);
        this.rocks.dug(col, row);
      }
    }
    pod.stopDrill();
    this.cameras.main.shake(300, 0.012);
    sound.boom();
  }

  pause(): void {
    if (this.mode !== 'play') return;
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
    return drawMap(this, this.field, { x: this.pod.cx / TILE, y: this.pod.cy / TILE });
  }

  private die(reason: string): void {
    this.mode = 'dead';
    this.earth.countDeath();
    this.ui.countdown(null);
    this.ui.say(''); // clears any tip still showing
    this.cameras.main.shake(300, 0.012);
    sound.crash();
    this.ui.showDeath(reason);
  }

  // Back at the station as it was at the last stop. What was explored stays on the map.
  continueAfterDeath(): void {
    this.field.restore(this.earth.rollBackInSpace());
    this.rocks.clear();
    this.hazards.reset();
    this.air = this.stats.value('air');
    this.airless = 0;
    this.usedBay = null;
    this.away = false;
    this.goToStation();
    this.cameras.main.centerOn(this.pod.cx, this.pod.cy);
    this.mode = 'play';
    this.takeSnapshot(); // for the map
  }

  // Never roll back to a stop you couldn't leave: no fuel, and nothing to buy it with.
  private takeSnapshot(): void {
    const { fuel, money, cargoValue } = this.stats;
    if (fuel < FUEL.minSnapshot && money + cargoValue < FUEL.minSnapshot * ECONOMY.fuelPrice * 5) return;
    this.earth.saveInSpace(this.field.save());
  }
}
