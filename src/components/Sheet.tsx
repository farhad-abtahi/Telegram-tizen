import {
  FocusContext,
  getCurrentFocusKey,
  setFocus,
  useFocusable,
} from "@noriginmedia/norigin-spatial-navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
const isLatin = (s: string) => /^[\x00-\x7f]*$/.test(s);
import { is } from "../lib/tv";
import { Button } from "./Button";

export type SheetAction = {
  label: string;
  onPress: () => void;
  variant?: "primary" | "ghost";
};

// A modal list of actions. It traps focus, and Back closes it instead of leaving the screen.
// The first action is focused by default, so put the SAFE choice first.
// Optional: a poster (`image`), a line under the title (`note`), a watched bar (`progress` 0..1); `column` stacks the actions.
export function Sheet({
  id,
  title,
  actions,
  onClose,
  image,
  note,
  progress,
  column,
}: {
  id: string;
  title: string;
  actions: SheetAction[];
  onClose: () => void;
  image?: string;
  note?: string;
  progress?: number;
  column?: boolean;
}) {
  const { ref, focusKey } = useFocusable({
    focusKey: id,
    isFocusBoundary: true,
  });
  // Callers pass inline closures; a ref keeps the effect from re-running (and re-focusing) on render.
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    // Focus goes back to whatever opened the sheet once it closes.
    const opener = getCurrentFocusKey();
    const t = setTimeout(() => setFocus(`${id}-0`), 0);
    const onKey = (e: KeyboardEvent) => {
      if (!is(e, "Back")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
      setTimeout(() => setFocus(opener), 0);
    };
  }, [id]);

  return (
    <FocusContext.Provider value={focusKey}>
      <div className="sheet-backdrop">
        <div
          ref={ref}
          className={`sheet ${image !== undefined ? "sheet-art" : ""}`}
        >
          {image !== undefined && (
            <img
              className="sheet-poster"
              src={image}
              alt=""
              onError={(e) => (e.currentTarget.style.visibility = "hidden")}
            />
          )}
          <div className="sheet-main">
            <h2 dir="auto" className={isLatin(title) ? "latin" : ""}>
              {title}
            </h2>
            {note && <p className="sheet-note">{note}</p>}
            {progress !== undefined && (
              <div className="sheet-progress">
                <div
                  style={{
                    width: `${Math.min(100, Math.round(progress * 100))}%`,
                  }}
                />
              </div>
            )}
            <div className={`sheet-actions ${column ? "column" : ""}`}>
              {actions.map((a, i) => (
                <Button
                  key={a.label}
                  focusKey={`${id}-${i}`}
                  variant={a.variant}
                  onPress={() => {
                    onClose();
                    a.onPress();
                  }}
                >
                  {a.label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </FocusContext.Provider>
  );
}
