import Phaser from 'phaser';
import { setStatsOn, statsOn, track } from '../analytics';
import { ECONOMY, FUEL, ITEMS, MAX_ITEM_SLOTS, METRES_PER_TILE, ORES, UPGRADES, type ItemKey, type UpgradeKey } from '../config';
import { sound } from '../audio/sound';
import { lastBackupAt, lastGood, movedBy, noteBackup, openCopy, pickBackupFile, playedGame, previousGame, replaceGame, saveBackupFile, type GameCopy } from '../game/backup';
import { isSaving } from '../game/save';
import { Joystick } from '../input/Joystick';
import { BossBar } from '../ui/BossBar';
import { Hud } from '../ui/Hud';
import { ItemBar } from '../ui/ItemBar';
import { ScanArrows } from '../ui/ScanArrows';
import { BELTS, SPACE_ORES } from '../space/config';
import type { BayKind } from '../space/Field';
import { markReleasesSeen, RELEASES, unseenReleases, type Release } from '../changelog';
import { installOption, onInstallChange, showInstallPrompt } from '../pwa';
import { Panel, type PanelButton, type PanelSpec } from '../ui/Panel';
import { onTap } from '../ui/tap';
import { textStyle } from '../ui/theme';
import type { GameScene } from './GameScene';
import type { Level } from './Level';

const PAUSED = 'Paused';
const TITLE = 'Dig Deep';

// Screen-space overlay: HUD, menus and touch controls, unaffected by camera zoom.
export class UIScene extends Phaser.Scene {
  joystick!: Joystick;
  private hud!: Hud;
  private bossBar!: BossBar;
  private panel!: Panel;
  private glow!: Phaser.GameObjects.Image;
  private itemBar!: ItemBar;
  private scanArrows!: ScanArrows;
  private threatMarks!: Phaser.GameObjects.Text[];
  private countdownText!: Phaser.GameObjects.Text;
  private checkedWhatsNew = false;

  constructor() {
    super('ui');
  }

  private get gameScene(): GameScene {
    return this.scene.get('game') as GameScene;
  }

  // Where the pod is: Earth or space.
  private get level(): Level {
    return this.gameScene.space ?? this.gameScene;
  }

  create(): void {
    this.input.addPointer(2);
    this.joystick = new Joystick(this);
    this.hud = new Hud(this);
    this.bossBar = new BossBar(this);
    this.panel = new Panel(this);
    this.makePauseButton();
    this.makeGlow();
    this.itemBar = new ItemBar(this, (slot) => this.level.useItem(slot));
    this.scanArrows = new ScanArrows(this);
    this.threatMarks = [0, 1, 2, 3, 4].map(() => this.add.text(0, 0, '!', textStyle(56, '#ff3b3b')).setOrigin(0.5).setStroke('#ffffff', 6).setVisible(false));
    this.countdownText = this.add.text(0, 0, '', textStyle(110)).setOrigin(0.5).setStroke('#000000', 10);

    const kb = this.input.keyboard!;
    kb.on('keydown-ESC', () => (this.panel.open ? this.panel.cancel() : this.level.pause()));
    kb.on('keydown-P', () => (this.panel.title === PAUSED ? this.panel.cancel() : this.level.pause()));
    ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'].slice(0, MAX_ITEM_SLOTS).forEach((k, slot) => kb.on(`keydown-${k}`, () => this.level.useItem(slot)));
  }

  // Top right, under the cash. Mostly for touch; desktop also has Esc and P.
  private makePauseButton(): void {
    const button = this.add.container(0, 0, [
      this.add.rectangle(0, 0, 36, 36, 0x000000, 0.45).setStrokeStyle(1, 0xffffff, 0.4),
      this.add.rectangle(-5, 0, 4, 14, 0xffffff),
      this.add.rectangle(5, 0, 4, 14, 0xffffff),
    ]);
    onTap(button.setSize(36, 36).setInteractive({ useHandCursor: true }), () => this.level.pause());
    const layout = () => button.setPosition(this.scale.width - 30, 58);
    layout();
    this.scale.on('resize', layout);
  }

