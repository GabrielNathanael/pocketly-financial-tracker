import type { ReactNode } from "react";
import { ViewTransition } from "react";

export function PageTransition({ children }: { children: ReactNode }) {
  return (
    <ViewTransition
      enter={{
        "nav-forward": "page-enter-forward",
        "nav-back": "page-enter-back",
        default: "page-enter",
      }}
      exit={{
        "nav-forward": "page-exit-forward",
        "nav-back": "page-exit-back",
        default: "page-exit",
      }}
      default="none"
    >
      {children}
    </ViewTransition>
  );
}
