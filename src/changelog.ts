// Notes for the What's New panel, newest first. Every update players would
// notice gets an entry here, with the next id, as part of shipping it.

export interface Release {
  id: number;
  title: string;
  notes: string[];
}

export const RELEASES: Release[] = [
  {
    id: 12,
    title: 'Tougher bosses',
    notes: [
      'Bosses hit harder, and your shield no longer stops Grob.',
      'The way out shuts when a fight starts. It opens if you run out of dynamite.',
      'Lose a boss fight and you can try again from the start of it. The boss gets back the health he had then.',
      'Three sticks of dynamite fit in one item slot. Only one repair kit works per fight.',
      'Close the game mid-trip and you carry on from where you left off.',
    ],
  },
  {
    id: 11,
    title: 'iPhone fix',
    notes: [
      'The item buttons no longer get cut off in the installed iPhone app.',
      'Taps land in the right place after you turn the phone.',
    ],
  },
  {
    id: 10,
    title: 'Play stats',
    notes: ['The game now sends anonymous play stats, like how deep you get, to help improve it. No names or emails. Turn it off in the pause menu.'],
  },
  {
    id: 9,
    title: 'Grob',
    notes: [
      'A machine the size of a station drifts in deep space, and it wants your pod. Fly out that far and your map marks the place.',
      'Take dynamite and a good drill. Damage you do stays between trips.',
      'Beat him for $5,000,000 and the wreck.',
    ],
  },
  {
    id: 8,
    title: 'Space',
    notes: [
      'Beat Guams and a rocket lands at the surface. Fly it to a space station and mine the asteroids around it.',
      'There is no gravity, so you drift. Watch your air, and dig ice for a little more.',
      'Four new ores, the best ones furthest out. The station sells air tanks, a shield and an ore scanner.',
      'Watch for meteoroids, solar flares and gravity wells.',
      'The map is in the pause menu.',
    ],
  },
  {
    id: 7,
    title: 'Backups',
    notes: [
      'Save your game to a file and load it on any device. See Backup on the title screen or pause menu.',
      'New game now keeps your old game. Bring it back from Backup.',
      'A save that fails to load is now kept, not replaced by a new game.',
    ],
  },
  {
    id: 6,
    title: 'Guams',
    notes: [
      'A dragon sleeps on a hoard of gold at the top of the sky. Each piece is worth $40,000, if you can take it.',
      'Dynamite bounces off his armour. Watch for a weak spot.',
    ],
  },
  {
    id: 5,
    title: 'Fix',
    notes: ['Losing the pod while steering could start a new game by accident. Buttons now need a proper tap, and New game always asks first.'],
  },
  {
    id: 4,
    title: 'The sky',
    notes: [
      'Beat Gorlab and the sky opens: floating islands with new ore, up to 600 m high.',
      'Drill sky blocks from below. Sky ore is fragile, so land gently or it can shatter.',
      'Watch for blast clouds, bounce clouds and crumbling clouds.',
      'New upgrade levels after Gorlab, and Cargo padding.',
    ],
  },
  {
    id: 3,
    title: 'Gorlab',
    notes: ['Something sleeps at the bottom of the world, 600 m down. Bring dynamite and a repair kit.'],
  },
  {
    id: 2,
    title: 'October 2026, update 2',
    notes: ['Earthquakes now start once you have been 100 m down.'],
  },
  {
    id: 1,
    title: 'October 2026',
    notes: [
      'Items: reserve fuel, repair kit, dynamite, teleport and landing thrusters. Buy them at the repair shop.',
      'Item slots: start with 1, buy more in the shop.',
      'Earthquakes: once you have been 100 m down, leaving a building can shift the tunnels.',
      'Fuel gauge: the tick shows the fuel you need to get home.',
      'New ore and rock art, and sound.',
      'Install it to your home screen from the title screen.',
    ],
  },
];

const SEEN_KEY = 'digdeep-seen'; // id of the newest release this browser has shown

// Releases this player hasn't seen yet. A new player sees none, since the whole
// game is new to them. A player from before the panel existed sees the latest.
export function unseenReleases(returning: boolean): Release[] {
  let seen: number | null = null;
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    seen = raw === null ? null : Number(raw);
  } catch {
    return []; // no storage: don't nag every load
  }
  if (seen === null || Number.isNaN(seen)) return returning ? RELEASES.slice(0, 1) : [];
  return RELEASES.filter((r) => r.id > seen);
}

export function markReleasesSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, String(RELEASES[0].id));
  } catch {
    // shown again next time; harmless
  }
}