  // Red glow around the screen edges, pulsing while fuel or air is critical.
  private makeGlow(): void {
    const size = 64;
    const tex = this.textures.createCanvas('glow', size, size)!;
    const ctx = tex.getContext();
    const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.4, size / 2, size / 2, size * 0.62);
    grad.addColorStop(0, 'rgba(255,40,40,0)');
    grad.addColorStop(1, 'rgba(255,40,40,0.6)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    tex.refresh();
    tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
    this.glow = this.add.image(0, 0, 'glow').setOrigin(0).setDepth(-1).setVisible(false);
    const layout = () => this.glow.setDisplaySize(this.scale.width, this.scale.height);
    layout();
    this.scale.on('resize', layout);
  }

  update(time: number, delta: number): void {
    const { gameScene: game, level } = this;
    const { stats } = level;
    const { space } = game;
    const { fuelMark, fuelState } = space ?? game;
    const airTank = stats.value('air');
    this.hud.update(
      {
        stats,
        fuel: { share: stats.fuel / stats.fuelCapacity, mark: fuelMark / stats.fuelCapacity, state: fuelState },
        ...(space
          ? { space: { air: { share: space.air / airTank, mark: space.airMark / airTank, state: space.airState }, home: space.home } }
          : { depth: (game.pod.row - game.world.surfaceRow + 1) * METRES_PER_TILE }),
      },
      time,
      delta / 1000,
    );
    this.showBossBar();
    this.itemBar.update(stats.itemStacks, stats.itemSlots);
    this.scanArrows.update(space?.scan ?? []);
    this.markThreats(space?.threats ?? [], time);
    const critical = fuelState === 'critical' || space?.airState === 'critical';
    this.glow.setVisible(critical).setAlpha(0.7 + 0.3 * Math.sin(time / 180));
  }

  // Messages move down to clear it.
  private showBossBar(): void {
    this.hud.drop = this.bossBar.update(this.gameScene.space?.boss ?? null);
  }

  // A flashing "!" at the edge of the screen where each meteoroid will come in.
  private markThreats(threats: readonly { x: number; y: number }[], time: number): void {
    const { width, height } = this.scale;
    const inset = (at: number, size: number) => Phaser.Math.Clamp(at * size, 28, size - 28);
    this.threatMarks.forEach((mark, i) => {
      const t = threats[i];
      mark.setVisible(!!t && Math.floor(time / 130) % 3 !== 0);
      if (t) mark.setPosition(inset(t.x, width), inset(t.y, height));
    });
  }

  // Seconds of life left once the air is gone, or until Grob crushes the pod; null hides it.
  // low: in the bottom half, clear of what he says.
  countdown(seconds: number | null, low = false): void {
    const { width, height } = this.scale;
    this.countdownText.setText(seconds === null ? '' : `${seconds}`).setPosition(width / 2, height * (low ? 0.69 : 0.32));
  }

  // A big flashing "!" and a message, while the game camera shakes.
  earthquake(): void {
    const { width, height } = this.scale;
    const mark = this.add.text(width / 2, height / 2 - 40, '!', textStyle(160, '#ff3b3b')).setOrigin(0.5).setStroke('#ffffff', 10).setDepth(90);
    this.tweens.add({
      targets: mark,
      alpha: { from: 1, to: 0.15 },
      duration: 160,
      yoyo: true,
      repeat: 4,
      onComplete: () => mark.destroy(),
    });
    this.toast('Earthquake! Tunnels shifted', 0xff6b6b, 2500);
  }

  toast(message: string, color?: number, hold?: number): void {
    this.showBossBar();
    this.hud.toast(message, color, hold);
  }

  say(message: string, color?: number, hold?: number): void {
    this.showBossBar();
    this.hud.say(message, color, hold);
  }

  // World position (px) of a just-collected ore, for the fly-to-cargo effect.
  oreCollected(oreIndex: number, worldX: number, worldY: number): void {
    const cam = (this.gameScene.space ?? this.gameScene).cameras.main;
    const x = (worldX - cam.worldView.x) * cam.zoom;
    const y = (worldY - cam.worldView.y) * cam.zoom;
    this.hud.flyToCargo(`ore${oreIndex}`, x, y);
  }

  private showPanel(spec: PanelSpec): void {
    this.panel.show(spec);
    this.joystick.setEnabled(false);
  }

  private hidePanel(): void {
    this.panel.hide();
    this.joystick.setEnabled(true);
  }

