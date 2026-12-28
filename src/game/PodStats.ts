import { BASE_LEVELS, ECONOMY, FALL, ITEM_REFILL_MARKUP, ITEMS, ORES, PHYSICS, SKY, UPGRADE_PRICES, UPGRADES, type ItemKey, type UpgradeKey } from '../config';

export interface ItemStack {
  key: ItemKey;
  count: number;
}

// Money, fuel, hull, cargo, items and upgrade levels, plus the surface services that change them.
export class PodStats {
  levels: Record<UpgradeKey, number> = { drill: 0, hull: 0, engine: 0, fuel: 0, cargo: 0, slots: 0, padding: 0, air: 0, shield: 0, scanner: 0 };
  skyOpen = false; // set by the game from Gorlab's fate; not saved
  money = ECONOMY.startMoney;
  deepest = 0; // deepest row reached, in tiles below the surface; earthquakes start past a depth
  fuel = this.value('fuel');
  hull = this.value('hull');
  cargo: number[] = ORES.map(() => 0); // count per ore
  items: ItemKey[] = []; // in the order bought; see itemStacks for how they fill the slots

  value(key: UpgradeKey, level = this.levels[key]): number {
    return UPGRADES[key].values[level];
  }

  get fuelCapacity(): number {
    return this.value('fuel');
  }

  get maxHull(): number {
    return this.value('hull');
  }

  get cargoCapacity(): number {
    return this.value('cargo');
  }

  get drillSpeed(): number {
    return this.value('drill');
  }

  get enginePower(): number {
    return this.value('engine');
  }

  // Price of the next level, or null when maxed.
  upgradePrice(key: UpgradeKey): number | null {
    const level = this.levels[key];
    const def = UPGRADES[key];
    if (level + 1 >= def.values.length) return null;
    if (!this.skyOpen && (def.skyOnly || level + 1 >= BASE_LEVELS)) return null;
    return (def.prices ?? UPGRADE_PRICES)[level];
  }

  buyUpgrade(key: UpgradeKey): boolean {
    const price = this.upgradePrice(key);
    if (price === null || price > this.money) return false;
    this.money -= price;
    this.levels[key]++;
    // A new hull or tank comes repaired or full.
    if (key === 'hull') this.hull = this.maxHull;
    if (key === 'fuel') this.fuel = this.fuelCapacity;
    return true;
  }

  // A hard landing can break sky ore: the harder the landing, the more, less
  // whatever padding catches. Returns how many pieces were lost.
  shatter(impact: number): number {
    const severity = Math.min(1, Math.max(0, (impact - FALL.safeSpeed) / (PHYSICS.maxFall - FALL.safeSpeed)));
    const chance = severity * SKY.maxShatter * (1 - this.value('padding'));
    let lost = 0;
    ORES.forEach((ore, i) => {
      if (!ore.sky || ore.hoard) return;
      for (let n = this.cargo[i]; n > 0; n--) {
        if (Math.random() < chance) {
          this.cargo[i]--;
          lost++;
        }
      }
    });
    return lost;
  }

  get cargoCount(): number {
    return this.cargo.reduce((a, b) => a + b, 0);
  }

  get cargoValue(): number {
    return this.cargo.reduce((sum, n, i) => sum + n * ORES[i].price, 0);
  }

  get cargoFull(): boolean {
    return this.cargoCount >= this.cargoCapacity;
  }

  // Cost to fill the tank, and what the player can actually afford.
  fuelQuote(): { litres: number; cost: number } {
    const litres = Math.min(this.fuelCapacity - this.fuel, this.money / ECONOMY.fuelPrice);
    return { litres, cost: Math.ceil(litres * ECONOMY.fuelPrice) };
  }

  buyFuel(): void {
    const { litres, cost } = this.fuelQuote();
    this.fuel += litres;
    this.money -= Math.min(cost, this.money);
  }

  repairQuote(): { points: number; cost: number } {
    const points = Math.min(this.maxHull - this.hull, this.money / ECONOMY.repairPrice);
    return { points, cost: Math.ceil(points * ECONOMY.repairPrice) };
  }

  repair(): void {
    const { points, cost } = this.repairQuote();
    this.hull += points;
    this.money -= Math.min(cost, this.money);
  }

  itemPrice(key: ItemKey): number {
    if (key === 'fuel') return Math.ceil(this.fuelCapacity * ECONOMY.fuelPrice * ITEM_REFILL_MARKUP);
    if (key === 'repair') return Math.ceil(this.maxHull * ECONOMY.repairPrice * ITEM_REFILL_MARKUP);
    return ITEMS[key].price!;
  }

  get itemSlots(): number {
    return this.value('slots');
  }

  // What each slot holds. Some items share a slot, up to ITEMS[key].stack of them.
  get itemStacks(): ItemStack[] {
    const stacks: ItemStack[] = [];
    for (const key of this.items) {
      const open = stacks.find((s) => s.key === key && s.count < (ITEMS[key].stack ?? 1));
      if (open) open.count++;
      else stacks.push({ key, count: 1 });
    }
    return stacks;
  }

  // Room for one more. An older save can hold more items than slots; they stay until used.
  hasRoomFor(key: ItemKey): boolean {
    const stacks = this.itemStacks;
    return stacks.length < this.itemSlots || stacks.some((s) => s.key === key && s.count < (ITEMS[key].stack ?? 1));
  }

  // The last of its kind goes, so the slots keep their order.
  takeItem(key: ItemKey): void {
    const i = this.items.lastIndexOf(key);
    if (i >= 0) this.items.splice(i, 1);
  }

  buyItem(key: ItemKey): boolean {
    const price = this.itemPrice(key);
    if (!this.hasRoomFor(key) || price > this.money) return false;
    this.money -= price;
    this.items.push(key);
    return true;
  }

  sellAll(): number {
    const value = this.cargoValue;
    this.money += value;
    this.cargo.fill(0);
    return value;
  }

  clone(): PodStats {
    const copy = new PodStats();
    copy.levels = { ...this.levels };
    copy.money = this.money;
    copy.deepest = this.deepest;
    copy.skyOpen = this.skyOpen;
    copy.fuel = this.fuel;
    copy.hull = this.hull;
    copy.cargo = [...this.cargo];
    copy.items = [...this.items];
    return copy;
  }
}
