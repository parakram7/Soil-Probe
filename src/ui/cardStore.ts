/** Calibrated reference-card profiles, saved on this device (localStorage). Shared by Lab Studio and the farmer app on the same site. */
import type { CardProfile } from '../core/cameraCorrection.js';

const KEY = 'soilprobe.cards.v1';

export function loadCards(): CardProfile[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as CardProfile[];
    // Only measured cards are ever stored or used for real photos; simulated demo values are refused.
    return Array.isArray(v) ? v.filter((c) => c && c.source === 'measured' && Array.isArray(c.ref) && c.ref.length === 3) : [];
  } catch { return []; }
}

function write(list: CardProfile[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

/** Save (or replace by ID) a measured card. Returns false if storage is blocked. */
export function saveCard(c: CardProfile): boolean {
  if (c.source !== 'measured') throw new Error('Only measured card profiles can be saved.');
  return write([c, ...loadCards().filter((x) => x.id !== c.id)]);
}

export function deleteCard(id: string): void { write(loadCards().filter((x) => x.id !== id)); }

/** The card used for real photos: the most recently saved measured profile, or none. */
export function activeCard(): CardProfile | null { return loadCards()[0] ?? null; }