  showBuilding(kind: BayKind): void {
    const game = this.level;
    const place = this.gameScene.space ? 'space' : 'earth';
    const s = game.stats;
    const close = () => {
      this.hidePanel();
      game.closeMenu();
    };
    const closeButton: PanelButton = { label: 'Close', onClick: close };
    const refresh = () => this.showBuilding(kind);

    if (kind === 'rocket') {
      const ready = s.fuel >= FUEL.minSnapshot;
      const label = place === 'space' ? 'Fly to Earth' : 'Fly to the station';
      this.showPanel({
        title: 'Rocket',
        lines: [place === 'space' ? 'Flies back to the surface.' : 'Flies to a space station in the asteroid belts. You can fly back any time.', ...(ready ? [] : ['Buy some fuel first.'])],
        buttons: [{ label, disabled: !ready, onClick: () => (this.hidePanel(), game.launchRocket()) }, closeButton],
        onCancel: close,
      });
    } else if (kind === 'fuel') {
      const need = s.fuelCapacity - s.fuel;
      const q = s.fuelQuote();
      let buy: PanelButton;
      if (need < 0.05) buy = { label: 'Tank is full', disabled: true };
      else if (q.litres <= 0) buy = { label: 'Not enough cash', disabled: true };
      else {
        const label = q.litres < need - 0.05 ? `Buy ${q.litres.toFixed(1)} L` : 'Fill up';
        buy = { label, detail: `$${q.cost}`, onClick: () => (s.buyFuel(), sound.fill(), refresh()) };
      }
      this.showPanel({
        title: 'Fuel',
        lines: [['Tank', `${s.fuel.toFixed(1)} / ${s.fuelCapacity} L`], ['Price', `$${ECONOMY.fuelPrice} per litre`], ['Cash', `$${s.money.toLocaleString()}`]],
        buttons: [buy, closeButton],
        onCancel: close,
      });
    } else if (kind === 'sell') {
      const lines = ORES.flatMap((ore, i): [string, string][] => {
        const n = s.cargo[i];
        return n ? [[`${ore.name} x${n}`, `$${(n * ore.price).toLocaleString()}`]] : [];
      });
      const value = s.cargoValue;
      this.showPanel({
        title: 'Sell',
        lines: lines.length ? [...lines, ['Total', `$${value.toLocaleString()}`]] : ['Cargo bay is empty'],
        buttons: [
          value > 0
            ? { label: 'Sell all', detail: `$${value.toLocaleString()}`, onClick: () => (s.sellAll(), sound.coin(), this.toast(`+$${value}`, 0xffe066), refresh()) }
            : { label: 'Nothing to sell', disabled: true },
          closeButton,
        ],
        onCancel: close,
      });
    } else if (kind === 'shop') {
      const keys = (Object.keys(UPGRADES) as UpgradeKey[]).filter((key) => (s.skyOpen || !UPGRADES[key].skyOnly) && (UPGRADES[key].only ?? place) === place);
      if (place === 'space') keys.sort((a, b) => Number(UPGRADES[b].only === 'space') - Number(UPGRADES[a].only === 'space')); // new here, so first
      const buttons = keys.map((key): PanelButton => {
        const { name, format } = UPGRADES[key];
        const price = s.upgradePrice(key);
        const current = format(s.value(key));
        if (price === null) return { label: `${name} ${current}`, detail: 'max', disabled: true };
        const label = `${name} ${current} → ${format(s.value(key, s.levels[key] + 1))}`;
        const detail = `$${price.toLocaleString()}`;
        if (price > s.money) return { label, detail, disabled: true };
        const buy = () => s.buyUpgrade(key) && track('upgrade_bought', { upgrade: key, level: s.levels[key], price, money: Math.round(s.money) });
        return { label, detail, onClick: () => (buy(), sound.upgrade(), this.toast(`${name} upgraded`, 0xc39bff), refresh()) };
      });
      this.showPanel({
        title: 'Shop',
        lines: [['Cash', `$${s.money.toLocaleString()}`]],
        buttons: [...buttons, closeButton],
        onCancel: close,
        plain: true,
      });
    } else {
      const need = s.maxHull - s.hull;
      const q = s.repairQuote();
      let fix: PanelButton;
      if (need < 0.05) fix = { label: 'Hull is fine', disabled: true };
      else if (q.points <= 0) fix = { label: 'Not enough cash', disabled: true };
      else {
        const label = q.points < need - 0.05 ? 'Repair some' : 'Repair';
        fix = { label, detail: `$${q.cost}`, onClick: () => (s.repair(), sound.repair(), refresh()) };
      }
      // Supplies: single-use items for the slots on the item bar.
      const keys = (Object.keys(ITEMS) as ItemKey[]).filter((key) => (ITEMS[key].only ?? place) === place);
      const supplies = keys.map((key): PanelButton => {
        const price = s.itemPrice(key);
        const detail = `$${price.toLocaleString()}`;
        const { name, icon } = ITEMS[key];
        const disabled = !s.hasRoomFor(key) || price > s.money;
        const buy = () => s.buyItem(key) && track('item_bought', { item: key, price });
        return { label: name, detail, icon, disabled, onClick: () => (buy(), sound.coin(), refresh()) };
      });
      this.showPanel({
        title: 'Repair',
        lines: [
          ['Hull', `${Math.ceil(s.hull)} / ${s.maxHull}`],
          ['Cash', `$${s.money.toLocaleString()}`],
          ['Item slots', `${s.itemStacks.length} / ${s.itemSlots} used`],
        ],
        buttons: [fix, ...supplies, closeButton],
        onCancel: close,
        plain: fix.disabled, // only highlight (and Enter) the repair itself, never a purchase
      });
    }
  }

