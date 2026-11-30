import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export interface ContextMenuItem {
  label: string;
  /** Resolve async-backed state without replacing an open menu. */
  resolve?: () => ContextMenuItem;
  icon?: ReactNode;
  /** Live guards are re-evaluated on render while the menu stays open. */
  disabled?: boolean | (() => boolean);
  onSelect?: () => void | Promise<void>;
  submenu?: ContextMenuItem[];
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

const submenuGraceMs = 200;
const submenuGap = 4;
const viewportInset = 8;

export function ContextMenu({
  menu,
  onClose,
}: {
  menu: ContextMenuState | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [openSubmenu, setOpenSubmenu] = useState<{
    label: string;
    focusFirst: boolean;
  } | null>(null);

  useEffect(() => {
    if (!menu) return;
    setOpenSubmenu(null);
    const frame = requestAnimationFrame(() => {
      const root = ref.current;
      if (root && !root.contains(document.activeElement)) {
        enabledMenuItems(root)[0]?.focus({ preventScroll: true });
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(hoverTimer.current);
    };
  }, [menu]);

  // Callback identity can change on any parent render (playback/scan updates).
  // Refresh dismissal listeners without resetting an already targeted submenu.
  useEffect(() => {
    if (!menu) return;
    const closeForOutsidePress = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const closeForKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const closeForWheel = (event: WheelEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", closeForOutsidePress, true);
    document.addEventListener("keydown", closeForKey);
    // Scroll events also come from asynchronous selection/relevance updates.
    // Dismiss for user input, not for automatic panel position restoration.
    // Scrollbar dragging is already covered by outside pointerdown.
    window.addEventListener("wheel", closeForWheel, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", closeForOutsidePress, true);
      document.removeEventListener("keydown", closeForKey);
      window.removeEventListener("wheel", closeForWheel, true);
      window.removeEventListener("resize", onClose);
    };
  }, [menu, onClose]);

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const box = ref.current.getBoundingClientRect();
    ref.current.style.left = `${fitToViewport(menu.x, box.width, window.innerWidth)}px`;
    ref.current.style.top = `${fitToViewport(menu.y, box.height, window.innerHeight)}px`;
  }, [menu]);

  useLayoutEffect(() => {
    const submenu = submenuRef.current;
    const anchor = submenu?.parentElement?.getBoundingClientRect();
    if (!openSubmenu || !submenu || !anchor) return;

    const { width, height } = submenu.getBoundingClientRect();
    const right = anchor.right + submenuGap;
    const left = anchor.left - submenuGap;
    const roomRight = window.innerWidth - viewportInset - right;
    const roomLeft = left - viewportInset;
    const opensLeft = width > roomRight && roomLeft > roomRight;
    submenu.dataset.side = opensLeft ? "left" : "right";
    const x = opensLeft ? left - width : right;
    submenu.style.left = `${fitToViewport(x, width, window.innerWidth) - anchor.left}px`;
    submenu.style.top = `${
      fitToViewport(anchor.top - 5, height, window.innerHeight) - anchor.top
    }px`;

    if (openSubmenu.focusFirst) {
      submenu
        .querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus({ preventScroll: true });
    }
  }, [menu, openSubmenu]);

  function returnToTrigger() {
    clearTimeout(hoverTimer.current);
    triggerRef.current?.focus({ preventScroll: true });
    setOpenSubmenu(null);
  }

  function activateSubmenu(label: string, focusFirst: boolean) {
    clearTimeout(hoverTimer.current);
    setOpenSubmenu({ label, focusFirst });
  }

  function movePointerTo(label: string | null) {
    clearTimeout(hoverTimer.current);
    if (label === (openSubmenu?.label ?? null)) return;

    if (!openSubmenu) {
      if (label) setOpenSubmenu({ label, focusFirst: false });
      return;
    }

    // Crossing a sibling row on the way to the submenu isn't a switch unless
    // the pointer stays there. Re-entering the active branch cancels this.
    hoverTimer.current = setTimeout(() => {
      if (submenuRef.current?.contains(document.activeElement)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      setOpenSubmenu(label ? { label, focusFirst: false } : null);
    }, submenuGraceMs);
  }

  if (!menu) return null;
  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      aria-label="Контекстное меню"
      style={{ left: menu.x, top: menu.y }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (openSubmenu) returnToTrigger();
          else onClose();
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        if (!(event.target instanceof HTMLButtonElement)) return;
        const level = event.target.closest('[role="menu"]');
        if (!level) return;
        const items = enabledMenuItems(level);
        if (!items.length) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        const index = items.indexOf(event.target);
        const next = items[(index + step + items.length) % items.length];
        event.preventDefault();
        event.stopPropagation();
        clearTimeout(hoverTimer.current);
        if (level === event.currentTarget && next !== triggerRef.current) {
          setOpenSubmenu(null);
        }
        next.focus();
      }}
    >
      {menu.items.map((source) => {
        const item = source.resolve?.() ?? source;
        const disabled =
          typeof item.disabled === "function" ? item.disabled() : item.disabled;
        const expanded = openSubmenu?.label === item.label;
        return (
          <div
            key={item.label}
            className="context-menu-submenu-wrap"
            onPointerEnter={(event) => {
              if (event.pointerType !== "touch") {
                movePointerTo(item.submenu && !disabled ? item.label : null);
              }
            }}
            onPointerLeave={(event) => {
              if (event.pointerType !== "touch") movePointerTo(null);
            }}
          >
            <button
              ref={expanded ? triggerRef : undefined}
              type="button"
              role="menuitem"
              className="context-menu-item"
              disabled={disabled}
              aria-haspopup={item.submenu ? "menu" : undefined}
              aria-expanded={item.submenu ? expanded : undefined}
              onKeyDown={(event) => {
                if (item.submenu && event.key === "ArrowRight") {
                  event.preventDefault();
                  activateSubmenu(item.label, true);
                }
              }}
              onClick={(event) => {
                if (item.submenu) {
                  activateSubmenu(item.label, event.detail === 0);
                  return;
                }
                onClose();
                void item.onSelect?.();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.submenu && <span className="context-menu-arrow">›</span>}
            </button>
            {item.submenu && expanded && (
              <div
                ref={submenuRef}
                className="context-menu-submenu"
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft") return;
                  event.preventDefault();
                  event.stopPropagation();
                  returnToTrigger();
                }}
              >
                <div
                  className="context-menu context-menu-submenu-panel"
                  role="menu"
                >
                  {item.submenu.map((source) => {
                    const subitem = source.resolve?.() ?? source;
                    return (
                      <button
                        key={subitem.label}
                        type="button"
                        role="menuitem"
                        className="context-menu-item"
                        disabled={
                          typeof subitem.disabled === "function"
                            ? subitem.disabled()
                            : subitem.disabled
                        }
                        onClick={() => {
                          onClose();
                          void subitem.onSelect?.();
                        }}
                      >
                        {subitem.icon}
                        <span>{subitem.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function enabledMenuItems(menu: Element) {
  return Array.from(
    menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:enabled'),
  ).filter((item) => item.closest('[role="menu"]') === menu);
}

function fitToViewport(position: number, size: number, viewportSize: number) {
  return Math.max(
    viewportInset,
    Math.min(position, viewportSize - size - viewportInset),
  );
}
