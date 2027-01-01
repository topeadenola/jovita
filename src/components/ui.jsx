import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Icon, { Mark } from "./Icon";
import { tx } from "../lib/i18n";
import { groupDigits } from "../lib/format";
import { askLeave } from "../lib/unsaved";

/* ---------- Toasts ---------- */
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [t, setT] = useState(null);
  const timer = useRef();
  const show = useCallback((msg, wink = false) => {
    setT({ msg, wink, key: Date.now() });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setT(null), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && (
        <div className="toast" role="status" key={t.key}>
          {t.wink ? <Mark dot="#FBF8FF" className="wink" /> : <Icon name="check" />}
          <span>{t.msg}</span>
        </div>
      )}
    </ToastCtx.Provider>
  );
}

/* ---------- Pills, avatars ---------- */
export const Pill = ({ c, children }) => <span className={`pill ${c}`}>{typeof children === "string" ? tx(children) : children}</span>;
export const Avatar = ({ name, size }) => {
  const n = (name || "?").split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return <span className="avatar" style={size ? { width: size, height: size, fontSize: size / 3 } : undefined}>{n}</span>;
};

/* ---------- Overlays ---------- */
function useEscape(onClose) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [onClose]);
}
export function Drawer({ label, onClose, children }) {
  useEscape(onClose);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={label}>{children}</aside>
    </div>
  );
}
export function Modal({ label, onClose, children, wide }) {
  // If anything was typed, closing asks first (Save / Leave without saving / Stay)
  const dirty = useRef(false);
  const box = useRef(null);
  const requestClose = useCallback(() => {
    if (!dirty.current) return onClose();
    const form = box.current?.querySelector("form");
    askLeave({ onSave: form ? () => form.requestSubmit() : undefined, onLeave: onClose, saveCloses: !!form });
  }, [onClose]);
  useEscape(requestClose);
  return (
    <div className="scrim modal-wrap" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div ref={box} className="modal" role="dialog" aria-modal="true" aria-label={label} style={wide ? { width: "min(820px,100%)" } : undefined}
        onInput={() => { dirty.current = true; }}
        onClickCapture={(e) => { if (e.target.closest("[data-dismiss]")) { e.preventDefault(); e.stopPropagation(); requestClose(); } }}>{children}</div>
    </div>
  );
}
export const CloseBtn = ({ onClick }) => (
  <button type="button" className="x" data-dismiss onClick={onClick} aria-label={tx("Close")}><Icon name="x" /></button>
);

export function Toggle({ on, label, onChange }) {
  return <button type="button" className="toggle" role="switch" aria-checked={!!on} aria-label={label} onClick={() => onChange(!on)} />;
}

export function CopyBox({ value, label }) {
  const toast = useToast();
  const copy = () => {
    try {
      navigator.clipboard.writeText(value).then(() => toast(tx("Link copied")), () => toast(tx("Copy this: ") + value));
    } catch {
      toast(tx("Copy this: ") + value);
    }
  };
  return (
    <div className="linkbox">
      <code>{value}</code>
      <button type="button" className="btn btn-secondary btn-sm" onClick={copy}><Icon name="link" />{label || tx("Copy link")}</button>
    </div>
  );
}

export function Empty({ icon = "folder", title, text, action }) {
  return (
    <div className="empty card">
      <span className="dot d-joy"><Icon name={icon} /></span>
      <b style={{ color: "var(--ink)" }}>{title}</b>
      <p>{text}</p>
      {action}
    </div>
  );
}

// A money box that shows commas as you type (2,000,000) and hands back a plain number string ("2000000")
export function MoneyInput({ value, onChange, className, ...rest }) {
  const ref = useRef(null);
  const shown = groupDigits(value);
  const handle = (e) => {
    const el = e.target, caret = el.selectionStart ?? el.value.length;
    const keep = el.value.slice(0, caret).replace(/[^\d.]/g, "").length; // digits before the cursor
    const raw = el.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
    onChange(raw);
    requestAnimationFrame(() => {
      const box = ref.current; if (!box) return;
      let seen = 0, pos = 0;
      while (pos < box.value.length && seen < keep) { if (/[\d.]/.test(box.value[pos])) seen++; pos++; }
      try { box.setSelectionRange(pos, pos); } catch { /* not focused */ }
    });
  };
  return <input ref={ref} type="text" inputMode="decimal" autoComplete="off" className={className} value={shown} onChange={handle} {...rest} />;
}

// A time box that always shows 12-hour time with AM / PM (the browser's own time box follows the computer's clock,
// which is often 24-hour). Hands back "HH:MM" in 24-hour form, or "" when empty, like <input type="time">.
const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
export function TimeInput({ id, value, onChange, label, selectClass = "", step = 5, className = "" }) {
  const m = /^(\d{1,2}):(\d{2})/.exec(value || "");
  const h24 = m ? +m[1] : null, min = m ? m[2] : "";
  const h12 = h24 === null ? "" : String(h24 % 12 || 12);
  const pm = h24 !== null && h24 >= 12;
  const mins = []; for (let i = 0; i < 60; i += step) mins.push(String(i).padStart(2, "0"));
  if (min && !mins.includes(min)) mins.push(min), mins.sort();
  const out = (hh, mm, isPm) => {
    if (hh === "") return onChange("");
    const h = (+hh % 12) + (isPm ? 12 : 0);
    onChange(`${String(h).padStart(2, "0")}:${mm || "00"}`);
  };
  // A new time guesses the half of the day: 7 to 11 is morning, the rest afternoon or evening
  const guessPm = (hh) => (h24 === null ? !(+hh >= 7 && +hh <= 11) : pm);
  return (
    <span className={`time-in ${className}`} role="group" aria-label={label || tx("Time")}>
      <select id={id} className={selectClass} aria-label={tx("Hour")} value={h12} onChange={(e) => out(e.target.value, min, guessPm(e.target.value))}>
        <option value="">--</option>{HOURS.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <span aria-hidden="true">:</span>
      <select className={selectClass} aria-label={tx("Minutes")} value={min} disabled={h24 === null} onChange={(e) => out(h12, e.target.value, pm)}>
        {h24 === null && <option value="">--</option>}{mins.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <select className={selectClass} aria-label={tx("AM or PM")} value={h24 === null ? "" : pm ? "PM" : "AM"} disabled={h24 === null} onChange={(e) => out(h12, min, e.target.value === "PM")}>
        {h24 === null && <option value="">--</option>}<option value="AM">AM</option><option value="PM">PM</option>
      </select>
    </span>
  );
}
// Day plus a 12-hour time, handing back "YYYY-MM-DDTHH:MM" like <input type="datetime-local">
export function DateTimeInput({ id, value, onChange, min, inputClass = "", selectClass = "" }) {
  const [d, t] = String(value || "").split("T");
  return (
    <span className="time-in time-in-dt">
      <input id={id} type="date" className={inputClass} value={d || ""} min={min ? String(min).slice(0, 10) : undefined} onChange={(e) => onChange(e.target.value ? `${e.target.value}T${(t || "10:00").slice(0, 5)}` : "")} />
      <TimeInput value={(t || "").slice(0, 5)} selectClass={selectClass} onChange={(x) => onChange(`${d || new Date().toISOString().slice(0, 10)}T${x || "10:00"}`)} />
    </span>
  );
}
