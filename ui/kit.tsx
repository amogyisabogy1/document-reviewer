// Shared layout pieces, so every page has the same visual hierarchy:
//   small muted breadcrumb → page title (one) → muted one-line subtitle → sections with small uppercase labels.
// Colour is reserved for meaning (one primary action, statuses); everything else is greys from Blueprint.
import { Classes, Colors, H3, H6 } from "@blueprintjs/core";
import type { ReactNode } from "react";

export function PageHeader({ crumbs, title, subtitle, actions }: {
  crumbs?: { text: string; href?: string }[]; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode;
}) {
  return (
    <header style={{ marginBottom: 24 }}>
      {crumbs && (
        <div className={Classes.TEXT_MUTED} style={{ fontSize: 13, marginBottom: 8 }}>
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && <span style={{ margin: "0 6px" }}>/</span>}
              {c.href ? <a href={c.href} className={Classes.TEXT_MUTED}>{c.text}</a> : c.text}
            </span>
          ))}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
        <div style={{ minWidth: 0 }}>
          <H3 style={{ margin: 0, fontWeight: 600, letterSpacing: "-0.01em" }}>{title}</H3>
          {subtitle && <p className={Classes.TEXT_MUTED} style={{ margin: "6px 0 0", maxWidth: 760 }}>{subtitle}</p>}
        </div>
        {actions && <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>{actions}</div>}
      </div>
    </header>
  );
}

export function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, minHeight: 24 }}>
      <H6 className={Classes.TEXT_MUTED} style={{ margin: 0, textTransform: "uppercase", letterSpacing: "0.04em" }}>{children}</H6>
      {action}
    </div>
  );
}

/** A white panel on the grey page. */
export function Panel({ children, padding = 20, style }: { children: ReactNode; padding?: number; style?: React.CSSProperties }) {
  return <div style={{ background: Colors.WHITE, border: `1px solid ${Colors.LIGHT_GRAY2}`, borderRadius: 6, padding, ...style }}>{children}</div>;
}

/** A status shown as a small coloured dot and a word, instead of a filled block. */
export function Dot({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0 }} />
      {children}
    </span>
  );
}

/** "Step 1 of 3 · Add documents" with the other steps muted. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, marginBottom: 16 }}>
      {steps.map((s, i) => (
        <span key={s} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          {i > 0 && <span className={Classes.TEXT_MUTED}>›</span>}
          <span className={i === current ? undefined : Classes.TEXT_MUTED} style={{ fontWeight: i === current ? 600 : 400 }}>
            {i + 1}. {s}
          </span>
        </span>
      ))}
    </div>
  );
}