  showPause(): void {
    const game = this.level;
    const back = () => this.showPause();
    const resume = () => {
      this.hidePanel();
      game.resume();
    };
    const touch = this.sys.game.device.input.touch;
    this.showPanel({
      title: PAUSED,
      lines: touch ? ['Drag on the left to move'] : [['Move', 'arrows or WASD'], ['Pause', 'Esc or P']],
      buttons: [
        { label: 'Resume', onClick: resume },
        ...(this.gameScene.space ? [{ label: 'Map', onClick: () => this.showMap(back) }] : []),
        this.soundButton(back),
        { label: statsOn() ? 'Share stats: on' : 'Share stats: off', onClick: () => (setStatsOn(!statsOn()), back()) },
        { label: 'Backup', onClick: () => this.showBackup(back) },
        { label: 'New game', onClick: () => this.confirmNewGame(back) },
      ],
      onCancel: resume,
    });
  }

  // The asteroid field, as far as it's been explored.
  private showMap(back: () => void): void {
    this.showPanel({
      title: 'Map',
      lines: BELTS.map((b): [string, string] => [b.name, b.ores.flatMap((n, i) => (n ? [SPACE_ORES[i].name] : [])).slice(-2).join(', ')]),
      image: this.gameScene.space!.map(),
      buttons: [{ label: 'Back', onClick: back }],
      onCancel: back,
    });
  }

  // Shown on load, over the surface or the station. Enter or the first button starts play.
  showTitle(resumed: boolean): void {
    // After an update, a returning player sees what's new first (once per load).
    if (!this.checkedWhatsNew) {
      this.checkedWhatsNew = true;
      const unseen = unseenReleases(resumed);
      markReleasesSeen();
      if (unseen.length) return this.showWhatsNew(unseen, () => this.showTitle(resumed));
    }
    const play = () => {
      this.hidePanel();
      this.level.startPlaying();
    };
    const back = () => this.showTitle(resumed);
    // The install button comes and goes as the browser offers it.
    onInstallChange(() => this.panel.title === TITLE && back());
    const install = installOption();
    this.showPanel({
      title: TITLE,
      big: true,
      lines: [resumed ? (this.gameScene.midTrip ? "Welcome back. You're where you left off." : 'Welcome back.') : 'Dig for ore. Sell it. Go deeper.', ...(isSaving() ? [] : ["This world is from a link, so it won't be saved."])],
      buttons: [
        { label: resumed ? 'Continue' : 'Play', onClick: play },
        { label: 'How to play', onClick: () => this.showHowTo(back) },
        ...(resumed ? [{ label: "What's new", onClick: () => this.showWhatsNew(RELEASES.slice(0, 3), back) }] : []),
        { label: 'Backup', onClick: () => this.showBackup(back) },
        ...(resumed ? [{ label: 'New game', onClick: () => this.confirmNewGame(back) }] : []),
        this.soundButton(back),
        ...(install === 'prompt' ? [{ label: 'Install app', onClick: () => showInstallPrompt() }] : []),
        ...(install === 'ios' ? [{ label: 'Install app', onClick: () => this.showIosInstall(back) }] : []),
      ],
    });
  }

