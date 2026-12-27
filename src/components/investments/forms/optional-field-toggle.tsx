"use client";

import type { ReactNode } from "react";

export function OptionalFieldToggle({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={onToggle}
        className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline"
      >
        {open ? `− ${label}` : `+ ${label}`}
      </button>
      {open ? children : null}
    </div>
  );
}
