import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { MoreHorizontal } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { isNavActive, moreNav, primaryNav } from "@/lib/nav";
import { cn } from "@/lib/utils";

const tabClass = (active: boolean) =>
  cn(
    "flex min-w-0 flex-1 flex-col items-center justify-center rounded-full px-0.5 py-1.5 transition-colors duration-200 active:scale-90",
    active
      ? "bg-secondary-container text-on-secondary-container"
      : "text-muted-foreground hover:bg-surface-container-high",
  );

export default function BottomNavBar() {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = moreNav.some((item) => isNavActive(pathname, item.to));

  return (
    // Floating capsule: a rounded, elevated bar inset from the screen edges with
    // safe-area padding underneath, rather than a full-width docked strip.
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:hidden">
      <nav
        aria-label="Primary"
        className="pointer-events-auto flex w-full max-w-md items-center justify-around gap-0.5 rounded-full border border-border bg-surface/95 px-1.5 py-2 shadow-overlay backdrop-blur"
      >
        {primaryNav.map((item) => {
          const active = isNavActive(pathname, item.to);
          const Icon = item.icon;
          return (
            <Link key={item.to} to={item.to} aria-current={active ? "page" : undefined} className={tabClass(active)}>
              <Icon className="h-5 w-5" strokeWidth={active ? 2.5 : 2} />
              <span className="mt-0.5 max-w-full truncate text-[0.625rem] font-semibold tracking-tight">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className={tabClass(moreActive)}
        >
          <MoreHorizontal className="h-5 w-5" strokeWidth={moreActive ? 2.5 : 2} />
          <span className="mt-0.5 max-w-full truncate text-[0.625rem] font-semibold tracking-tight">More</span>
        </button>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="rounded-t-3xl px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-5"
        >
          <SheetTitle className="mb-4 text-base">More</SheetTitle>
          <div className="grid grid-cols-3 gap-3">
            {moreNav.map((item) => {
              const active = isNavActive(pathname, item.to);
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMoreOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex flex-col items-center gap-2 rounded-2xl px-2 py-4 text-center text-xs font-semibold transition-colors",
                    active
                      ? "bg-secondary-container text-on-secondary-container"
                      : "border border-border bg-card text-foreground hover:bg-surface-container-high",
                  )}
                >
                  <Icon className="h-6 w-6" />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