  // Toggles sound, then redraws the menu it is on.
  private soundButton(redraw: () => void): PanelButton {
    return { label: sound.muted ? 'Sound: off' : 'Sound: on', onClick: () => (sound.toggleMute(), redraw()) };
  }

  private showIosInstall(back: () => void): void {
    this.showPanel({
      title: 'Install app',
      lines: [
        'Tap Share in your browser (in Safari it may be under ···), then Add to Home Screen.',
        ...(playedGame() ? ['The app starts a new game. To bring this one, save a backup file first, then load it in the app.'] : []),
      ],
      buttons: [{ label: 'Got it', onClick: back }],
      onCancel: back,
    });
  }

  // Release notes, newest first. With more than one release, each gets its title.
  private showWhatsNew(releases: Release[], back: () => void): void {
    const lines = releases.flatMap((r) => [...(releases.length > 1 ? [r.title] : []), ...r.notes.map((n) => `- ${n}`)]);
    this.showPanel({
      title: "What's new",
      lines,
      buttons: [{ label: 'Got it', onClick: back }],
      onCancel: back,
    });
  }

  private showHowTo(back: () => void): void {
    const touch = this.sys.game.device.input.touch;
    this.showPanel({
      title: 'How to play',
      lines: [
        'Drill down and collect ore.',
        'Sell it at the surface, then',
        'buy upgrades at the shop.',
        'Watch your fuel and hull:',
        'refuel and repair up top.',
        'Buy items at the repair shop;',
        touch ? 'tap one to use it.' : 'number keys use them.',
        touch ? 'Drag on the left to move.' : 'Move with arrows or WASD.',
      ],
      buttons: [{ label: 'Got it', onClick: back }],
      onCancel: back,
    });
  }

  private confirmNewGame(back: () => void): void {
    const played = playedGame();
    const older = played && previousGame();
    const kept = played && !openCopy(played) ? 'Your save is kept in Backup, for when it opens again.' : 'You can bring this one back from Backup.';
    this.showPanel({
      title: 'New game?',
      lines: [`Starts a new world. ${kept}`, ...(older ? [`It replaces the previous game kept there${cashOf(older)}.`] : [])],
      buttons: [
        { label: 'Start new game', onClick: () => this.gameScene.newGame() || this.showStorageFull(back) },
        { label: 'Back', onClick: back },
      ],
      onCancel: back,
    });
  }

  // Shown instead of the title when there is a save but it won't open. Nothing
  // is saved until the player picks, so the save stays as it was.
  showSaveProblem(): void {
    const back = () => this.showSaveProblem();
    const good = lastGood();
    this.showPanel({
      title: "Save didn't load",
      lines: ["Your save is kept, but this version can't open it. Use a backup, or start a new game for now."],
      buttons: [
        ...(good && openCopy(good) ? [{ label: 'Use last good copy', onClick: () => this.confirmLoad(good, 'Use this copy?', 'Use this copy', back) }] : []),
        { label: 'Load backup file', onClick: () => this.loadBackupFile(back) },
        { label: 'Start new game', onClick: () => this.confirmNewGame(back) },
      ],
    });
  }

  private showBackup(back: () => void): void {
    const again = () => this.showBackup(back);
    const playing = playedGame() !== null;
    const previous = previousGame();
    const at = lastBackupAt();
    this.showPanel({
      title: 'Backup',
      lines: playing
        ? [`Save a backup file of your last stop at the ${this.gameScene.space ? 'station' : 'surface'}. Load it on any device to carry on.`, ['Last backup', at === null ? 'Never' : daysAgo(at)]]
        : ['Load a backup file to carry on a game from another device.'],
      buttons: [
        ...(playing ? [{ label: 'Save backup file', onClick: () => void saveBackupFile().then((saved) => saved && this.panel.title === 'Backup' && again()) }] : []),
        { label: 'Load backup file', onClick: () => this.loadBackupFile(again) },
        ...(previous ? [this.previousButton(previous, again)] : []),
        { label: 'Back', onClick: back },
      ],
      onCancel: back,
    });
  }

  private previousButton(previous: GameCopy, back: () => void): PanelButton {
    const save = openCopy(previous);
    if (!save) return { label: 'Previous game', detail: "Can't open", disabled: true };
    return { label: 'Previous game', detail: `$${save.stats.money.toLocaleString()}`, onClick: () => this.confirmLoad(previous, 'Previous game', 'Play this game', back) };
  }

