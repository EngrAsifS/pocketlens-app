import {
  Compass,
  FileUp,
  Home,
  Landmark,
  LineChart,
  ReceiptText,
  Repeat,
  Settings,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { label: string; to: string; icon: LucideIcon };

const home: NavItem = { label: "Home", to: "/", icon: Home };
const transactions: NavItem = { label: "Transactions", to: "/transactions", icon: ReceiptText };
const budget: NavItem = { label: "Budget", to: "/budgets", icon: Wallet };
const recurring: NavItem = { label: "Recurring", to: "/recurring", icon: Repeat };
const cashflow: NavItem = { label: "Cash Flow", to: "/cashflow", icon: LineChart };
const explore: NavItem = { label: "Explore", to: "/explore", icon: Compass };
const balances: NavItem = { label: "Balances", to: "/accounts", icon: Landmark };
const importCsv: NavItem = { label: "Import CSV", to: "/import", icon: FileUp };
const settings: NavItem = { label: "Settings", to: "/settings", icon: Settings };

/** Phone bottom capsule: the four daily sections, plus a "More" button. */
export const primaryNav: NavItem[] = [home, transactions, budget, recurring];

/** Phone "More" sheet: everything else, so no page is hidden on a phone. */
export const moreNav: NavItem[] = [balances, cashflow, explore, importCsv, settings];

/** Desktop top bar: every section in one row. */
export const desktopNav: NavItem[] = [home, transactions, budget, recurring, cashflow, explore, balances, settings];

/** Active-route matching: exact for "/", prefix for section roots so
 *  /accounts/:id highlights Balances. Query params are ignored (pathname only). */
export function isNavActive(pathname: string, to: string): boolean {
  if (to === "/") return pathname === "/";
  return pathname === to || pathname.startsWith(`${to}/`);
}
