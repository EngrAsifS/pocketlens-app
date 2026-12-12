// "Hide amounts" privacy mode (YNAB / Monarch style). One switch for the whole app,
// remembered per browser. formatCurrency() reads it, so every dollar figure masks at
// once; AppLayout re-mounts the page when it flips so already-rendered text updates.

import { useSyncExternalStore } from 'react'

const KEY = 'pocketlens.hideAmounts' // same key the Home-page eye toggle has always used
export const MASKED_AMOUNT = '$••••'

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

let hidden = read()
const listeners = new Set<() => void>()

export function isAmountsHidden(): boolean {
  return hidden
}

export function setAmountsHidden(next: boolean): void {
  hidden = next
  try {
    localStorage.setItem(KEY, next ? '1' : '0')
  } catch {
    /* storage unavailable: the switch still works for this session */
  }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useAmountsHidden(): boolean {
  return useSyncExternalStore(subscribe, isAmountsHidden, isAmountsHidden)
}