  private loadBackupFile(back: () => void): void {
    pickBackupFile((copy) => {
      if (copy) return this.confirmLoad(copy, 'Load backup?', 'Load backup', back, () => noteBackup(copy));
      this.showPanel({
        title: "Couldn't load file",
        lines: ["It isn't a Dig Deep backup, or this version can't open it."],
        buttons: [{ label: 'Back', onClick: back }],
        onCancel: back,
      });
    });
  }

  // What's in a copy, and what happens to the game it takes over from.
  private confirmLoad(copy: GameCopy, title: string, action: string, back: () => void, loaded?: () => void): void {
    const { money, deepest } = openCopy(copy)!.stats;
    const moved = movedBy(copy);
    const older = moved && previousGame();
    const load = () => {
      if (!replaceGame(copy)) return this.showStorageFull(back);
      loaded?.();
      this.gameScene.reload();
    };
    this.showPanel({
      title,
      lines: [
        ['Saved', when(copy.at)],
        ['Cash', `$${money.toLocaleString()}`],
        ['Deepest', `${deepest * METRES_PER_TILE} m`],
        ...(moved ? ['Your current game moves to Previous game.'] : []),
        ...(older && older.save !== copy.save ? [`It replaces the one kept there${cashOf(older)}.`] : []),
      ],
      buttons: [
        { label: action, onClick: load },
        { label: 'Back', onClick: back },
      ],
      onCancel: back,
    });
  }

  private showStorageFull(back: () => void): void {
    this.showPanel({
      title: 'Not enough space',
      lines: ["The browser has no room to keep both games, so nothing was changed."],
      buttons: [{ label: 'Back', onClick: back }],
      onCancel: back,
    });
  }

  // After a boss falls: what the run took, then carry on in the same world or start again.
  showEnding(summary: { boss: keyof typeof ENDINGS; reward: number; playTime: number; trips: number; deaths: number }): void {
    const minutes = Math.round(summary.playTime / 60);
    const time = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
    const { title, text } = ENDINGS[summary.boss];
    this.showPanel({
      title,
      lines: [
        text,
        ...(summary.reward ? [['Reward', `$${summary.reward.toLocaleString()}`] as [string, string]] : []),
        ['Time played', time],
        ['Trips', `${summary.trips}`],
        ['Pods lost', `${summary.deaths}`],
      ],
      buttons: [
        { label: 'Keep playing', onClick: () => (this.hidePanel(), this.level.resume()) },
        { label: 'New game', onClick: () => this.confirmNewGame(() => this.showEnding(summary)) },
      ],
    });
  }

  showDeath(reason: string): void {
    const game = this.level;
    const back = () => this.showDeath(reason);
    this.showPanel({
      title: reason,
      lines: [
        ...(game.canRetry ? ['Try the fight again with what you had when it began, or go home.'] : []),
        `${game.canRetry ? 'Home is' : 'Back to'} your last stop ${this.gameScene.space ? 'at the station' : 'on the surface'}. Anything mined since is lost.`,
      ],
      buttons: [
        ...(game.canRetry ? [{ label: 'Try again', onClick: () => (this.hidePanel(), game.retryFight()) }] : []),
        { label: game.canRetry ? 'Go home' : 'Continue', onClick: () => (this.hidePanel(), game.continueAfterDeath()) },
        { label: 'New game', onClick: () => this.confirmNewGame(back) },
      ],
    });
  }
}

const ENDINGS = {
  gorlab: { title: 'Gorlab is defeated', text: 'You reached the bottom of the world and won. The sky has opened above you, too: fly up.' },
  guams: { title: 'Guams is defeated', text: 'You reached the top of the sky and won. His hoard is yours: dig it out and sell it. A rocket has landed at the surface, too.' },
  grob: { title: 'Grob is defeated', text: 'You cleared deep space and won. Dark Matter is left in his wreck: dig it out and sell it.' },
};

function cashOf(copy: GameCopy): string {
  const save = openCopy(copy);
  return save ? ` ($${save.stats.money.toLocaleString()})` : '';
}

function when(at: number): string {
  return new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

function daysAgo(at: number): string {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(Date.now()) - midnight(at)) / 86_400_000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`;
}
